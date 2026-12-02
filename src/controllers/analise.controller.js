import pool from '../config/db.js'
import {
  normalizarTransacoes,
  calcularRenda,
  detectarPadroes,
  calcularScore,
  calcularCustoAnalise,
  nivelRisco,
} from '../services/analise.js'

// ── POST /api/analise/:solicitacaoId — Processa análise completa ──
export async function processarAnalise(req, res) {
  const { solicitacaoId } = req.params
  const { transacoes_manuais = [] } = req.body // array de transações opcionais

  try {
    // Busca a solicitação
    const sol = await pool.query(
      `SELECT s.*, u.name, tp.renda_declarada
       FROM solicitacoes s
       JOIN users u ON u.id = s.tomador_id
       LEFT JOIN tomador_perfil tp ON tp.user_id = s.tomador_id
       WHERE s.id = $1`,
      [solicitacaoId]
    )
    if (!sol.rows.length) return res.status(404).json({ error: 'Solicitação não encontrada' })
    const solicitacao = sol.rows[0]

    // Busca documentos e contatos do tomador
    const [docs, contatos] = await Promise.all([
      pool.query('SELECT tipo, status FROM tomador_documentos WHERE user_id=$1', [solicitacao.tomador_id]),
      pool.query('SELECT COUNT(*) as total FROM tomador_contatos WHERE user_id=$1', [solicitacao.tomador_id]),
    ])

    const docs_aprovados         = docs.rows.filter(d => d.status === 'aprovado').length
    const contatos_cadastrados   = Number(contatos.rows[0]?.total || 0)

    // T-32: Normaliza transações
    const transacoes = normalizarTransacoes(transacoes_manuais)

    // T-33: Calcula renda e custo de vida
    const renda = calcularRenda(transacoes)

    // T-34: Detecta padrões comportamentais
    const padroes = detectarPadroes(transacoes, renda)

    // T-35: Score V8
    const score = calcularScore({
      renda,
      padroes,
      renda_declarada:     Number(solicitacao.renda_declarada || 0),
      valor_solicitado:    Number(solicitacao.valor_solicitado),
      prazo_meses:         Number(solicitacao.prazo_meses),
      docs_aprovados,
      contatos_cadastrados,
    })

    const risco = nivelRisco(score)

    // T-36: Registra custo da análise
    const custoItens = [
      { tipo: 'ia',          valor: 0.80, descricao: 'Processamento IA V8' },
      { tipo: 'armazenamento', valor: 0.10, descricao: 'Armazenamento de dados' },
    ]
    const { total: custoTotal } = calcularCustoAnalise(custoItens)

    // Salva os custos no banco
    for (const item of custoItens) {
      await pool.query(
        `INSERT INTO analise_custos (solicitacao_id, tipo, valor, descricao)
         VALUES ($1,$2,$3,$4)`,
        [solicitacaoId, item.tipo, item.valor, item.descricao]
      )
    }

    // Atualiza status da solicitação para 'em_analise'
    await pool.query(
      `UPDATE solicitacoes SET status='em_analise', atualizado_em=NOW() WHERE id=$1`,
      [solicitacaoId]
    )

    // Monta resultado da análise
    const resultado = {
      solicitacao_id:        solicitacaoId,
      tomador_nome:          solicitacao.name,
      valor_solicitado:      Number(solicitacao.valor_solicitado),
      prazo_meses:           Number(solicitacao.prazo_meses),
      score,
      risco,
      renda,
      padroes,
      docs_aprovados,
      contatos_cadastrados,
      comprometimento_estimado: renda.renda_recorrente > 0
        ? ((Number(solicitacao.valor_solicitado) * 0.035 * Math.pow(1.035, Number(solicitacao.prazo_meses))) /
           (Math.pow(1.035, Number(solicitacao.prazo_meses)) - 1) / renda.renda_recorrente * 100).toFixed(1)
        : null,
      custo_analise: custoTotal,
      processado_em: new Date().toISOString(),
    }

    res.json({ analise: resultado })
  } catch (e) {
    console.error('[ANALISE] processarAnalise:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── GET /api/analise/:solicitacaoId/custos ────────────────────
export async function getCustos(req, res) {
  try {
    const r = await pool.query(
      'SELECT * FROM analise_custos WHERE solicitacao_id=$1 ORDER BY criado_em',
      [req.params.solicitacaoId]
    )
    const total = r.rows.reduce((s, c) => s + Number(c.valor), 0)
    res.json({ custos: r.rows, total })
  } catch (e) {
    console.error('[ANALISE] getCustos:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}
