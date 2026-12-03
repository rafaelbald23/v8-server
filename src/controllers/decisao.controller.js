import pool from '../config/db.js'

// ── T-37/38: GET /api/central/:solicitacaoId — Dossiê completo ──
export async function getDossie(req, res) {
  const { solicitacaoId } = req.params
  try {
    const [solRes, custoRes, auditRes] = await Promise.all([
      pool.query(
        `SELECT
           s.*, u.name AS tomador_nome, u.email AS tomador_email, u.id AS tomador_id,
           u.ativo, u.status AS user_status,
           tp.cpf_cnpj, tp.tipo_pessoa, tp.data_nascimento, tp.telefone, tp.whatsapp,
           tp.cep, tp.logradouro, tp.bairro, tp.cidade, tp.estado,
           tp.profissao, tp.empresa_empregadora, tp.renda_declarada, tp.tempo_emprego_meses,
           tp.finalidade_credito
         FROM solicitacoes s
         JOIN users u ON u.id = s.tomador_id
         LEFT JOIN tomador_perfil tp ON tp.user_id = s.tomador_id
         WHERE s.id = $1`,
        [solicitacaoId]
      ),
      pool.query(
        `SELECT tipo, valor, descricao FROM analise_custos WHERE solicitacao_id = $1`,
        [solicitacaoId]
      ),
      pool.query(
        `SELECT al.acao, al.detalhe, al.criado_em, u.name AS responsavel
         FROM audit_log al
         LEFT JOIN users u ON u.id = al.user_id
         WHERE al.tabela = 'solicitacoes' AND al.registro_id = $1
         ORDER BY al.criado_em DESC`,
        [solicitacaoId]
      ),
    ])

    if (!solRes.rows.length)
      return res.status(404).json({ error: 'Solicitação não encontrada' })

    const sol = solRes.rows[0]

    // Busca documentos e contatos
    const [docs, contatos] = await Promise.all([
      pool.query('SELECT tipo, status, nome_arquivo FROM tomador_documentos WHERE user_id=$1', [sol.tomador_id]),
      pool.query('SELECT tipo, nome, telefone, relacao FROM tomador_contatos WHERE user_id=$1', [sol.tomador_id]),
    ])

    const custoTotal = custoRes.rows.reduce((s, c) => s + Number(c.valor), 0)

    res.json({
      solicitacao:  sol,
      documentos:   docs.rows,
      contatos:     contatos.rows,
      custos:       { itens: custoRes.rows, total: custoTotal },
      historico:    auditRes.rows,
    })
  } catch (e) {
    console.error('[DECISAO] getDossie:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── T-39/40: POST /api/central/:solicitacaoId/decisao ─────────
export async function registrarDecisao(req, res) {
  const { solicitacaoId } = req.params
  const { decisao, motivo, taxa_juros_mes } = req.body
  // decisao: 'aprovar' | 'recusar' | 'solicitar_documentos'

  const decisoesValidas = ['aprovar', 'recusar', 'solicitar_documentos']
  if (!decisoesValidas.includes(decisao))
    return res.status(400).json({ error: `Decisão inválida. Use: ${decisoesValidas.join(', ')}` })

  if (!motivo || motivo.trim().length < 5)
    return res.status(400).json({ error: 'Informe o motivo da decisão (mínimo 5 caracteres)' })

  if (decisao === 'aprovar' && (!taxa_juros_mes || taxa_juros_mes <= 0))
    return res.status(400).json({ error: 'Informe a taxa de juros mensal para aprovação' })

  try {
    const sol = await pool.query('SELECT * FROM solicitacoes WHERE id=$1', [solicitacaoId])
    if (!sol.rows.length) return res.status(404).json({ error: 'Solicitação não encontrada' })

    const novoStatus = {
      aprovar:               'aprovada',
      recusar:               'recusada',
      solicitar_documentos:  'aguardando_analise',
    }[decisao]

    // Atualiza status da solicitação e vincula o investidor
    await pool.query(
      `UPDATE solicitacoes
       SET status=$1, investidor_id=$2, atualizado_em=NOW()
       WHERE id=$3`,
      [novoStatus, req.user.id, solicitacaoId]
    )

    // T-40: Registra na trilha de auditoria
    await pool.query(
      `INSERT INTO audit_log (user_id, acao, tabela, registro_id, detalhe, ip)
       VALUES ($1,$2,'solicitacoes',$3,$4,$5)`,
      [
        req.user.id,
        `DECISAO_${decisao.toUpperCase()}`,
        solicitacaoId,
        JSON.stringify({ decisao, motivo, taxa_juros_mes: taxa_juros_mes || null, novoStatus }),
        req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress,
      ]
    )

    res.json({
      ok: true,
      solicitacao_id: solicitacaoId,
      decisao,
      novo_status: novoStatus,
      investidor_id: req.user.id,
    })
  } catch (e) {
    console.error('[DECISAO] registrarDecisao:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── GET /api/central — Lista solicitações com análise pendente ─
export async function listarPendentes(req, res) {
  try {
    const r = await pool.query(
      `SELECT s.id, s.valor_solicitado, s.prazo_meses, s.status, s.criado_em,
              u.name AS tomador_nome, u.id AS tomador_id,
              tp.renda_declarada, tp.profissao, tp.cidade, tp.estado,
              (SELECT COUNT(*) FROM analise_custos ac WHERE ac.solicitacao_id = s.id) AS analises_feitas
       FROM solicitacoes s
       JOIN users u ON u.id = s.tomador_id
       LEFT JOIN tomador_perfil tp ON tp.user_id = s.tomador_id
       WHERE s.investidor_id = $1 OR s.status IN ('aguardando_analise','em_analise')
       ORDER BY s.criado_em DESC
       LIMIT 50`,
      [req.user.id]
    )
    res.json({ solicitacoes: r.rows })
  } catch (e) {
    console.error('[DECISAO] listarPendentes:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}
