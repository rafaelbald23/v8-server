import { Router } from 'express'
import { auth } from '../middlewares/auth.js'
import { isInvestidor } from '../middlewares/roles.js'
import { requireAtivo } from '../middlewares/requireAtivo.js'
import { getDossie, registrarDecisao, listarPendentes } from '../controllers/decisao.controller.js'

const router = Router()

router.use(auth, requireAtivo, isInvestidor)

router.get('/',                           listarPendentes)
router.get('/:solicitacaoId',             getDossie)
router.post('/:solicitacaoId/decisao',    registrarDecisao)

export default router
