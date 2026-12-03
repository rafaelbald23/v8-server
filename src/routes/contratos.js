import { Router } from 'express'
import { auth } from '../middlewares/auth.js'
import { isTomador, isInvestidor } from '../middlewares/roles.js'
import { requireAtivo } from '../middlewares/requireAtivo.js'
import {
  gerarContrato, assinarContrato, desembolsar,
  listar, detalhe, listarClientes,
} from '../controllers/contrato.controller.js'

const router = Router()

// Investidor
router.post('/',             auth, requireAtivo, isInvestidor, gerarContrato)
router.get('/',              auth, requireAtivo, isInvestidor, listar)
router.get('/clientes',      auth, requireAtivo, isInvestidor, listarClientes)
router.get('/:id',           auth, requireAtivo, isInvestidor, detalhe)
router.post('/:id/desembolsar', auth, requireAtivo, isInvestidor, desembolsar)

// Tomador
router.post('/:id/assinar',  auth, requireAtivo, isTomador, assinarContrato)

export default router
