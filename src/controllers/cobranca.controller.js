import pool from '../config/db.js'

// ── T-47: GET /api/cobrancas — Painel de cobranças ───────────
export async function painel(req, res) {
  const uid = req.user.id
  const hoje = new Date().toISOString().slice(0, 10)
  const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10)

  try {
    const [hojeParcelas, amanhaParcelas, vencidasParcelas] = await Promise.all([
      pool.query(
        `SELECT p.*, c.valor AS contrato_valor, c.id AS contrato_id,
                u.name AS tomador_nome, u.id AS tomador_id,
                tp.telefone, tp.whatsapp
         FROM parcelas p
         JOIN contratos c ON c.id = p.contrato_id
         JOIN users u ON u.id = c.tomador_id
         LEFT JOIN tomador_perfil tp ON tp.user_id = c.tomador_id
         WHERE c.investidor_id=$1 AND p.vencimento=$2 AND p.status='aberta'
         ORDER BY p.vencimento`,
        [uid, hoje]
      ),
      pool.query(
        `SELECT p.*, c.valor AS contrato_valor, c.id AS contrato_id,
                u.name AS tomador_nome, u.id AS tomador_id,
                tp.telefone, tp.whatsapp
         FROM parcelas p
         JOIN contratos c ON c.id = p.contrato_id
         JOIN users u ON u.id = c.tomador_id
         LEFT JOIN tomador_perfil tp ON tp.user_id = c.tomador_id
         WHERE c.investidor_id=$1 AND p.vencimento=$2 AND p.status='aberta'
         ORDER BY p.vencimento`,
        [uid, amanha]
      ),
      pool.query(
        `SELECT p.*, c.valor AS contrato_valor, c.id AS contrato_id,
                u.name AS tomador_nome, u.id AS tomador_id,
                tp.telefone, tp.whatsapp,
                CURRENT_DATE - p.vencimento AS dias_atraso
         FROM parcelas p
         JOIN contratos c ON c.id = p.contrato_id
         JOIN users u ON u.id = c.tomador_id
         LEFT JOIN tomador_perfil tp ON tp.user_id = c.tomador_id
         WHERE c.investidor_id=$1 AND p.vencimento < $2 AND p.status IN ('aberta','atrasada')
         ORDER BY p.vencimento ASC`,
        [uid, hoje]
      ),
    ])

    // Marca as vencidas como 'atrasada' automaticamente
    if (vencidasParcelas.rows.length > 0) {
      const ids = vencidasParcelas.rows.map(p => p.id)
      await pool.query(
        `UPDATE parcelas SET status='atrasada' WHERE id=ANY($1) AND status='aberta'`,
        [ids]
      )
      // Atualiza contratos para inadimplente
      const contratoIds = [...new Set(vencidasParcelas.rows.map(p => p.contrato_id))]
      await pool.query(
        `UPDATE contratos SET status='inadimplente' WHERE id=ANY($1) AND status='ativo'`,
        [contratoIds]
      )
    }

    res.json({
      vence_hoje:   hojeParcelas.rows,
      vence_amanha: amanhaParcelas.rows,
      vencidas:     vencidasParcelas.rows,
      resumo: {
        total_hoje:   hojeParcelas.rows.reduce((s, p) => s + Number(p.valor), 0),
        total_amanha: amanhaParcelas.rows.reduce((s, p) => s + Number(p.valor), 0),
        total_vencido: vencidasParcelas.rows.reduce((s, p) => s + Number(p.valor), 0),
        qtd_inadimplentes: vencidasParcelas.rows.length,
      },
    })
  } catch (e) {
    console.error('[COBRANCA] painel:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── T-50: POST /api/cobrancas/parcelas/:id/pagar — Baixa de parcela ──
export async function registrarPagamento(req, res) {
  const { id } = req.params
  const { valor_pago, pago_em } = req.body

  try {
    const p = await pool.query(
      `SELECT p.*, c.investidor_id, c.id AS contrato_id
       FROM parcelas p JOIN contratos c ON c.id=p.contrato_id
       WHERE p.id=$1`,
      [id]
    )
    if (!p.rows.length) return res.status(404).json({ error: 'Parcela não encontrada' })
    if (p.rows[0].investidor_id !== req.user.id)
      return res.status(403).json({ error: 'Acesso negado' })

    const r = await pool.query(
      `UPDATE parcelas SET status='paga', valor_pago=$1, pago_em=$2 WHERE id=$3 RETURNING *`,
      [valor_pago || p.rows[0].valor, pago_em || new Date().toISOString().slice(0, 10), id]
    )

    // Registra recebimento no ledger
    await pool.query(
      `INSERT INTO ledger (tipo, referencia_id, referencia_tipo, valor, descricao)
       VALUES ('recebimento',$1,'parcela',$2,$3)`,
      [id, r.rows[0].valor_pago, `Parcela ${r.rows[0].numero} contrato ${p.rows[0].contrato_id}`]
    )

    // Verifica se todas as parcelas foram pagas para quitar o contrato
    const restantes = await pool.query(
      `SELECT COUNT(*) FROM parcelas WHERE contrato_id=$1 AND status!='paga'`,
      [p.rows[0].contrato_id]
    )
    if (Number(restantes.rows[0].count) === 0) {
      await pool.query(`UPDATE contratos SET status='quitado' WHERE id=$1`, [p.rows[0].contrato_id])
    } else {
      await pool.query(`UPDATE contratos SET status='ativo' WHERE id=$1 AND status='inadimplente'`, [p.rows[0].contrato_id])
    }

    res.json({ parcela: r.rows[0] })
  } catch (e) {
    console.error('[COBRANCA] registrarPagamento:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── T-51: GET /api/cobrancas/inadimplentes ───────────────────
export async function inadimplentes(req, res) {
  try {
    const r = await pool.query(
      `SELECT c.id AS contrato_id, c.valor, c.prazo_meses,
              u.name AS tomador_nome, u.id AS tomador_id,
              tp.telefone, tp.whatsapp,
              COUNT(p.id) AS parcelas_atrasadas,
              SUM(p.valor) AS valor_em_atraso,
              MIN(p.vencimento) AS primeiro_atraso
       FROM contratos c
       JOIN users u ON u.id=c.tomador_id
       LEFT JOIN tomador_perfil tp ON tp.user_id=c.tomador_id
       JOIN parcelas p ON p.contrato_id=c.id AND p.status='atrasada'
       WHERE c.investidor_id=$1
       GROUP BY c.id, u.name, u.id, tp.telefone, tp.whatsapp
       ORDER BY valor_em_atraso DESC`,
      [req.user.id]
    )
    res.json({ inadimplentes: r.rows })
  } catch (e) {
    console.error('[COBRANCA] inadimplentes:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── T-52: Registra taxa V8 sobre recebimentos ────────────────
// (Já feito no desembolso — a taxa V8 é cobrada no momento do empréstimo)

// ── T-48/49: GET + POST /api/agenda ──────────────────────────
export async function listarAgenda(req, res) {
  try {
    const r = await pool.query(
      `SELECT a.*, u.name AS tomador_nome, tp.telefone, tp.whatsapp
       FROM agenda_cobranca a
       JOIN users u ON u.id=a.tomador_id
       LEFT JOIN tomador_perfil tp ON tp.user_id=a.tomador_id
       WHERE a.investidor_id=$1
       ORDER BY a.data_contato ASC`,
      [req.user.id]
    )
    res.json({ agenda: r.rows })
  } catch (e) {
    console.error('[AGENDA] listar:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

export async function criarAgenda(req, res) {
  const { tomador_id, contrato_id, data_contato, tipo, canal, notas } = req.body
  if (!tomador_id || !data_contato) return res.status(400).json({ error: 'tomador_id e data_contato obrigatórios' })

  try {
    const r = await pool.query(
      `INSERT INTO agenda_cobranca (investidor_id, tomador_id, contrato_id, data_contato, tipo, canal, notas)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.user.id, tomador_id, contrato_id || null, data_contato,
       tipo || 'cobranca', canal || 'whatsapp', notas || null]
    )
    res.status(201).json({ agenda: r.rows[0] })
  } catch (e) {
    console.error('[AGENDA] criar:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

export async function concluirAgenda(req, res) {
  try {
    const r = await pool.query(
      `UPDATE agenda_cobranca SET concluido=true WHERE id=$1 AND investidor_id=$2 RETURNING *`,
      [req.params.id, req.user.id]
    )
    if (!r.rows.length) return res.status(404).json({ error: 'Item não encontrado' })
    res.json({ agenda: r.rows[0] })
  } catch (e) {
    console.error('[AGENDA] concluir:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}
