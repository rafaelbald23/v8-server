import axios from 'axios'

// ── Cliente Asaas ─────────────────────────────────────────────
// Docs: https://docs.asaas.com
// Sandbox: https://sandbox.asaas.com
// Produção: https://api.asaas.com

const BASE_URL = process.env.ASAAS_ENV === 'production'
  ? 'https://api.asaas.com/v3'
  : 'https://sandbox.asaas.com/api/v3'

function client() {
  if (!process.env.ASAAS_API_KEY)
    throw new Error('ASAAS_API_KEY não configurada')

  return axios.create({
    baseURL: BASE_URL,
    headers: {
      'access_token': process.env.ASAAS_API_KEY,
      'Content-Type': 'application/json',
      'User-Agent':   'V8Exclusive/1.0',
    },
    timeout: 15000,
  })
}

// ── Clientes Asaas ────────────────────────────────────────────
export async function criarClienteAsaas({ name, cpfCnpj, email, phone }) {
  const api = client()
  // Verifica se o cliente já existe
  const busca = await api.get(`/customers?cpfCnpj=${cpfCnpj.replace(/\D/g, '')}`)
  if (busca.data.data?.length > 0) return busca.data.data[0]

  const { data } = await api.post('/customers', {
    name,
    cpfCnpj: cpfCnpj.replace(/\D/g, ''),
    email:   email || undefined,
    phone:   phone || undefined,
  })
  return data
}

// ── Cobranças Pix ─────────────────────────────────────────────
export async function criarCobrancaPix({
  customerId,       // ID do cliente no Asaas
  valor,
  descricao,
  externalReference, // nossa payment_order.id
  dueDate,           // YYYY-MM-DD (opcional, default: hoje)
}) {
  const api = client()
  const { data } = await api.post('/payments', {
    customer:          customerId,
    billingType:       'PIX',
    value:             Number(valor),
    dueDate:           dueDate || new Date().toISOString().slice(0, 10),
    description:       descricao || 'V8 Exclusive',
    externalReference: String(externalReference),
  })
  return data
}

// ── Busca QR Code Pix de uma cobrança ─────────────────────────
export async function buscarPixQRCode(paymentId) {
  const api = client()
  const { data } = await api.get(`/payments/${paymentId}/pixQrCode`)
  return data
}

// ── Status de uma cobrança ────────────────────────────────────
export async function buscarCobranca(paymentId) {
  const api = client()
  const { data } = await api.get(`/payments/${paymentId}`)
  return data
}

// ── Cancelar cobrança ─────────────────────────────────────────
export async function cancelarCobranca(paymentId) {
  const api = client()
  const { data } = await api.delete(`/payments/${paymentId}`)
  return data
}

// ── Mapa de status Asaas → nosso status ──────────────────────
export function mapStatus(asaasStatus) {
  const map = {
    PENDING:    'pendente',
    RECEIVED:   'pago',
    CONFIRMED:  'pago',
    OVERDUE:    'expirado',
    REFUNDED:   'estornado',
    DELETED:    'cancelado',
    CANCELLED:  'cancelado',
  }
  return map[asaasStatus] || 'pendente'
}

// ── Valida assinatura do webhook ──────────────────────────────
// O Asaas envia o header 'asaas-access-token' com o valor da API key
export function validarWebhook(req) {
  const token = req.headers['asaas-access-token']
  return token === process.env.ASAAS_API_KEY
}
