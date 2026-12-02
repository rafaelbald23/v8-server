import bcrypt from 'bcryptjs'
import pool from '../config/db.js'
import { isValidPassword } from '../utils/validators.js'

// ── PATCH /api/auth/senha ─────────────────────────────────────
export async function trocarSenha(req, res) {
  const { senha_atual, nova_senha } = req.body

  if (!senha_atual || !nova_senha)
    return res.status(400).json({ error: 'Senha atual e nova senha são obrigatórias' })

  if (!isValidPassword(nova_senha))
    return res.status(400).json({ error: 'Nova senha deve ter ao menos 8 caracteres com letras e números' })

  try {
    const result = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id])
    if (!result.rows.length)
      return res.status(404).json({ error: 'Usuário não encontrado' })

    const ok = await bcrypt.compare(senha_atual, result.rows[0].password_hash)
    if (!ok)
      return res.status(401).json({ error: 'Senha atual incorreta' })

    const hash = await bcrypt.hash(nova_senha, 10)
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, req.user.id])

    res.json({ ok: true })
  } catch (e) {
    console.error('[AUTH] trocarSenha:', e.message)
    res.status(500).json({ error: 'Erro interno' })
  }
}
