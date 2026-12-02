import { Router } from 'express'
import { auth } from '../middlewares/auth.js'
import { isTomador, isInvestidor } from '../middlewares/roles.js'
import { requireAtivo } from '../middlewares/requireAtivo.js'
import { upload } from '../config/upload.js'
import {
  criar, listarTomador, enviarExtrato,
  listarInvestidor, preAnalise, analiseDetalhada,
} from '../controllers/solicitacao.controller.js'

const router = Router()

// ── Tomador ───────────────────────────────────────────────────
router.post('/',                   auth, requireAtivo, isTomador, criar)
router.get('/minhas',              auth, isTomador, listarTomador)
router.post('/:id/extratos',       auth, isTomador, upload.single('arquivo'), enviarExtrato)

// ── Investidor ────────────────────────────────────────────────
router.get('/',                    auth, requireAtivo, isInvestidor, listarInvestidor)
router.get('/:id/pre-analise',     auth, requireAtivo, isInvestidor, preAnalise)
router.get('/:id/analise',         auth, requireAtivo, isInvestidor, analiseDetalhada)

export default router
