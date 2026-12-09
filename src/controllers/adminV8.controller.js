import pool from '../config/db.js'

// ── T-53: GET /api/admin/v8/servicos — Catálogo de serviços ──
export async function listarServicos(req, res) {
  try {
    const r = await pool.query('SELECT * FROM servicos ORDER BY criado_em')
    res.json({ servicos: r.rows })
  } catch (e) { res.status(500).json({ error: 'Erro interno' }) }
}

export async function atualizarServico(req, res) {
  const { nome, descricao, valor, ativo } = req.body
  try {
    const r = await pool.query(
      `UPDATE servicos SET
         nome=$1, descricao=$2, valor=$3, ativo=$4, atualizado_em=NOW()
       WHERE id=$5 RETURNING *`,
      [nome, descricao, valor, ativo ?? true, req.params.id]
    )
    if (!r.rows.length) return res.status(404).json({ error: 'Serviço não encontrado' })
    res.json({ servico: r.rows[0] })
  } catch (e) { res.status(500).json({ error: 'Erro interno' }) }
}

// ── T-54: GET /api/admin/v8/financeiro — Livro financeiro ────
export async function financeiro(req, res) {
  const { inicio, fim } = req.query
  const dtInicio = inicio || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
  const dtFim    = fim    || new Date().toISOString().slice(0, 10)

  try {
    const [ledgerRes, taxasRes, desembolsosRes, recebimentosRes, custosRes] = await Promise.all([
      pool.query(
        `SELECT tipo,
                SUM(valor) AS total,
                COUNT(*) AS qtd
         FROM ledger
         WHERE criado_em::date BETWEEN $1 AND $2
         GROUP BY tipo ORDER BY tipo`,
        [dtInicio, dtFim]
      ),
      pool.query(
        `SELECT s.codigo, s.nome, COUNT(po.id) AS cobranças, SUM(po.valor) AS receita
         FROM payment_orders po JOIN servicos s ON s.id=po.servico_id
         WHERE po.status='pago' AND po.pago_em::date BETWEEN $1 AND $2
         GROUP BY s.codigo, s.nome ORDER BY receita DESC`,
        [dtInicio, dtFim]
      ),
      pool.query(
        `SELECT SUM(valor) AS total, COUNT(*) AS qtd
         FROM ledger WHERE tipo='desembolso' AND criado_em::date BETWEEN $1 AND $2`,
        [dtInicio, dtFim]
      ),
      pool.query(
        `SELECT SUM(valor) AS total, COUNT(*) AS qtd
         FROM ledger WHERE tipo='recebimento' AND criado_em::date BETWEEN $1 AND $2`,
        [dtInicio, dtFim]
      ),
      pool.query(
        `SELECT tipo, SUM(valor) AS total FROM analise_custos
         WHERE criado_em::date BETWEEN $1 AND $2 GROUP BY tipo`,
        [dtInicio, dtFim]
      ),
    ])

    const receita_taxas = Number(taxasRes.rows.reduce((s, r) => s + Number(r.receita || 0), 0))
    const desembolsos   = Number(desembolsosRes.rows[0]?.total || 0)
    const recebimentos  = Number(recebimentosRes.rows[0]?.total || 0)
    const custo_analise = custosRes.rows.reduce((s, r) => s + Number(r.total || 0), 0)

    res.json({
      periodo: { inicio: dtInicio, fim: dtFim },
      resumo: {
        receita_taxas,
        desembolsos,
        recebimentos,
        custo_analise,
        resultado_liquido: receita_taxas - custo_analise,
      },
      por_servico:    taxasRes.rows,
      custos_analise: custosRes.rows,
      ledger_totais:  ledgerRes.rows,
    })
  } catch (e) {
    console.error('[ADMIN] financeiro:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── T-55: GET/PATCH /api/admin/v8/usuarios ───────────────────
export async function listarUsuarios(req, res) {
  const { role, status } = req.query
  try {
    const wheres = []
    const params = []
    if (role)   { params.push(role);   wheres.push(`role=$${params.length}`) }
    if (status) { params.push(status); wheres.push(`status=$${params.length}`) }
    const where = wheres.length ? 'WHERE ' + wheres.join(' AND ') : ''
    const r = await pool.query(
      `SELECT id, name, email, role, ativo, status, criado_em FROM users ${where} ORDER BY criado_em DESC`,
      params
    )
    res.json({ usuarios: r.rows, total: r.rows.length })
  } catch (e) { res.status(500).json({ error: 'Erro interno' }) }
}

// ── T-56: GET /api/admin/v8/relatorios ───────────────────────
export async function relatorios(req, res) {
  try {
    const [
      totalUsuariosRes, totalContratosRes, totalSolicitacoesRes,
      marginsPorAnaliseRes, receitaMensalRes,
    ] = await Promise.all([
      pool.query(`SELECT role, COUNT(*) AS total, COUNT(*) FILTER (WHERE ativo) AS ativos FROM users GROUP BY role`),
      pool.query(`SELECT status, COUNT(*) AS total, SUM(valor) AS volume FROM contratos GROUP BY status`),
      pool.query(`SELECT status, COUNT(*) AS total FROM solicitacoes GROUP BY status`),
      pool.query(
        `SELECT
           po.id, po.valor AS receita, po.pago_em,
           (SELECT SUM(ac.valor) FROM analise_custos ac WHERE ac.solicitacao_id IS NOT NULL LIMIT 1) AS custo
         FROM payment_orders po JOIN servicos s ON s.id=po.servico_id
         WHERE po.status='pago' AND s.codigo='TAXA_CADASTRO'
         ORDER BY po.pago_em DESC LIMIT 10`
      ),
      pool.query(
        `SELECT TO_CHAR(criado_em, 'YYYY-MM') AS mes, tipo, SUM(valor) AS total
         FROM ledger WHERE criado_em >= NOW() - INTERVAL '6 months'
         GROUP BY mes, tipo ORDER BY mes`
      ),
    ])

    res.json({
      usuarios:         totalUsuariosRes.rows,
      contratos:        totalContratosRes.rows,
      solicitacoes:     totalSolicitacoesRes.rows,
      receita_mensal:   receitaMensalRes.rows,
      ultimas_receitas: marginsPorAnaliseRes.rows,
    })
  } catch (e) {
    console.error('[ADMIN] relatorios:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}
