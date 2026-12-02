import { Router } from 'express'
import { register, login, me, logout } from '../controllers/auth.controller.js'
import { trocarSenha } from '../controllers/trocarSenha.controller.js'
import { auth } from '../middlewares/auth.js'

const router = Router()

router.post('/register', register)
router.post('/login',    login)
router.get('/me',        auth, me)
router.post('/logout',   auth, logout)
router.patch('/senha',   auth, trocarSenha)

export default router
