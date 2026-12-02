import { Router } from 'express'
import { auth } from '../middlewares/auth.js'
import { isInvestidor, isAdmin } from '../middlewares/roles.js'
import { requireAtivo } from '../middlewares/requireAtivo.js'
import { processarAnalise, getCustos } from '../controllers/analise.controller.js'

const router = Router()

// Apenas investidor ou admin pode disparar a análise
router.post('/:solicitacaoId',        auth, requireAtivo, isInvestidor, processarAnalise)
router.get('/:solicitacaoId/custos',  auth, requireAtivo, isInvestidor, getCustos)

export default router
