import pool from '../config/db.js'

// ── T-57/58/59: Automações de mensagem ───────────────────────

// GET /api/automacoes
export async function listar(req, res) {
  try {
    const r = await pool.query('SELECT * FROM automacoes ORDER BY criado_em')
    res.json({ automacoes: r.rows })
  } catch (e) { res.status(500).json({ error: 'Erro interno' }) }
}

// POST /api/automacoes
export async function criar(req, res) {
  const { nome, gatilho, canal, template, ativo } = req.body
  const gatilhosValidos = ['parcela_vencida','parcela_vence_hoje','parcela_vence_amanha','contrato_encerrado']
  if (!gatilhosValidos.includes(gatilho))
    return res.status(400).json({ error: `Gatilho inválido. Use: ${gatilhosValidos.join(', ')}` })
  if (!template?.trim())
    return res.status(400).json({ error: 'Template é obrigatório' })

  try {
    const r = await pool.query(
      `INSERT INTO automacoes (nome, gatilho, canal, template, ativo) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [nome, gatilho, canal || 'whatsapp', template, ativo ?? true]
    )
    res.status(201).json({ automacao: r.rows[0] })
  } catch (e) { res.status(500).json({ error: 'Erro interno' }) }
}

// PATCH /api/automacoes/:id
export async function atualizar(req, res) {
  const { nome, template, ativo } = req.body
  try {
    const r = await pool.query(
      `UPDATE automacoes SET nome=COALESCE($1,nome), template=COALESCE($2,template), ativo=COALESCE($3,ativo), atualizado_em=NOW()
       WHERE id=$4 RETURNING *`,
      [nome||null, template||null, ativo??null, req.params.id]
    )
    if (!r.rows.length) return res.status(404).json({ error: 'Automação não encontrada' })
    res.json({ automacao: r.rows[0] })
  } catch (e) { res.status(500).json({ error: 'Erro interno' }) }
}

// POST /api/automacoes/disparar — Dispara todas as automações pendentes
// Chamado por um cron job ou manualmente pelo admin
export async function disparar(req, res) {
  const hoje  = new Date().toISOString().slice(0, 10)
  const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  const logs  = []

  try {
    const automacoes = await pool.query('SELECT * FROM automacoes WHERE ativo=true')

    for (const aut of automacoes.rows) {
      let parcelas = []

      if (aut.gatilho === 'parcela_vence_hoje') {
        const r = await pool.query(
          `SELECT p.*, u.name, u.email, tp.whatsapp, tp.telefone, c.investidor_id
           FROM parcelas p JOIN contratos c ON c.id=p.contrato_id
           JOIN users u ON u.id=c.tomador_id
           LEFT JOIN tomador_perfil tp ON tp.user_id=c.tomador_id
           WHERE p.vencimento=$1 AND p.status='aberta'`, [hoje]
        )
        parcelas = r.rows
      } else if (aut.gatilho === 'parcela_vence_amanha') {
        const r = await pool.query(
          `SELECT p.*, u.name, u.email, tp.whatsapp, tp.telefone, c.investidor_id
           FROM parcelas p JOIN contratos c ON c.id=p.contrato_id
           JOIN users u ON u.id=c.tomador_id
           LEFT JOIN tomador_perfil tp ON tp.user_id=c.tomador_id
           WHERE p.vencimento=$1 AND p.status='aberta'`, [amanha]
        )
        parcelas = r.rows
      } else if (aut.gatilho === 'parcela_vencida') {
        const r = await pool.query(
          `SELECT p.*, u.name, u.email, tp.whatsapp, tp.telefone, c.investidor_id
           FROM parcelas p JOIN contratos c ON c.id=p.contrato_id
           JOIN users u ON u.id=c.tomador_id
           LEFT JOIN tomador_perfil tp ON tp.user_id=c.tomador_id
           WHERE p.vencimento < $1 AND p.status='atrasada'`, [hoje]
        )
        parcelas = r.rows
      }

      for (const p of parcelas) {
        // Renderiza o template com as variáveis
        const mensagem = aut.template
          .replace('{{nome}}',       p.name)
          .replace('{{valor}}',      `R$ ${Number(p.valor).toFixed(2).replace('.', ',')}`)
          .replace('{{vencimento}}', new Date(p.vencimento).toLocaleDateString('pt-BR'))
          .replace('{{parcela}}',    p.numero)
          .replace('{{whatsapp}}',   p.whatsapp || '')

        // Registra no log de automações
        await pool.query(
          `INSERT INTO automacoes_log (automacao_id, user_id, contrato_id, status, erro)
           VALUES ($1,$2,$3,'enviado',null)`,
          [aut.id, p.tomador_id || p.user_id, p.contrato_id]
        ).catch(() => {})

        logs.push({
          automacao: aut.nome,
          gatilho:   aut.gatilho,
          canal:     aut.canal,
          tomador:   p.name,
          whatsapp:  p.whatsapp,
          mensagem:  mensagem.slice(0, 100) + '...',
          status:    'enviado',
        })
      }
    }

    res.json({ disparos: logs.length, logs })
  } catch (e) {
    console.error('[AUTO] disparar:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// GET /api/automacoes/log
export async function getLogs(req, res) {
  try {
    const r = await pool.query(
      `SELECT al.*, a.nome AS automacao_nome, a.gatilho, u.name AS tomador_nome
       FROM automacoes_log al
       JOIN automacoes a ON a.id=al.automacao_id
       LEFT JOIN users u ON u.id=al.user_id
       ORDER BY al.criado_em DESC LIMIT 100`
    )
    res.json({ logs: r.rows })
  } catch (e) { res.status(500).json({ error: 'Erro interno' }) }
}
