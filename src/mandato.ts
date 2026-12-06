import { createPublicKey, randomUUID, verify } from 'node:crypto'
import { SignJWT, importJWK } from 'jose'
import { esObjeto, sha256B64url } from './canonico.ts'
import { verificarMandatoAp2 } from './mandato-ap2.ts'
import type { ClaveEmisor, ContextoMandato, EmisoresMandato, JwkEc, LineaMandato, MandatoVerificado, Motivo, ResultadoVerificacion } from './tipos.ts'

export const VCT_ABIERTO = 'mandate.checkout.open.1'
export const VCT_CERRADO = 'mandate.checkout.1'
export const MAX_TOKEN = 16384
const MAX_LISTA = 100
const MAX_TEXTO = 256
const MS_A_PARTIR_DE = 1e11
export const AHORA_MINIMO_S = 1_600_000_000
export const MAX_VIDA_S = 30 * 86400

const TOKEN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/
const COORDENADA = /^[A-Za-z0-9_-]{43}$/

type Datos = Omit<MandatoVerificado, 'token' | 'jti'>

export function jwkPublica(v: unknown): JwkEc | null {
  if (!esObjeto(v) || v.kty !== 'EC' || v.crv !== 'P-256') return null
  if (typeof v.x !== 'string' || typeof v.y !== 'string' || !COORDENADA.test(v.x) || !COORDENADA.test(v.y)) return null
  if (v.use !== undefined && v.use !== 'sig') return null
  if (v.alg !== undefined && v.alg !== 'ES256') return null
  if (v.key_ops !== undefined && !(Array.isArray(v.key_ops) && v.key_ops.includes('verify'))) return null
  return { kty: 'EC', crv: 'P-256', x: v.x, y: v.y }
}

export function idEmisor(iss: string, jwk: JwkEc): string {
  const pub = jwkPublica(jwk)
  if (!pub) throw new TypeError('idEmisor: la clave tiene que ser EC P-256')
  return `${iss}#${sha256B64url(JSON.stringify({ crv: pub.crv, kty: pub.kty, x: pub.x, y: pub.y }))}`
}

export const segundos = (t: number): number => (t > MS_A_PARTIR_DE ? Math.floor(t / 1000) : t)

const no = (motivo: Motivo): ResultadoVerificacion => ({ ok: false, motivo })

const canonica = (parte: string): boolean => Buffer.from(parte, 'base64url').toString('base64url') === parte

function leerJson(parte: string): unknown {
  try { return JSON.parse(Buffer.from(parte, 'base64url').toString('utf8')) } catch { return undefined }
}

function firmaValida(datos: string, firma: string, jwk: JwkEc): boolean {
  const bytes = Buffer.from(firma, 'base64url')
  if (bytes.length !== 64) return false
  const clave = createPublicKey({ key: jwk, format: 'jwk' })
  return verify('sha256', Buffer.from(datos, 'ascii'), { key: clave, dsaEncoding: 'ieee-p1363' }, bytes)
}

const texto = (v: unknown, max = MAX_TEXTO): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
const entero = (v: unknown, min: number): v is number => Number.isSafeInteger(v) && (v as number) >= min
const lista = (v: unknown): v is unknown[] => Array.isArray(v) && v.length <= MAX_LISTA

function leerLinea(v: unknown): LineaMandato | null {
  if (!esObjeto(v) || !texto(v.id) || !entero(v.quantity, 1) || !lista(v.acceptable_items)) return null
  const aceptables = v.acceptable_items.map((a) => (esObjeto(a) && texto(a.id) ? { id: a.id, titulo: typeof a.title === 'string' ? a.title.slice(0, MAX_TEXTO) : '' } : null))
  if (aceptables.some((a) => a === null)) return null
  return { id: v.id, aceptables: aceptables as LineaMandato['aceptables'], cantidad: v.quantity }
}

function leerRestricciones(carga: Record<string, unknown>, tipo: Datos['tipo']): Partial<Datos> | null {
  const out: Partial<Datos> = {}
  const checkout = carga.checkout ?? {}
  if (!esObjeto(checkout)) return null
  if (checkout.allowed_merchants !== undefined) {
    if (!lista(checkout.allowed_merchants) || !checkout.allowed_merchants.every((t) => texto(t))) return null
    out.tiendas = checkout.allowed_merchants as string[]
  }
  if (checkout.line_items !== undefined) {
    if (!lista(checkout.line_items)) return null
    const lineas = checkout.line_items.map(leerLinea)
    if (lineas.some((l) => l === null)) return null
    out.lineas = lineas as LineaMandato[]
  }
  if (carga.payment !== undefined) {
    const rango = esObjeto(carga.payment) ? carga.payment.amount_range : undefined
    if (!esObjeto(rango) || !entero(rango.max, 0) || typeof rango.currency !== 'string' || !/^[A-Z]{3}$/.test(rango.currency)) return null
    out.max_total = { importe: rango.max, moneda: rango.currency }
  }
  const hash = carga.checkout_hash
  if (tipo === 'cerrado' ? !texto(hash) : hash !== undefined) return null
  if (tipo === 'cerrado') out.checkout_hash = hash as string
  return out
}

function comprobarTiempo(carga: Record<string, unknown>, ahora: number): Motivo | null {
  if (!entero(carga.exp, 1) || carga.exp >= MS_A_PARTIR_DE) return 'sin_mandato'
  if (carga.nbf !== undefined && !entero(carga.nbf, 0)) return 'sin_mandato'
  if (typeof ahora !== 'number' || !Number.isFinite(ahora) || segundos(ahora) < AHORA_MINIMO_S) return 'mandato_caducado'
  const t = segundos(ahora)
  if (carga.exp <= t) return 'mandato_caducado'
  if (carga.exp - t > MAX_VIDA_S) return 'sin_mandato'
  if (typeof carga.nbf === 'number' && carga.nbf > t) return 'sin_mandato'
  return null
}

function verificar(token: string, ahora: number, confianza: string[], usados: Set<string>): ResultadoVerificacion {
  if (typeof token !== 'string' || token.length > MAX_TOKEN || !TOKEN.test(token)) return no('sin_mandato')
  const [h, p, s] = token.split('.')
  if (![h, p, s].every(canonica)) return no('sin_mandato')
  const cabecera = leerJson(h)
  const carga = leerJson(p)
  if (!esObjeto(cabecera) || !esObjeto(carga)) return no('sin_mandato')
  if (cabecera.alg !== 'ES256' || 'crit' in cabecera || 'b64' in cabecera || 'zip' in cabecera) return no('sin_mandato')
  const jwk = jwkPublica(cabecera.jwk)
  if (!jwk || !texto(carga.iss) || !Array.isArray(confianza) || !confianza.includes(idEmisor(carga.iss, jwk))) return no('emisor_no_confiable')
  if (!firmaValida(`${h}.${p}`, s, jwk)) return no('emisor_no_confiable')

  const tipo = carga.vct === VCT_ABIERTO ? 'abierto' : carga.vct === VCT_CERRADO ? 'cerrado' : null
  if (!tipo) return no('sin_mandato')
  const tiempo = comprobarTiempo(carga, ahora)
  if (tiempo) return no(tiempo)
  if (!texto(carga.jti)) return no('sin_mandato')
  if (typeof usados?.has !== 'function' || usados.has(carga.jti) !== false) return no('mandato_usado')
  const restricciones = leerRestricciones(carga, tipo)
  if (!restricciones) return no('sin_mandato')
  return { ok: true, mandato: { tipo, emisor: carga.iss, ...restricciones, exp: carga.exp as number, jti: carga.jti, token } }
}

/**
 * Dos formatos, distinguidos por la forma del token:
 *  - SD-JWT de AP2 v0.2 (lleva `~`): emisor por `kid` en `emisoresConfianza.ap2`; necesita `contexto` (tienda y carrito).
 *  - JWS con `jwk` en la cabecera: emisor por idEmisor en la lista (o en `.propios`).
 */
export function verificarMandato(token: string, ahora: number, emisoresConfianza: string[] | EmisoresMandato, usados: Set<string>, contexto?: ContextoMandato): ResultadoVerificacion {
  try {
    const conjunto = !Array.isArray(emisoresConfianza) && esObjeto(emisoresConfianza) ? emisoresConfianza : null
    if (typeof token === 'string' && token.includes('~')) return verificarMandatoAp2(token, ahora, conjunto && esObjeto(conjunto.ap2) ? conjunto.ap2 : {}, usados, contexto)
    return verificar(token, ahora, conjunto ? (Array.isArray(conjunto.propios) ? conjunto.propios : []) : (emisoresConfianza as string[]), usados)
  } catch {
    return no('sin_mandato')
  }
}

function cargaDe(datos: Datos): Record<string, unknown> {
  if (datos.tipo !== 'abierto' && datos.tipo !== 'cerrado') throw new TypeError('emitirMandato: tipo tiene que ser abierto o cerrado')
  if (!entero(datos.exp, 1) || datos.exp >= MS_A_PARTIR_DE) throw new TypeError('emitirMandato: exp va en segundos (no en milisegundos)')
  const checkout: Record<string, unknown> = {}
  if (datos.tiendas) checkout.allowed_merchants = datos.tiendas
  if (datos.lineas) checkout.line_items = datos.lineas.map((l) => ({ id: l.id, acceptable_items: l.aceptables.map((a) => ({ id: a.id, title: a.titulo })), quantity: l.cantidad }))
  return {
    iss: datos.emisor,
    vct: datos.tipo === 'cerrado' ? VCT_CERRADO : VCT_ABIERTO,
    jti: randomUUID(),
    exp: datos.exp,
    ...(Object.keys(checkout).length ? { checkout } : {}),
    ...(datos.max_total ? { payment: { amount_range: { max: datos.max_total.importe, currency: datos.max_total.moneda } } } : {}),
    ...(datos.checkout_hash !== undefined ? { checkout_hash: datos.checkout_hash } : {}),
  }
}

export async function emitirMandato(datos: Datos, claveEmisor: ClaveEmisor): Promise<string> {
  const publica = jwkPublica(claveEmisor.publica ?? claveEmisor.privada)
  if (!publica) throw new TypeError('emitirMandato: la clave tiene que ser EC P-256')
  if (claveEmisor.privada.x !== publica.x || claveEmisor.privada.y !== publica.y) throw new TypeError('emitirMandato: la clave pública no es la de la privada')
  const carga = cargaDe(datos)
  if (!texto(carga.iss) || !leerRestricciones(carga, datos.tipo)) throw new TypeError('emitirMandato: el mandato no lo aceptaría verificarMandato (mira tiendas, lineas, max_total y checkout_hash)')
  const clave = await importJWK(claveEmisor.privada, 'ES256')
  const token = await new SignJWT(carga).setProtectedHeader({ alg: 'ES256', typ: 'JWT', jwk: publica }).sign(clave)
  if (token.length > MAX_TOKEN) throw new TypeError(`emitirMandato: el token ocupa ${token.length} bytes y el máximo es ${MAX_TOKEN}`)
  return token
}
