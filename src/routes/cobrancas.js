import { Router } from 'express'
import { auth } from '../middlewares/auth.js'
import { isInvestidor } from '../middlewares/roles.js'
import { requireAtivo } from '../middlewares/requireAtivo.js'
import {
  painel, registrarPagamento, inadimplentes,
  listarAgenda, criarAgenda, concluirAgenda,
} from '../controllers/cobranca.controller.js'

const router = Router()
router.use(auth, requireAtivo, isInvestidor)

// T-47/48: Cobranças
router.get('/painel',              painel)
router.get('/inadimplentes',       inadimplentes)
router.post('/parcelas/:id/pagar', registrarPagamento)

// T-48/49: Agenda
router.get('/agenda',              listarAgenda)
router.post('/agenda',             criarAgenda)
router.patch('/agenda/:id/concluir', concluirAgenda)

export default router
