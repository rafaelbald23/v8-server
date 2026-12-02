import pool from '../config/db.js'

// ── POST /api/solicitacoes — T-25: Tomador cria solicitação ───
export async function criar(req, res) {
  const { valor_solicitado, prazo_meses, finalidade } = req.body

  if (!valor_solicitado || valor_solicitado <= 0)
    return res.status(400).json({ error: 'Valor deve ser maior que zero' })
  if (!prazo_meses || prazo_meses < 1 || prazo_meses > 60)
    return res.status(400).json({ error: 'Prazo deve ser entre 1 e 60 meses' })

  // Verifica se o tomador está ativo (pagou a taxa)
  const user = await pool.query('SELECT ativo, status FROM users WHERE id = $1', [req.user.id])
  if (!user.rows[0]?.ativo)
    return res.status(403).json({ error: 'Conta pendente. Pague a taxa de cadastro para solicitar crédito.', code: 'ACCOUNT_PENDING' })

  try {
    const r = await pool.query(
      `INSERT INTO solicitacoes (tomador_id, valor_solicitado, prazo_meses, finalidade, status)
       VALUES ($1,$2,$3,$4,'aguardando_analise') RETURNING *`,
      [req.user.id, valor_solicitado, prazo_meses, finalidade || null]
    )
    res.status(201).json({ solicitacao: r.rows[0] })
  } catch (e) {
    console.error('[SOL] criar:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── GET /api/solicitacoes — Tomador lista suas solicitações ───
export async function listarTomador(req, res) {
  try {
    const r = await pool.query(
      `SELECT s.*, u.name AS investidor_nome
       FROM solicitacoes s
       LEFT JOIN users u ON u.id = s.investidor_id
       WHERE s.tomador_id = $1
       ORDER BY s.criado_em DESC`,
      [req.user.id]
    )
    res.json({ solicitacoes: r.rows })
  } catch (e) {
    console.error('[SOL] listarTomador:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── T-26: POST /api/solicitacoes/:id/extratos — Envio de extratos ──
export async function enviarExtrato(req, res) {
  const { id } = req.params
  if (!req.file)
    return res.status(400).json({ error: 'Nenhum arquivo enviado' })

  try {
    // Verifica que a solicitação pertence ao tomador
    const sol = await pool.query(
      'SELECT id FROM solicitacoes WHERE id=$1 AND tomador_id=$2',
      [id, req.user.id]
    )
    if (!sol.rows.length) return res.status(404).json({ error: 'Solicitação não encontrada' })

    // Salva como documento do tomador com tipo 'extrato_bancario'
    const url = `${req.user.id}/${req.file.filename}`.replace(/\\/g, '/')
    const r = await pool.query(
      `INSERT INTO tomador_documentos (user_id, tipo, url, nome_arquivo, tamanho_bytes, mime_type, status)
       VALUES ($1,'extrato_bancario',$2,$3,$4,$5,'pendente') RETURNING *`,
      [req.user.id, url, req.file.originalname, req.file.size, req.file.mimetype]
    )
    res.status(201).json({ documento: r.rows[0] })
  } catch (e) {
    console.error('[SOL] enviarExtrato:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── T-27: GET /api/investidor/solicitacoes — Painel do investidor ──
export async function listarInvestidor(req, res) {
  const { status, page = 1, limit = 20 } = req.query
  const offset = (Number(page) - 1) * Number(limit)

  try {
    const where = status ? `AND s.status = $3` : ''
    const params = status
      ? [Number(limit), offset, status]
      : [Number(limit), offset]

    const r = await pool.query(
      `SELECT
         s.id, s.valor_solicitado, s.prazo_meses, s.finalidade, s.status, s.criado_em,
         u.name AS tomador_nome, u.id AS tomador_id,
         p.renda_declarada, p.profissao,
         -- Pré-análise pública: só dados básicos sem análise detalhada
         CASE WHEN s.status = 'aguardando_analise' THEN true ELSE false END AS pode_analisar
       FROM solicitacoes s
       JOIN users u ON u.id = s.tomador_id
       LEFT JOIN tomador_perfil p ON p.user_id = s.tomador_id
       WHERE s.status IN ('aguardando_analise','em_analise') ${where}
       ORDER BY s.criado_em DESC
       LIMIT $1 OFFSET $2`,
      params
    )

    const total = await pool.query(
      `SELECT COUNT(*) FROM solicitacoes WHERE status IN ('aguardando_analise','em_analise')${status ? ' AND status=$1' : ''}`,
      status ? [status] : []
    )

    res.json({
      solicitacoes: r.rows,
      total:  Number(total.rows[0].count),
      page:   Number(page),
      limit:  Number(limit),
    })
  } catch (e) {
    console.error('[SOL] listarInvestidor:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── T-28: GET /api/investidor/solicitacoes/:id/pre-analise ────
// Pré-análise gratuita — dados básicos visíveis antes de pagar
export async function preAnalise(req, res) {
  const { id } = req.params
  try {
    const r = await pool.query(
      `SELECT
         s.id, s.valor_solicitado, s.prazo_meses, s.finalidade, s.status, s.criado_em,
         u.name AS tomador_nome, u.id AS tomador_id,
         p.tipo_pessoa, p.profissao, p.cidade, p.estado,
         p.renda_declarada,
         COUNT(d.id) AS docs_enviados,
         COUNT(d.id) FILTER (WHERE d.status='aprovado') AS docs_aprovados
       FROM solicitacoes s
       JOIN users u ON u.id = s.tomador_id
       LEFT JOIN tomador_perfil p ON p.user_id = s.tomador_id
       LEFT JOIN tomador_documentos d ON d.user_id = s.tomador_id
       WHERE s.id = $1
       GROUP BY s.id, u.name, u.id, p.tipo_pessoa, p.profissao, p.cidade, p.estado, p.renda_declarada`,
      [id]
    )
    if (!r.rows.length) return res.status(404).json({ error: 'Solicitação não encontrada' })
    res.json({ pre_analise: r.rows[0] })
  } catch (e) {
    console.error('[SOL] preAnalise:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// ── T-29: GET /api/investidor/solicitacoes/:id/analise — Análise detalhada (paga) ──
export async function analiseDetalhada(req, res) {
  const { id } = req.params
  try {
    // Verifica se o investidor pagou pela análise desta solicitação
    const pago = await pool.query(
      `SELECT po.status FROM payment_orders po
       JOIN servicos s ON s.id = po.servico_id
       WHERE po.user_id = $1 AND s.codigo = 'ANALISE_DETALHADA'
         AND po.gateway_id LIKE $2 AND po.status = 'pago'`,
      [req.user.id, `%${id}%`]
    )

    const analiseLibera = pago.rows.length > 0

    const r = await pool.query(
      `SELECT
         s.id, s.valor_solicitado, s.prazo_meses, s.finalidade, s.status, s.criado_em,
         u.name AS tomador_nome, u.email AS tomador_email, u.id AS tomador_id,
         p.cpf_cnpj, p.tipo_pessoa, p.data_nascimento, p.telefone, p.whatsapp,
         p.cep, p.logradouro, p.bairro, p.cidade, p.estado,
         p.profissao, p.empresa_empregadora, p.renda_declarada, p.tempo_emprego_meses,
         p.finalidade_credito
       FROM solicitacoes s
       JOIN users u ON u.id = s.tomador_id
       LEFT JOIN tomador_perfil p ON p.user_id = s.tomador_id
       WHERE s.id = $1`,
      [id]
    )

    if (!r.rows.length) return res.status(404).json({ error: 'Solicitação não encontrada' })

    const dados = r.rows[0]

    // Se não pagou, retorna apenas dados básicos (igual à pré-análise)
    if (!analiseLibera) {
      return res.status(402).json({
        error: 'Análise detalhada requer pagamento',
        code:  'PAYMENT_REQUIRED',
        pre_analise: {
          id: dados.id, valor_solicitado: dados.valor_solicitado,
          prazo_meses: dados.prazo_meses, tomador_nome: dados.tomador_nome,
          cidade: dados.cidade, estado: dados.estado, profissao: dados.profissao,
        },
      })
    }

    // Busca documentos e contatos
    const [docs, contatos] = await Promise.all([
      pool.query('SELECT tipo, status, nome_arquivo FROM tomador_documentos WHERE user_id=$1', [dados.tomador_id]),
      pool.query('SELECT tipo, nome, telefone, relacao FROM tomador_contatos WHERE user_id=$1', [dados.tomador_id]),
    ])

    res.json({
      analise: {
        ...dados,
        documentos: docs.rows,
        contatos:   contatos.rows,
        analise_paga: true,
      },
    })
  } catch (e) {
    console.error('[SOL] analiseDetalhada:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}
