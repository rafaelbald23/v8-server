import pool from '../config/db.js'
import {
  criarClienteAsaas,
  criarCobrancaPix,
  buscarPixQRCode,
  buscarCobranca,
  cancelarCobranca,
  mapStatus,
  validarWebhook,
} from '../services/asaas.js'

const ASAAS_ATIVO = !!process.env.ASAAS_API_KEY

// ── Utilitário: simulação de QR Code quando Asaas não está configurado ──
function pixSimulado(valor) {
  const pixStr = `00020126580014BR.GOV.BCB.PIX0136v8exclusive@pix.com.br5204000053039865406${Number(valor).toFixed(2).replace('.', '')}5802BR5913V8 Exclusive6009SAO PAULO62070503***6304ABCD`
  return {
    qrCode:        `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="white"/><text x="100" y="90" text-anchor="middle" font-size="13" fill="#6366f1" font-weight="bold">QR Code Pix</text><text x="100" y="115" text-anchor="middle" font-size="12" fill="#333">R$ ${Number(valor).toFixed(2).replace('.', ',')}</text><text x="100" y="140" text-anchor="middle" font-size="10" fill="#888">V8 Exclusive</text></svg>`).toString('base64')}`,
    pixCopiaCola:  pixStr,
    gatewayId:     `SIM-${Date.now()}`,
    expiresAt:     new Date(Date.now() + 30 * 60 * 1000),
  }
}

// ── GET /api/pagamento/taxa ───────────────────────────────────
export async function statusTaxa(req, res) {
  try {
    const servico = await pool.query(
      `SELECT * FROM servicos WHERE codigo = 'TAXA_CADASTRO' AND ativo = true`
    )
    if (!servico.rows.length)
      return res.status(404).json({ error: 'Serviço TAXA_CADASTRO não configurado' })

    const order = await pool.query(
      `SELECT po.* FROM payment_orders po
       WHERE po.user_id = $1 AND po.servico_id = $2
       ORDER BY po.criado_em DESC LIMIT 1`,
      [req.user.id, servico.rows[0].id]
    )

    res.json({
      servico: servico.rows[0],
      order:   order.rows[0] || null,
      pago:    order.rows[0]?.status === 'pago',
    })
  } catch (e) {
    console.error('[PAG] statusTaxa:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── POST /api/pagamento/taxa ──────────────────────────────────
export async function criarCobrancaTaxa(req, res) {
  try {
    const servico = await pool.query(
      `SELECT * FROM servicos WHERE codigo = 'TAXA_CADASTRO' AND ativo = true`
    )
    if (!servico.rows.length)
      return res.status(404).json({ error: 'Serviço não configurado' })

    const s = servico.rows[0]

    // Verifica se já tem cobrança pendente válida
    const existente = await pool.query(
      `SELECT * FROM payment_orders
       WHERE user_id = $1 AND servico_id = $2 AND status = 'pendente'
       AND (expires_at IS NULL OR expires_at > NOW())
       ORDER BY criado_em DESC LIMIT 1`,
      [req.user.id, s.id]
    )
    if (existente.rows.length > 0)
      return res.json({ order: existente.rows[0], reaproveitado: true })

    // Verifica se já pagou
    const pago = await pool.query(
      `SELECT id FROM payment_orders WHERE user_id = $1 AND servico_id = $2 AND status = 'pago'`,
      [req.user.id, s.id]
    )
    if (pago.rows.length > 0)
      return res.status(409).json({ error: 'Taxa já paga', code: 'ALREADY_PAID' })

    // Cria a payment_order no banco primeiro
    const orderRes = await pool.query(
      `INSERT INTO payment_orders (user_id, servico_id, valor, status, gateway)
       VALUES ($1,$2,$3,'pendente',$4) RETURNING *`,
      [req.user.id, s.id, s.valor, ASAAS_ATIVO ? 'asaas' : 'simulado']
    )
    const order = orderRes.rows[0]

    let qrCode, pixCopiaCola, gatewayId, expiresAt

    if (ASAAS_ATIVO) {
      // Busca dados do usuário para criar cliente no Asaas
      const userRes = await pool.query(
        `SELECT u.name, u.email, p.cpf_cnpj, p.telefone
         FROM users u LEFT JOIN tomador_perfil p ON p.user_id = u.id
         WHERE u.id = $1`,
        [req.user.id]
      )
      const u = userRes.rows[0]
      const cliente = await criarClienteAsaas({
        name:     u.name,
        cpfCnpj:  u.cpf_cnpj || '00000000000',
        email:    u.email,
        phone:    u.telefone,
      })

      const cobranca = await criarCobrancaPix({
        customerId:        cliente.id,
        valor:             s.valor,
        descricao:         s.nome,
        externalReference: order.id,
      })

      const pix = await buscarPixQRCode(cobranca.id)
      qrCode       = pix.encodedImage ? `data:image/png;base64,${pix.encodedImage}` : null
      pixCopiaCola = pix.payload
      gatewayId    = cobranca.id
      expiresAt    = new Date(Date.now() + 24 * 60 * 60 * 1000) // 24h
    } else {
      const sim = pixSimulado(s.valor)
      qrCode       = sim.qrCode
      pixCopiaCola = sim.pixCopiaCola
      gatewayId    = sim.gatewayId
      expiresAt    = sim.expiresAt
    }

    // Atualiza a order com os dados do Pix
    const updated = await pool.query(
      `UPDATE payment_orders
       SET gateway_id = $1, pix_qr_code = $2, pix_copia_cola = $3, expires_at = $4
       WHERE id = $5 RETURNING *`,
      [gatewayId, qrCode, pixCopiaCola, expiresAt, order.id]
    )

    res.status(201).json({ order: updated.rows[0], reaproveitado: false })
  } catch (e) {
    console.error('[PAG] criarCobrancaTaxa:', e.message)
    res.status(500).json({ error: `Erro ao criar cobrança: ${e.message}` })
  }
}

// ── POST /api/pagamento/analise/:solicitacaoId ────────────────
// T-24: Taxa de análise detalhada (R$2) paga pelo investidor
export async function criarCobrancaAnalise(req, res) {
  const { solicitacaoId } = req.params
  try {
    const servico = await pool.query(
      `SELECT * FROM servicos WHERE codigo = 'ANALISE_DETALHADA' AND ativo = true`
    )
    if (!servico.rows.length)
      return res.status(404).json({ error: 'Serviço ANALISE_DETALHADA não configurado' })

    const s = servico.rows[0]

    // Verifica se já pagou por esta solicitação
    const existente = await pool.query(
      `SELECT * FROM payment_orders
       WHERE user_id = $1 AND servico_id = $2
         AND gateway_id LIKE $3
         AND status IN ('pendente','pago')
       ORDER BY criado_em DESC LIMIT 1`,
      [req.user.id, s.id, `%${solicitacaoId}%`]
    )
    if (existente.rows.length > 0 && existente.rows[0].status === 'pago')
      return res.json({ order: existente.rows[0], ja_pago: true })
    if (existente.rows.length > 0)
      return res.json({ order: existente.rows[0], reaproveitado: true })

    const orderRef = `ANALISE-${solicitacaoId}`
    const orderRes = await pool.query(
      `INSERT INTO payment_orders (user_id, servico_id, valor, status, gateway)
       VALUES ($1,$2,$3,'pendente',$4) RETURNING *`,
      [req.user.id, s.id, s.valor, ASAAS_ATIVO ? 'asaas' : 'simulado']
    )
    const order = orderRes.rows[0]

    let qrCode, pixCopiaCola, gatewayId, expiresAt

    if (ASAAS_ATIVO) {
      const userRes = await pool.query('SELECT name, email FROM users WHERE id = $1', [req.user.id])
      const u = userRes.rows[0]
      const cliente = await criarClienteAsaas({ name: u.name, cpfCnpj: '00000000000', email: u.email })
      const cobranca = await criarCobrancaPix({
        customerId: cliente.id, valor: s.valor,
        descricao: `Análise detalhada - Solicitação ${solicitacaoId}`,
        externalReference: orderRef,
      })
      const pix = await buscarPixQRCode(cobranca.id)
      qrCode       = pix.encodedImage ? `data:image/png;base64,${pix.encodedImage}` : null
      pixCopiaCola = pix.payload
      gatewayId    = cobranca.id
      expiresAt    = new Date(Date.now() + 24 * 60 * 60 * 1000)
    } else {
      const sim = pixSimulado(s.valor)
      qrCode = sim.qrCode; pixCopiaCola = sim.pixCopiaCola
      gatewayId = `${sim.gatewayId}-${orderRef}`; expiresAt = sim.expiresAt
    }

    const updated = await pool.query(
      `UPDATE payment_orders SET gateway_id=$1, pix_qr_code=$2, pix_copia_cola=$3, expires_at=$4 WHERE id=$5 RETURNING *`,
      [gatewayId, qrCode, pixCopiaCola, expiresAt, order.id]
    )
    res.status(201).json({ order: updated.rows[0] })
  } catch (e) {
    console.error('[PAG] criarCobrancaAnalise:', e.message)
    res.status(500).json({ error: `Erro ao criar cobrança: ${e.message}` })
  }
}

// ── GET /api/pagamento/:orderId/status ────────────────────────
export async function statusOrder(req, res) {
  try {
    const r = await pool.query(
      `SELECT po.*, s.codigo as servico_codigo, s.nome as servico_nome
       FROM payment_orders po JOIN servicos s ON s.id = po.servico_id
       WHERE po.id = $1 AND po.user_id = $2`,
      [req.params.orderId, req.user.id]
    )
    if (!r.rows.length) return res.status(404).json({ error: 'Cobrança não encontrada' })

    const order = r.rows[0]

    // Se ainda pendente e Asaas ativo, sincroniza o status
    if (order.status === 'pendente' && ASAAS_ATIVO && order.gateway_id && !order.gateway_id.startsWith('SIM-')) {
      try {
        const asaas = await buscarCobranca(order.gateway_id)
        const novoStatus = mapStatus(asaas.status)
        if (novoStatus !== 'pendente') {
          await pool.query('UPDATE payment_orders SET status=$1, pago_em=NOW() WHERE id=$2', [novoStatus, order.id])
          order.status = novoStatus
          if (novoStatus === 'pago') await ativarTomador(order)
        }
      } catch { /* silencia erros de polling */ }
    }

    res.json({ order })
  } catch (e) {
    console.error('[PAG] statusOrder:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── POST /api/pagamento/webhook ───────────────────────────────
export async function webhook(req, res) {
  // Valida que veio do Asaas
  if (ASAAS_ATIVO && !validarWebhook(req))
    return res.status(401).json({ error: 'Token inválido' })

  const { event, payment } = req.body
  if (!payment?.externalReference) return res.json({ ok: true })

  try {
    const order = await pool.query(
      `SELECT * FROM payment_orders WHERE gateway_id = $1`,
      [payment.id]
    )
    if (!order.rows.length) return res.json({ ok: true })

    const o = order.rows[0]
    const novoStatus = mapStatus(payment.status)

    if (novoStatus === 'pago' && o.status !== 'pago') {
      await pool.query(
        `UPDATE payment_orders SET status='pago', pago_em=NOW() WHERE id=$1`,
        [o.id]
      )
      await ativarTomador(o)
    } else if (['cancelado','estornado','expirado'].includes(novoStatus)) {
      await pool.query(`UPDATE payment_orders SET status=$1 WHERE id=$2`, [novoStatus, o.id])
    }

    res.json({ ok: true })
  } catch (e) {
    console.error('[PAG] webhook:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── POST /api/pagamento/:orderId/simular ──────────────────────
export async function simularPagamento(req, res) {
  if (process.env.NODE_ENV === 'production')
    return res.status(403).json({ error: 'Não disponível em produção' })

  try {
    const order = await pool.query(
      `SELECT * FROM payment_orders WHERE id = $1 AND user_id = $2`,
      [req.params.orderId, req.user.id]
    )
    if (!order.rows.length) return res.status(404).json({ error: 'Cobrança não encontrada' })

    const o = order.rows[0]
    await pool.query(`UPDATE payment_orders SET status='pago', pago_em=NOW() WHERE id=$1`, [o.id])
    await ativarTomador(o)

    res.json({ ok: true, message: 'Pagamento simulado com sucesso' })
  } catch (e) {
    console.error('[PAG] simular:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── Utilitário: ativa o tomador + registra no ledger ──────────
async function ativarTomador(order) {
  const servico = await pool.query('SELECT codigo FROM servicos WHERE id=$1', [order.servico_id])
  if (servico.rows[0]?.codigo === 'TAXA_CADASTRO') {
    await pool.query(`UPDATE users SET ativo=true, status='ativo' WHERE id=$1`, [order.user_id])
  }
  // Registra receita no ledger
  await pool.query(
    `INSERT INTO ledger (tipo, referencia_id, referencia_tipo, valor, descricao)
     VALUES ('receita_taxa',$1,'payment_order',$2,$3)
     ON CONFLICT DO NOTHING`,
    [order.id, order.valor, `Pagamento confirmado - order ${order.id}`]
  ).catch(() => {})
}
