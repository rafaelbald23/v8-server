// ═══════════════════════════════════════════════════════════
// Motor de Análise V8 Exclusive — Sprint 6 (T-30 a T-36)
// ═══════════════════════════════════════════════════════════

// ── T-30/32: Ingestão e normalização de transações ───────────
/**
 * Categoriza uma descrição de transação
 * @param {string} descricao
 * @returns {string} categoria
 */
export function categorizarTransacao(descricao = '') {
  const d = descricao.toLowerCase()

  const categorias = [
    { cat: 'salario',      pads: ['salario','salário','pagamento','remuneracao','vencimento','folha'] },
    { cat: 'aluguel',      pads: ['aluguel','locacao','locação','condominio','condomínio'] },
    { cat: 'alimentacao',  pads: ['mercado','supermercado','padaria','restaurante','lanche','ifood','rappi','uber eats'] },
    { cat: 'transporte',   pads: ['uber','99','combustivel','gasolina','posto','estacionamento','metro','metro','onibus'] },
    { cat: 'saude',        pads: ['farmacia','drogaria','medico','médico','hospital','clinica','plano de saude'] },
    { cat: 'educacao',     pads: ['escola','faculdade','curso','mensalidade','colegio','colégio'] },
    { cat: 'lazer',        pads: ['netflix','spotify','amazon','cinema','show','bar','balada'] },
    { cat: 'apostas',      pads: ['bet','sportingbet','betano','pixbet','brazino','cassino','jogo','loteria'] },
    { cat: 'emprestimo',   pads: ['emprestimo','empréstimo','parcela','financiamento','crediario'] },
    { cat: 'cartao',       pads: ['cartao','cartão','visa','mastercard','amex','nubank','itau','bradesco'] },
    { cat: 'transferencia',pads: ['pix','ted','doc','transferencia','transferência'] },
    { cat: 'saque',        pads: ['saque','retirada','caixa','atm'] },
    { cat: 'outros',       pads: [] },
  ]

  for (const { cat, pads } of categorias) {
    if (pads.some(p => d.includes(p))) return cat
  }
  return 'outros'
}

/**
 * Normaliza array de transações brutas (OFX/CSV/manual)
 * @param {Array} transacoes — [{data, valor, descricao, tipo}]
 */
export function normalizarTransacoes(transacoes = []) {
  return transacoes.map(t => ({
    data:        t.data || t.dt,
    valor:       Math.abs(Number(t.valor || t.value || 0)),
    tipo:        Number(t.valor || t.value) >= 0 ? 'credito' : 'debito',
    descricao:   t.descricao || t.memo || t.description || '',
    categoria:   categorizarTransacao(t.descricao || t.memo || t.description || ''),
    original:    t,
  }))
}

// ── T-33: Cálculo de renda e custo de vida ───────────────────
/**
 * Analisa as transações e retorna resumo financeiro
 */
export function calcularRenda(transacoes = []) {
  const creditos = transacoes.filter(t => t.tipo === 'credito')
  const debitos  = transacoes.filter(t => t.tipo === 'debito')

  const totalCreditos = creditos.reduce((s, t) => s + t.valor, 0)
  const totalDebitos  = debitos.reduce((s, t)  => s + t.valor, 0)

  // Renda recorrente = créditos que aparecem mais de uma vez (salário, etc.)
  const contagens = {}
  creditos.forEach(t => {
    const key = t.categoria
    contagens[key] = (contagens[key] || 0) + 1
  })
  const rendaRecorrente = creditos
    .filter(t => contagens[t.categoria] > 1 && t.categoria === 'salario')
    .reduce((s, t) => s + t.valor, 0)

  // Despesas por categoria
  const despesasPorCategoria = {}
  debitos.forEach(t => {
    despesasPorCategoria[t.categoria] = (despesasPorCategoria[t.categoria] || 0) + t.valor
  })

  // Saldo médio (crédito - débito)
  const saldoMedio = totalCreditos - totalDebitos

  return {
    total_creditos:         totalCreditos,
    total_debitos:          totalDebitos,
    saldo_medio:            saldoMedio,
    renda_recorrente:       rendaRecorrente,
    despesas_por_categoria: despesasPorCategoria,
    meses_analisados:       1, // expandir com múltiplos extratos
  }
}

// ── T-34: Detecção de padrões comportamentais ────────────────
/**
 * Detecta padrões de risco e comportamentos relevantes
 */
export function detectarPadroes(transacoes = [], renda = {}) {
  const alertas  = []
  const positivos = []

  // Apostas/vícios
  const apostas = transacoes.filter(t => t.categoria === 'apostas')
  const valorApostas = apostas.reduce((s, t) => s + t.valor, 0)
  if (apostas.length > 0) {
    alertas.push({
      tipo:      'apostas',
      severity:  valorApostas > 500 ? 'alta' : 'media',
      descricao: `${apostas.length} transação(ões) de apostas detectada(s) — total: R$ ${valorApostas.toFixed(2)}`,
    })
  }

  // Saldo negativo frequente
  if (renda.saldo_medio < 0) {
    alertas.push({
      tipo:      'saldo_negativo',
      severity:  'alta',
      descricao: 'Despesas superam receitas no período analisado',
    })
  }

  // Muitos empréstimos ativos
  const emprestimos = transacoes.filter(t => t.categoria === 'emprestimo')
  if (emprestimos.length > 3) {
    alertas.push({
      tipo:      'multiplos_emprestimos',
      severity:  'media',
      descricao: `${emprestimos.length} pagamento(s) de empréstimo identificado(s)`,
    })
  }

  // Renda recorrente identificada (positivo)
  if (renda.renda_recorrente > 0) {
    positivos.push({ tipo: 'renda_recorrente', descricao: 'Renda recorrente identificada (salário)' })
  }

  // Sem apostas (positivo)
  if (apostas.length === 0) {
    positivos.push({ tipo: 'sem_apostas', descricao: 'Sem transações de apostas identificadas' })
  }

  // Sobra positiva (positivo)
  if (renda.saldo_medio > 0) {
    positivos.push({ tipo: 'saldo_positivo', descricao: `Sobra média de R$ ${renda.saldo_medio.toFixed(2)} no período` })
  }

  return { alertas, positivos }
}

// ── T-35: Score V8 ───────────────────────────────────────────
/**
 * Calcula o score de crédito V8 (0-100)
 */
export function calcularScore({
  renda,
  padroes,
  renda_declarada = 0,
  valor_solicitado = 0,
  prazo_meses = 12,
  docs_aprovados = 0,
  contatos_cadastrados = 0,
}) {
  let score = 60 // base

  // Renda vs valor solicitado (comprometimento)
  const parcela_estimada = valor_solicitado > 0
    ? (valor_solicitado * 0.035 * Math.pow(1.035, prazo_meses)) / (Math.pow(1.035, prazo_meses) - 1)
    : 0

  const renda_base = renda.renda_recorrente || renda_declarada || renda.total_creditos
  const comprometimento = renda_base > 0 ? (parcela_estimada / renda_base) : 1

  if (comprometimento < 0.20) score += 15
  else if (comprometimento < 0.30) score += 8
  else if (comprometimento > 0.50) score -= 20
  else if (comprometimento > 0.40) score -= 10

  // Saldo médio
  if (renda.saldo_medio > 0)  score += 10
  if (renda.saldo_medio < -500) score -= 15

  // Padrões comportamentais
  padroes.alertas.forEach(a => {
    if (a.severity === 'alta')  score -= 15
    if (a.severity === 'media') score -= 7
  })
  padroes.positivos.forEach(() => { score += 3 })

  // Documentação
  if (docs_aprovados >= 3) score += 10
  else if (docs_aprovados >= 1) score += 4

  // Contatos cadastrados
  if (contatos_cadastrados >= 3) score += 5

  return Math.max(0, Math.min(100, Math.round(score)))
}

// ── T-36: Rastreio de custo por análise ─────────────────────
export function calcularCustoAnalise(itens = []) {
  const total = itens.reduce((s, i) => s + Number(i.valor || 0), 0)
  return { itens, total }
}

// ── Nível de risco ────────────────────────────────────────────
export function nivelRisco(score) {
  if (score >= 75) return { nivel: 'baixo',   label: 'Risco baixo',   cor: '#10b981' }
  if (score >= 55) return { nivel: 'moderado', label: 'Risco moderado', cor: '#f59e0b' }
  if (score >= 35) return { nivel: 'alto',    label: 'Risco alto',    cor: '#ef4444' }
  return { nivel: 'muito_alto', label: 'Risco muito alto', cor: '#dc2626' }
}
