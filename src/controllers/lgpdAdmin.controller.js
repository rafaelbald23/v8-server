import pool from '../config/db.js'

// ── T-60: LGPD — consentimento, retenção e auditoria ─────────

// GET /api/lgpd-admin/consentimentos/:userId
export async function getConsentimentos(req, res) {
  try {
    const r = await pool.query(
      `SELECT tipo, aceito, versao, ip, criado_em FROM consentimentos
       WHERE user_id=$1 ORDER BY criado_em DESC`,
      [req.params.userId]
    )
    res.json({ consentimentos: r.rows })
  } catch (e) { res.status(500).json({ error: 'Erro interno' }) }
}

// DELETE /api/lgpd-admin/usuarios/:userId — Exclusão LGPD
export async function excluirUsuario(req, res) {
  const { motivo } = req.body
  if (!motivo) return res.status(400).json({ error: 'Informe o motivo da exclusão' })

  try {
    const user = await pool.query('SELECT id, name, email, role FROM users WHERE id=$1', [req.params.userId])
    if (!user.rows.length) return res.status(404).json({ error: 'Usuário não encontrado' })

    const u = user.rows[0]

    // Registra na auditoria antes de excluir
    await pool.query(
      `INSERT INTO audit_log (user_id, acao, tabela, registro_id, detalhe)
       VALUES ($1,'EXCLUSAO_LGPD','users',$2,$3)`,
      [req.user.id, u.id, JSON.stringify({ nome: u.name, email: u.email, motivo, excluido_em: new Date() })]
    )

    // Anonimiza em vez de excluir fisicamente (preserva integridade referencial)
    await pool.query(
      `UPDATE users SET
         name='[Excluído]',
         email='excluido-${u.id}@v8.invalid',
         password_hash='DELETED',
         ativo=false,
         status='bloqueado',
         avatar_url=null
       WHERE id=$1`,
      [u.id]
    )

    // Remove dados pessoais do perfil
    if (u.role === 'tomador') {
      await pool.query(
        `UPDATE tomador_perfil SET
           cpf_cnpj=null, data_nascimento=null, telefone=null, whatsapp=null,
           cep=null, logradouro=null, numero=null, bairro=null
         WHERE user_id=$1`,
        [u.id]
      )
      await pool.query('DELETE FROM tomador_contatos WHERE user_id=$1', [u.id])
    }

    res.json({ ok: true, mensagem: `Dados de ${u.name} anonimizados conforme LGPD` })
  } catch (e) {
    console.error('[LGPD] excluir:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}

// GET /api/lgpd-admin/auditoria
export async function auditoria(req, res) {
  const { acao, limit = 50 } = req.query
  try {
    const where = acao ? 'WHERE al.acao=$2' : ''
    const params = acao ? [Number(limit), acao] : [Number(limit)]
    const r = await pool.query(
      `SELECT al.*, u.name AS responsavel_nome
       FROM audit_log al LEFT JOIN users u ON u.id=al.user_id
       ${where} ORDER BY al.criado_em DESC LIMIT $1`,
      params
    )
    res.json({ registros: r.rows })
  } catch (e) { res.status(500).json({ error: 'Erro interno' }) }
}
