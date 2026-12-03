import pool from '../config/db.js'
import { tabelaPrice } from '../services/analise.js'

// ── T-41: POST /api/contratos — Gera CCB ─────────────────────
export async function gerarContrato(req, res) {
  const { solicitacao_id, taxa_juros_mes } = req.body

  if (!solicitacao_id) return res.status(400).json({ error: 'solicitacao_id obrigatório' })
  if (!taxa_juros_mes || taxa_juros_mes <= 0) return res.status(400).json({ error: 'taxa_juros_mes inválida' })

  try {
    const sol = await pool.query(
      `SELECT * FROM solicitacoes WHERE id=$1 AND status='aprovada' AND investidor_id=$2`,
      [solicitacao_id, req.user.id]
    )
    if (!sol.rows.length)
      return res.status(404).json({ error: 'Solicitação não encontrada ou não aprovada por você' })

    const s = sol.rows[0]

    // Verifica se já tem contrato
    const existente = await pool.query('SELECT id FROM contratos WHERE solicitacao_id=$1', [solicitacao_id])
    if (existente.rows.length > 0)
      return res.status(409).json({ error: 'Contrato já gerado para esta solicitação', contrato_id: existente.rows[0].id })

    const taxa_v8 = Number(process.env.TAXA_V8 || 0.02) // 2% padrão

    const r = await pool.query(
      `INSERT INTO contratos
         (solicitacao_id, tomador_id, investidor_id, valor, taxa_juros_mes, prazo_meses, taxa_v8, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pendente')
       RETURNING *`,
      [solicitacao_id, s.tomador_id, req.user.id, s.valor_solicitado,
       taxa_juros_mes, s.prazo_meses, taxa_v8]
    )

    const contrato = r.rows[0]

    // Gera as parcelas automaticamente (tabela Price)
    const tabela = tabelaPrice(Number(s.valor_solicitado), Number(taxa_juros_mes), Number(s.prazo_meses))
    const hoje = new Date()

    for (const p of tabela) {
      const venc = new Date(hoje)
      venc.setMonth(venc.getMonth() + p.numero)
      await pool.query(
        `INSERT INTO parcelas (contrato_id, numero, valor, vencimento)
         VALUES ($1,$2,$3,$4)`,
        [contrato.id, p.numero, p.parcela.toFixed(2), venc.toISOString().slice(0, 10)]
      )
    }

    // Registra no audit_log
    await pool.query(
      `INSERT INTO audit_log (user_id, acao, tabela, registro_id, detalhe)
       VALUES ($1,'CONTRATO_GERADO','contratos',$2,$3)`,
      [req.user.id, contrato.id, JSON.stringify({ valor: s.valor_solicitado, prazo: s.prazo_meses, taxa: taxa_juros_mes })]
    )

    res.status(201).json({ contrato, parcelas_geradas: tabela.length })
  } catch (e) {
    console.error('[CONTRATO] gerarContrato:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── T-42: POST /api/contratos/:id/assinar — Tomador assina ───
export async function assinarContrato(req, res) {
  const { id } = req.params
  try {
    const r = await pool.query(
      `UPDATE contratos
       SET status='assinado', assinado_em=NOW(), url_documento=$1
       WHERE id=$2 AND tomador_id=$3 AND status='pendente'
       RETURNING *`,
      [`/documentos/ccb-${id}.pdf`, id, req.user.id]
    )
    if (!r.rows.length)
      return res.status(404).json({ error: 'Contrato não encontrado ou já assinado' })

    // Atualiza solicitação
    await pool.query(`UPDATE solicitacoes SET status='aguardando_contrato' WHERE id=$1`, [r.rows[0].solicitacao_id])

    // Audit
    await pool.query(
      `INSERT INTO audit_log (user_id, acao, tabela, registro_id, detalhe)
       VALUES ($1,'CONTRATO_ASSINADO','contratos',$2,$3)`,
      [req.user.id, id, JSON.stringify({ assinado_em: new Date() })]
    )

    res.json({ contrato: r.rows[0] })
  } catch (e) {
    console.error('[CONTRATO] assinar:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── T-44: POST /api/contratos/:id/desembolsar — Registra desembolso ──
export async function desembolsar(req, res) {
  const { id } = req.params
  try {
    const r = await pool.query(
      `UPDATE contratos
       SET status='ativo', desembolsado_em=NOW()
       WHERE id=$1 AND investidor_id=$2 AND status='assinado'
       RETURNING *`,
      [id, req.user.id]
    )
    if (!r.rows.length)
      return res.status(404).json({ error: 'Contrato não encontrado ou não assinado' })

    const contrato = r.rows[0]

    // Atualiza solicitação
    await pool.query(`UPDATE solicitacoes SET status='desembolsada' WHERE id=$1`, [contrato.solicitacao_id])

    // Registra desembolso no ledger
    await pool.query(
      `INSERT INTO ledger (tipo, referencia_id, referencia_tipo, valor, descricao)
       VALUES ('desembolso',$1,'contrato',$2,$3)`,
      [contrato.id, contrato.valor, `Desembolso contrato ${contrato.id}`]
    )

    // Registra taxa da V8 no ledger
    const taxa_v8_valor = Number(contrato.valor) * Number(contrato.taxa_v8)
    await pool.query(
      `INSERT INTO ledger (tipo, referencia_id, referencia_tipo, valor, descricao)
       VALUES ('receita_taxa',$1,'contrato',$2,$3)`,
      [contrato.id, taxa_v8_valor, `Taxa V8 (${(contrato.taxa_v8 * 100).toFixed(1)}%) contrato ${contrato.id}`]
    )

    // Audit
    await pool.query(
      `INSERT INTO audit_log (user_id, acao, tabela, registro_id, detalhe)
       VALUES ($1,'DESEMBOLSO_REALIZADO','contratos',$2,$3)`,
      [req.user.id, id, JSON.stringify({ valor: contrato.valor, taxa_v8: contrato.taxa_v8 })]
    )

    // Libera acesso do investidor ao perfil completo do tomador
    await pool.query(
      `UPDATE users SET status='ativo' WHERE id=$1`,
      [contrato.tomador_id]
    )

    res.json({ contrato, taxa_v8_cobrada: taxa_v8_valor })
  } catch (e) {
    console.error('[CONTRATO] desembolsar:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── GET /api/contratos — Lista contratos do investidor ────────
export async function listar(req, res) {
  try {
    const r = await pool.query(
      `SELECT c.*, u.name AS tomador_nome, u.email AS tomador_email,
              (SELECT COUNT(*) FROM parcelas p WHERE p.contrato_id=c.id AND p.status='paga') AS parcelas_pagas,
              (SELECT COUNT(*) FROM parcelas p WHERE p.contrato_id=c.id) AS total_parcelas
       FROM contratos c
       JOIN users u ON u.id=c.tomador_id
       WHERE c.investidor_id=$1
       ORDER BY c.criado_em DESC`,
      [req.user.id]
    )
    res.json({ contratos: r.rows })
  } catch (e) {
    console.error('[CONTRATO] listar:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── GET /api/contratos/:id — Detalhes do contrato + parcelas ──
export async function detalhe(req, res) {
  try {
    const [contratoRes, parcelasRes] = await Promise.all([
      pool.query(
        `SELECT c.*, u.name AS tomador_nome, u.email AS tomador_email,
                u.id AS tomador_id,
                tp.telefone, tp.whatsapp, tp.cpf_cnpj,
                tp.cidade, tp.estado
         FROM contratos c
         JOIN users u ON u.id=c.tomador_id
         LEFT JOIN tomador_perfil tp ON tp.user_id=c.tomador_id
         WHERE c.id=$1 AND c.investidor_id=$2`,
        [req.params.id, req.user.id]
      ),
      pool.query(
        'SELECT * FROM parcelas WHERE contrato_id=$1 ORDER BY numero',
        [req.params.id]
      ),
    ])

    if (!contratoRes.rows.length)
      return res.status(404).json({ error: 'Contrato não encontrado' })

    res.json({ contrato: contratoRes.rows[0], parcelas: parcelasRes.rows })
  } catch (e) {
    console.error('[CONTRATO] detalhe:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── T-45/46: GET /api/contratos/clientes — Aba clientes ───────
// Só disponível após desembolso (contrato ativo)
export async function listarClientes(req, res) {
  try {
    const r = await pool.query(
      `SELECT DISTINCT ON (c.tomador_id)
         c.tomador_id, u.name, u.email, u.status AS user_status,
         tp.cpf_cnpj, tp.telefone, tp.whatsapp,
         tp.cidade, tp.estado, tp.profissao, tp.renda_declarada,
         c.id AS contrato_id, c.valor, c.status AS contrato_status,
         c.desembolsado_em, c.prazo_meses, c.taxa_juros_mes
       FROM contratos c
       JOIN users u ON u.id=c.tomador_id
       LEFT JOIN tomador_perfil tp ON tp.user_id=c.tomador_id
       WHERE c.investidor_id=$1 AND c.status IN ('ativo','inadimplente','quitado')
       ORDER BY c.tomador_id, c.criado_em DESC`,
      [req.user.id]
    )
    res.json({ clientes: r.rows })
  } catch (e) {
    console.error('[CONTRATO] listarClientes:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}
