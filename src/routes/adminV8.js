import { Router } from 'express'
import { auth } from '../middlewares/auth.js'
import { isAdmin } from '../middlewares/roles.js'
import { requireAtivo } from '../middlewares/requireAtivo.js'
import { listarServicos, atualizarServico, financeiro, listarUsuarios, relatorios } from '../controllers/adminV8.controller.js'
import { listar as listarAuto, criar as criarAuto, atualizar as atualizarAuto, disparar, getLogs } from '../controllers/automacao.controller.js'
import { getConsentimentos, excluirUsuario, auditoria } from '../controllers/lgpdAdmin.controller.js'

const router = Router()
router.use(auth, requireAtivo, isAdmin)

// T-53: Catálogo de serviços
router.get('/servicos',         listarServicos)
router.patch('/servicos/:id',   atualizarServico)

// T-54: Livro financeiro
router.get('/financeiro',       financeiro)

// T-55: Gestão de usuários
router.get('/usuarios',         listarUsuarios)

// T-56: Relatórios
router.get('/relatorios',       relatorios)

// T-57/58/59: Automações
router.get('/automacoes',                listarAuto)
router.post('/automacoes',               criarAuto)
router.patch('/automacoes/:id',          atualizarAuto)
router.post('/automacoes/disparar',      disparar)
router.get('/automacoes/log',            getLogs)

// T-60: LGPD
router.get('/lgpd/consentimentos/:userId', getConsentimentos)
router.delete('/lgpd/usuarios/:userId',    excluirUsuario)
router.get('/lgpd/auditoria',              auditoria)

export default router
