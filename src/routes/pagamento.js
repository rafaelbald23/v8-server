import { Router } from 'express'
import { auth } from '../middlewares/auth.js'
import { isTomador, isInvestidor } from '../middlewares/roles.js'
import {
  statusTaxa,
  criarCobrancaTaxa,
  criarCobrancaAnalise,
  statusOrder,
  webhook,
  simularPagamento,
} from '../controllers/pagamento.controller.js'

const router = Router()

// Webhook público (chamado pelo Asaas)
router.post('/webhook', webhook)

// Rotas do tomador
router.get('/taxa',          auth, isTomador, statusTaxa)
router.post('/taxa',         auth, isTomador, criarCobrancaTaxa)
router.get('/:orderId/status',       auth, statusOrder)
router.post('/:orderId/simular',     auth, isTomador, simularPagamento)

// T-24: Taxa de análise detalhada (R$2) — paga pelo investidor
router.post('/analise/:solicitacaoId', auth, isInvestidor, criarCobrancaAnalise)

export default router
