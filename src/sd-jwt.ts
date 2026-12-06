// SD-JWT (RFC 9901) con lo justo para los mandatos de AP2 v0.2: partir la presentación, comprobar la firma ES256
// y resolver las divulgaciones (`_sd` en objetos y `{"...": digest}` en listas). Síncrono: el hash y la firma van con
// node:crypto, como el resto de core (verificarMandato es síncrona por contrato); sin Buffer.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { esObjeto } from './canonico.ts'
import type { JwkEc } from './tipos.ts'

const ALGS: Record<string, string> = { 'sha-256': 'sha256', 'sha-384': 'sha384', 'sha-512': 'sha512' }
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/
const B64URL = /^[A-Za-z0-9_-]+$/
const MAX_DIVULGACIONES = 200
const MAX_PROFUNDIDAD = 24

export class ErrorSdJwt extends Error {}
const falla = (detalle: string): never => { throw new ErrorSdJwt(detalle) }

export const algoritmoSd = (v: unknown): string => (v === undefined ? 'sha-256' : typeof v === 'string' && ALGS[v] ? v : falla('sd_alg'))

/** Hash en base64url de un texto ASCII con el algoritmo de `_sd_alg` (sha-256 si no viene). */
export const hashSd = (texto: string, alg = 'sha-256'): string => createHash(ALGS[algoritmoSd(alg)]).update(texto, 'ascii').digest('base64url')

const UTF8 = new TextEncoder()
export function aB64url(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export function deB64url(t: string): Uint8Array {
  const s = atob(t.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (t.length % 4)) % 4))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}
const canonica = (parte: string): boolean => B64URL.test(parte) && parte.length % 4 !== 1 && aB64url(deB64url(parte)) === parte
function leerJson(parte: string): unknown {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(deB64url(parte))) } catch { return undefined }
}

export type JwtLeido = { jwt: string; cabecera: Record<string, unknown>; carga: Record<string, unknown> }

/** Un JWT compacto ES256 sin `crit`, `b64` ni `zip`. No comprueba la firma. */
export function leerJwt(jwt: string): JwtLeido {
  if (!JWT.test(jwt)) falla('jwt')
  const [h, p, s] = jwt.split('.')
  if (![h, p, s].every(canonica)) falla('jwt')
  const cabecera = leerJson(h), carga = leerJson(p)
  if (!esObjeto(cabecera) || !esObjeto(carga)) falla('jwt')
  const c = cabecera as Record<string, unknown>
  if (c.alg !== 'ES256' || 'crit' in c || 'b64' in c || 'zip' in c) falla('cabecera') // jwk o x5c se ignoran: la clave sale de la lista de confianza o del cnf
  return { jwt, cabecera: c, carga: carga as Record<string, unknown> }
}

export function firmaEs256Valida(jwt: string, jwk: JwkEc): boolean {
  const i = jwt.lastIndexOf('.')
  const firma = deB64url(jwt.slice(i + 1))
  if (firma.length !== 64) return false
  const clave = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' })
  return verify('sha256', UTF8.encode(jwt.slice(0, i)), { key: clave, dsaEncoding: 'ieee-p1363' }, firma)
}

const b64 = (v: unknown) => aB64url(UTF8.encode(typeof v === 'string' ? v : JSON.stringify(v)))

/** Firma un JWT ES256 (aleatorio: ECDSA de node no es determinista, como pide AP2 para el checkout_jwt). */
export function firmarEs256(cabecera: Record<string, unknown>, carga: unknown, privada: JwkEc): string {
  if (typeof privada?.d !== 'string') throw new TypeError('firmarEs256: falta la parte privada (d) de la clave')
  const datos = `${b64({ ...cabecera, alg: 'ES256' })}.${b64(carga)}`
  const clave = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x: privada.x, y: privada.y, d: privada.d }, format: 'jwk' })
  return `${datos}.${aB64url(sign('sha256', UTF8.encode(datos), { key: clave, dsaEncoding: 'ieee-p1363' }))}`
}

export type SaltoSdJwt = JwtLeido & { divulgaciones: string[]; /** `jwt~d1~…~`, lo que cubre el sd_hash del salto siguiente. */ sdJwt: string }

/**
 * Parte una cadena de AP2 (`raíz~d1~…~~kb~d1~…~`) en sus SD-JWT. Cada salto termina en `~` y no lleva KB-JWT
 * suelto al final: en AP2 el cierre es el salto siguiente (kb+sd-jwt), firmado con la clave `cnf` del anterior.
 */
export function partirCadena(presentacion: string): SaltoSdJwt[] {
  if (!presentacion.endsWith('~')) falla('kb_jwt_suelto')
  const partes = presentacion.split('~~')
  return partes.map((p, i) => {
    const sdJwt = i < partes.length - 1 ? `${p}~` : p
    const trozos = sdJwt.split('~')
    const divulgaciones = trozos.slice(1, -1)
    if (trozos.length < 2 || trozos[trozos.length - 1] !== '' || divulgaciones.length > MAX_DIVULGACIONES || !divulgaciones.every(canonica)) falla('presentacion')
    return { ...leerJwt(trozos[0]), divulgaciones, sdJwt }
  })
}

type Divulgacion = { texto: string; partes: unknown[]; usada: boolean }

/**
 * Resuelve las divulgaciones de un SD-JWT (RFC 9901 §7.1): cada una tiene que estar referenciada exactamente una vez;
 * los digests sin divulgación (señuelos o lo que el agente no enseña) desaparecen. Quita `_sd` y `_sd_alg`.
 */
export function resolverDivulgaciones(carga: Record<string, unknown>, divulgaciones: string[]): Record<string, unknown> {
  const alg = algoritmoSd(carga._sd_alg)
  const porDigest = new Map<string, Divulgacion>()
  for (const texto of divulgaciones) {
    const partes = leerJson(texto)
    if (!Array.isArray(partes) || (partes.length !== 2 && partes.length !== 3) || typeof partes[0] !== 'string') falla('divulgacion')
    const digest = hashSd(texto, alg)
    if (porDigest.has(digest)) falla('divulgacion_repetida')
    porDigest.set(digest, { texto, partes: partes as unknown[], usada: false })
  }
  // RFC 9901 §7.1: un digest no puede salir dos veces en la carga, ni en `_sd` ni en `...`, se divulgue o no.
  const vistos = new Set<string>()
  const tomar = (digest: unknown, largo: 2 | 3): Divulgacion | undefined => {
    if (typeof digest !== 'string') falla('digest')
    if (vistos.has(digest as string)) falla('digest_repetido')
    vistos.add(digest as string)
    const d = porDigest.get(digest as string)
    if (!d) return undefined
    if (d.usada) falla('digest_repetido')
    if (d.partes.length !== largo) falla('divulgacion_tipo')
    d.usada = true
    return d
  }
  const resolver = (v: unknown, prof: number): unknown => {
    if (prof > MAX_PROFUNDIDAD) falla('profundidad')
    if (Array.isArray(v)) {
      const out: unknown[] = []
      for (const el of v) {
        if (esObjeto(el) && '...' in el) {
          if (Object.keys(el).length !== 1) falla('elemento_sd')
          const d = tomar(el['...'], 2)
          if (d) out.push(resolver(d.partes[1], prof + 1))
        } else out.push(resolver(el, prof + 1))
      }
      return out
    }
    if (!esObjeto(v)) return v
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) if (k !== '_sd' && k !== '_sd_alg') out[k] = resolver(x, prof + 1)
    if (v._sd !== undefined) {
      if (!Array.isArray(v._sd)) falla('_sd')
      for (const digest of v._sd as unknown[]) {
        const d = tomar(digest, 3)
        if (!d) continue
        const nombre = d.partes[1]
        if (typeof nombre !== 'string' || nombre === '_sd' || nombre === '...' || nombre === '_sd_alg' || Object.hasOwn(out, nombre)) falla('nombre_divulgado')
        out[nombre as string] = resolver(d.partes[2], prof + 1)
      }
    }
    return out
  }
  const resuelta = resolver(carga, 0) as Record<string, unknown>
  if ([...porDigest.values()].some((d) => !d.usada)) falla('divulgacion_suelta')
  return resuelta
}

// ---- Emitir (para los vectores de prueba, la demo y quien integre) ----

const sal = () => aB64url(crypto.getRandomValues(new Uint8Array(16)))

/** Marca un valor para que vaya en una divulgación: en un objeto, `{ clave: sd(valor) }`; en una lista, `[sd(valor)]`. */
export type Oculto = { readonly __sd: unknown }
export const sd = (valor: unknown): Oculto => ({ __sd: valor })
const esOculto = (v: unknown): v is Oculto => esObjeto(v) && Object.hasOwn(v, '__sd') && Object.keys(v).length === 1

/** Convierte los valores marcados con `sd()` en digests y devuelve la carga y sus divulgaciones (en orden de uso). */
export function ocultar(v: unknown, alg = 'sha-256'): { carga: unknown; divulgaciones: string[] } {
  const divulgaciones: string[] = []
  const nueva = (partes: unknown[]) => { const t = b64(partes); divulgaciones.push(t); return hashSd(t, alg) }
  const ir = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map((el) => (esOculto(el) ? { '...': nueva([sal(), ir(el.__sd)]) } : ir(el)))
    if (!esObjeto(x)) return x
    const out: Record<string, unknown> = {}
    const digests: string[] = []
    for (const [k, val] of Object.entries(x)) {
      if (esOculto(val)) digests.push(nueva([sal(), k, ir(val.__sd)]))
      else out[k] = ir(val)
    }
    if (digests.length) out._sd = digests.sort()
    return out
  }
  return { carga: ir(v), divulgaciones }
}

/** Emite un SD-JWT (`jwt~d1~…~`) con la clave dada. */
export function emitirSdJwt(cabecera: Record<string, unknown>, carga: Record<string, unknown>, privada: JwkEc, alg = 'sha-256'): string {
  const o = ocultar(carga, alg)
  const jwt = firmarEs256(cabecera, { ...(o.carga as Record<string, unknown>), _sd_alg: alg }, privada)
  return [jwt, ...o.divulgaciones, ''].join('~')
}
