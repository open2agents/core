import { createPrivateKey, sign } from 'node:crypto'
import type { Carrito, Clasificacion, JwkEc, Politica } from '../src/index.ts'

export const AHORA_MS = Date.UTC(2026, 10, 8, 18, 0, 0)
export const AHORA_S = Math.floor(AHORA_MS / 1000)

export const b64 = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')

export async function firmarCrudo(cabecera: Record<string, unknown>, carga: unknown, privada: JwkEc): Promise<string> {
  const datos = `${b64(cabecera)}.${b64(carga)}`
  const clave = createPrivateKey({ key: privada, format: 'jwk' })
  return `${datos}.${sign('sha256', Buffer.from(datos), { key: clave, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}

export const carrito = (cambios: Partial<Carrito> = {}): Carrito => ({
  id: 'carrito-1',
  tienda: 'tienda.demo',
  moneda: 'EUR',
  items: [{ variante_id: 'v-sudadera-negra-m', titulo: 'Sudadera negra M', cantidad: 1, precio: 5900 }],
  total: 5900,
  ...cambios,
})

export const humano: Clasificacion = { tipo: 'humano', confianza: 'baja', como: 'nada', señales: [] }
export const agenteFirmado: Clasificacion = { tipo: 'agente', confianza: 'alta', como: 'firma', agente: { operador: 'open2agents', producto: 'demo', keyid: 'k' }, señales: ['firma_valida'] }
export const agenteUA: Clasificacion = { tipo: 'agente', confianza: 'baja', como: 'user_agent', agente: { operador: 'OpenAI', producto: 'ChatGPT-User' }, señales: ['ua_agente'] }
export const scraperAlta: Clasificacion = { tipo: 'scraper', confianza: 'alta', como: 'comportamiento', señales: ['ruta_de_ataque'] }
export const scraperMedia: Clasificacion = { tipo: 'scraper', confianza: 'media', como: 'comportamiento', señales: ['ritmo_alto'] }
export const scraperBaja: Clasificacion = { tipo: 'scraper', confianza: 'baja', como: 'user_agent', señales: ['ua_herramienta'] }
export const botConocido: Clasificacion = { tipo: 'bot_conocido', confianza: 'baja', como: 'user_agent', señales: ['ua_bot'] }

export const proteger: Politica = { modo: 'proteger', scrapers: 'bloquear', reglas: [] }
