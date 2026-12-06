// Mandatos de AP2 v0.2: una cadena SD-JWT (Delegate SD-JWT) de dos saltos.
//
//   raíz   firmada por el emisor (cabecera `kid`, en la lista de confianza de la tienda). Su `delegate_payload` es el
//          mandato abierto `mandate.checkout.open.1`: restricciones (`checkout.allowed_merchants`, `checkout.line_items`),
//          caducidad y la clave del agente en `cnf`.
//   cierre kb+sd-jwt firmado con esa clave `cnf`: `aud` (la tienda), `nonce`, `iat` reciente y `sd_hash` de la raíz.
//          Su `delegate_payload` es el mandato cerrado `mandate.checkout.1` con el `checkout_hash` del checkout_jwt.
//
// Se presentan juntos: `raíz~d1~…~~cierre~d1~…~`. El Payment Mandate (`mandate.payment.open.1` → `mandate.payment.1`)
// es otra cadena igual y, si el agente la da, pone el límite de importe.
// Referencia: https://github.com/google-agentic-commerce/AP2 (docs/ap2/agent_authorization.md, checkout_mandate.md).
import { generateKeyPairSync } from 'node:crypto'
import { canonico, esObjeto } from './canonico.ts'
import { MAX_UNIDADES, flujoMaximo, hashCarrito, normalizarTienda } from './decidir.ts'
import { AHORA_MINIMO_S, MAX_VIDA_S, VCT_ABIERTO, VCT_CERRADO, jwkPublica, segundos } from './mandato.ts'
import { ErrorSdJwt, algoritmoSd, emitirSdJwt, firmaEs256Valida, firmarEs256, hashSd, leerJwt, partirCadena, resolverDivulgaciones, sd, type SaltoSdJwt } from './sd-jwt.ts'
import type { Carrito, ClaveEmisor, ContextoMandato, EmisorAp2, EmisoresMandato, JwkEc, LineaMandato, Motivo, ResultadoVerificacion } from './tipos.ts'

export { sd }
export const VCT_PAGO_ABIERTO = 'mandate.payment.open.1'
export const VCT_PAGO = 'mandate.payment.1'
export const MAX_TOKEN_AP2 = 32768
/** Edad máxima del cierre (kb+sd-jwt): se firma justo al presentar el mandato a la tienda. */
export const MAX_EDAD_CIERRE_S = 300
const MARGEN_S = 60
const MAX_LISTA = 100
const MAX_TEXTO = 256
const TYP_CIERRE = new Set(['kb+sd-jwt', 'kb-sd-jwt'])
// El `typ` de la raíz. El SDK de referencia de AP2 (code/sdk/python/ap2/sdk/sd_jwt.py, common.header_parameters con
// typ=None) la emite sin `typ`; AP2 v0.2 da el formato como "dc+sd-jwt" (docs/ap2/agent_authorization.md) y SD-JWT VC
// usa "dc+sd-jwt" (antes "vc+sd-jwt"). Se aceptan esos tres; un `typ` de cierre (kb+…) o cualquier otro, no. Los
// ejemplos codificados del spec llevan "example+sd-jwt" (el de ejemplo de RFC 9901): son ilustrativos y no pasan.
const TYP_RAIZ = new Set([undefined, 'dc+sd-jwt', 'vc+sd-jwt'])
// Lo que el mandato cerrado no tiene que repetir del abierto (AP2: «Extract claims from open Mandate Content and
// verify the closed Mandate Content has these values unchanged»).
const PROPIOS_DEL_ABIERTO = new Set(['vct', 'constraints', 'cnf', 'iat', 'exp', 'nbf', 'jti', 'iss', 'sub', 'status'])

class Rechazo extends Error {
  motivo: Motivo
  constructor(motivo: Motivo, detalle: string) { super(detalle); this.motivo = motivo }
}
const rechazo = (motivo: Motivo, detalle: string): never => { throw new Rechazo(motivo, detalle) }
const no = (motivo: Motivo, detalle?: string): ResultadoVerificacion => ({ ok: false, motivo, ...(detalle ? { detalle } : {}) })

const texto = (v: unknown, max = MAX_TEXTO): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
const entero = (v: unknown, min: number): v is number => Number.isSafeInteger(v) && (v as number) >= min
const lista = (v: unknown): v is unknown[] => Array.isArray(v) && v.length <= MAX_LISTA

/** El dominio de un `website` (https://tienda.com/ → tienda.com), como lo compara decidir. */
export function dominioDe(website: unknown): string | null {
  if (!texto(website, 2048)) return null
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(website) ? website : `https://${website}`)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    return normalizarTienda(u.hostname.replace(/\.$/, ''))
  } catch { return null }
}

function comprobarTiempos(o: Record<string, unknown>, t: number, exigirExp = false): void {
  if (o.exp === undefined ? exigirExp : !entero(o.exp, 1)) rechazo('sin_mandato', 'exp')
  if (typeof o.exp === 'number' && o.exp <= t) rechazo('mandato_caducado', 'exp')
  if (typeof o.exp === 'number' && o.exp - t > MAX_VIDA_S) rechazo('sin_mandato', 'vida_larga')
  if (o.nbf !== undefined && (!entero(o.nbf, 0) || (o.nbf as number) > t + MARGEN_S)) rechazo('sin_mandato', 'nbf')
  if (o.iat !== undefined && (!entero(o.iat, 0) || (o.iat as number) > t + MARGEN_S)) rechazo('sin_mandato', 'iat_futuro')
}

function unico(dp: unknown): Record<string, unknown> {
  if (!Array.isArray(dp) || dp.length !== 1 || !esObjeto(dp[0])) rechazo('sin_mandato', 'delegate_payload')
  return (dp as Record<string, unknown>[])[0]
}

type Cadena = { emisor: string; kid: string; raiz: SaltoSdJwt; algCierre: string; abierto: Record<string, unknown>; cerrado: Record<string, unknown>; cierre: Record<string, unknown> }

function verificarCadena(presentacion: string, emisores: Record<string, EmisorAp2>, t: number, vctAbierto: string, vctCerrado: string, aud: string | null): Cadena {
  const saltos = partirCadena(presentacion)
  // Solo dos saltos (raíz del emisor y cierre del agente): no se admiten saltos intermedios (kb+sd-jwt+kb).
  if (saltos.length < 2) rechazo('sin_mandato', 'sin_kb')
  if (saltos.length > 2) rechazo('sin_mandato', 'cadena_larga')
  const [raiz, kb] = saltos

  // 1. La raíz: firmada por un emisor de la lista de confianza, por kid.
  if (TYP_CIERRE.has(String(raiz.cabecera.typ))) rechazo('sin_mandato', 'raiz_es_cierre')
  const kid = raiz.cabecera.kid
  const emisor = texto(kid) && esObjeto(emisores) && Object.hasOwn(emisores, kid) ? emisores[kid] : undefined
  const jwkEmisor = emisor ? jwkPublica(emisor.jwk) : null
  if (!emisor || !jwkEmisor) return rechazo('emisor_no_confiable', 'kid_desconocido')
  if (!firmaEs256Valida(raiz.jwt, jwkEmisor)) rechazo('emisor_no_confiable', 'firma')
  if (!TYP_RAIZ.has(raiz.cabecera.typ as string | undefined)) rechazo('sin_mandato', 'typ_raiz')
  const cargaRaiz = resolverDivulgaciones(raiz.carga, raiz.divulgaciones)
  comprobarTiempos(cargaRaiz, t)
  const abierto = unico(cargaRaiz.delegate_payload)
  if (abierto.vct !== vctAbierto) rechazo('sin_mandato', 'vct_abierto')
  comprobarTiempos(abierto, t, true)
  const cnf = esObjeto(abierto.cnf) ? jwkPublica(abierto.cnf.jwk) : null
  if (!cnf) return rechazo('sin_mandato', 'sin_cnf')

  // 2. El cierre: firmado con la clave cnf, atado a la raíz (sd_hash), a la tienda (aud) y reciente (iat).
  if (!TYP_CIERRE.has(String(kb.cabecera.typ))) rechazo('sin_mandato', 'sin_kb')
  if (!firmaEs256Valida(kb.jwt, cnf)) rechazo('sin_mandato', 'firma_kb')
  const cierre = resolverDivulgaciones(kb.carga, kb.divulgaciones)
  if (cierre.sd_hash !== hashSd(raiz.sdJwt, algoritmoSd(raiz.carga._sd_alg))) rechazo('sin_mandato', 'sd_hash')
  if (!entero(cierre.iat, 0)) rechazo('sin_mandato', 'iat')
  comprobarTiempos(cierre, t)
  if (t - (cierre.iat as number) > MAX_EDAD_CIERRE_S) rechazo('mandato_caducado', 'kb_viejo')
  if (!texto(cierre.nonce)) rechazo('sin_mandato', 'nonce')
  if (aud !== null) {
    const auds = Array.isArray(cierre.aud) ? cierre.aud : [cierre.aud]
    if (!auds.some((a) => texto(a, 2048) && (normalizarTienda(a) === normalizarTienda(aud) || dominioDe(a) === normalizarTienda(aud)))) rechazo('fuera_de_mandato:tienda', 'aud')
  }
  const cerrado = unico(cierre.delegate_payload)
  if (cerrado.vct !== vctCerrado) rechazo('sin_mandato', 'vct_cerrado')
  if ('cnf' in cerrado) rechazo('sin_mandato', 'cnf_en_cierre')
  comprobarTiempos(cerrado, t)
  for (const [k, v] of Object.entries(abierto)) {
    if (!PROPIOS_DEL_ABIERTO.has(k) && (!Object.hasOwn(cerrado, k) || canonico(cerrado[k]) !== canonico(v))) rechazo('sin_mandato', `reclamo_cambiado:${k}`.slice(0, 64))
  }
  return { emisor: emisor.nombre, kid: kid as string, raiz, algCierre: algoritmoSd(kb.carga._sd_alg), abierto, cerrado, cierre }
}

function leerLinea(v: unknown): LineaMandato {
  if (!esObjeto(v) || !texto(v.id) || !entero(v.quantity, 1) || !lista(v.acceptable_items)) return rechazo('sin_mandato', 'line_items')
  const aceptables = v.acceptable_items.map((a) => (esObjeto(a) && texto(a.id) ? { id: a.id, titulo: typeof a.title === 'string' ? a.title.slice(0, MAX_TEXTO) : '' } : rechazo('sin_mandato', 'acceptable_items')))
  return { id: v.id, aceptables, cantidad: v.quantity }
}

/**
 * `checkout.line_items` de AP2: cada línea tiene que cubrirse con su cantidad exacta y cada unidad del carrito tiene
 * que caer en una línea (flujo máximo = unidades exigidas = unidades del carrito).
 */
export function cuadranLineas(lineas: LineaMandato[], carrito: Carrito): 'ok' | 'linea' | 'cantidad' {
  const porVariante = new Map<string, number>()
  for (const it of Array.isArray(carrito?.items) ? carrito.items : []) {
    if (!esObjeto(it) || !texto(it.variante_id) || !entero(it.cantidad, 1) || it.cantidad > MAX_UNIDADES) return 'linea'
    porVariante.set(it.variante_id, (porVariante.get(it.variante_id) ?? 0) + it.cantidad)
  }
  if (!porVariante.size) return 'linea'
  const variantes = [...porVariante.keys()]
  const acepta = variantes.map((v) => lineas.map((l) => l.aceptables.some((a) => a.id === v)))
  if (acepta.some((fila) => !fila.includes(true))) return 'linea'
  const cantidades = variantes.map((v) => porVariante.get(v)!)
  const capacidades = lineas.map((l) => l.cantidad)
  const pedidas = cantidades.reduce((x, y) => x + y, 0)
  if (pedidas !== capacidades.reduce((x, y) => x + y, 0)) return 'cantidad'
  return flujoMaximo(cantidades, capacidades, acepta) === pedidas ? 'ok' : 'cantidad'
}

function comercios(r: Record<string, unknown>, tienda: string): string[] {
  if (!lista(r.allowed)) return rechazo('sin_mandato', 'allowed')
  const dominios = r.allowed.map((m) => (esObjeto(m) ? dominioDe(m.website) : null)).filter((d): d is string => d !== null)
  if (!dominios.length) rechazo('fuera_de_mandato:tienda', 'sin_comercios')
  if (!dominios.includes(normalizarTienda(tienda))) rechazo('fuera_de_mandato:tienda', 'comercio')
  return dominios
}

function restriccionesCheckout(abierto: Record<string, unknown>, tienda: string, carrito: Carrito): { tiendas: string[]; lineas: LineaMandato[] } {
  if (!lista(abierto.constraints)) return rechazo('sin_mandato', 'constraints')
  let tiendas: string[] | undefined
  let lineas: LineaMandato[] | undefined
  for (const r of abierto.constraints) {
    if (!esObjeto(r)) return rechazo('sin_mandato', 'constraints')
    if (r.type === 'checkout.allowed_merchants') tiendas = [...(tiendas ?? []), ...comercios(r, tienda)]
    else if (r.type === 'checkout.line_items') {
      if (!lista(r.items) || !r.items.length) return rechazo('sin_mandato', 'line_items')
      const propias = r.items.map(leerLinea)
      const c = cuadranLineas(propias, carrito)
      if (c !== 'ok') rechazo(`fuera_de_mandato:${c}`, 'line_items')
      lineas = [...(lineas ?? []), ...propias]
    } else rechazo('sin_mandato', 'restriccion_desconocida') // AP2: una restricción desconocida falla
  }
  // Sin comercio ni productos, el mandato no dice qué ni dónde: no autoriza una compra sin preguntar.
  if (!tiendas) rechazo('fuera_de_mandato:tienda', 'sin_allowed_merchants')
  if (!lineas) rechazo('fuera_de_mandato:linea', 'sin_line_items')
  return { tiendas: [...new Set(tiendas)], lineas: lineas! }
}

type Pago = { importe: number; moneda: string; max_total?: { importe: number; moneda: string } }

function comprobarPago(pago: string, emisores: Record<string, EmisorAp2>, t: number, tienda: string, carrito: Carrito, checkoutHash: string): Pago {
  if (pago.length > MAX_TOKEN_AP2) rechazo('sin_mandato', 'tamano_pago')
  // El cierre del Payment Mandate va para el Credential Provider: su aud no es la tienda.
  const c = verificarCadena(pago, emisores, t, VCT_PAGO_ABIERTO, VCT_PAGO, null)
  const { cerrado, abierto } = c
  if (cerrado.transaction_id !== checkoutHash) rechazo('fuera_de_mandato:linea', 'pago_de_otro_checkout')
  // `payment_amount.amount` y `amount_range.max/min` van en unidades menores de ISO 4217 (céntimos), como Carrito.total.
  // AP2 v0.2, code/sdk/schemas/ap2/types/amount.json: "Amount in minor units, according to the ISO-4217 spec.";
  // payment_mandate.json: "integer minor units per ISO 4217, e.g., 27999 = $279.99" (commit e1ea56d).
  const importe = esObjeto(cerrado.payment_amount) ? cerrado.payment_amount : {}
  if (!entero(importe.amount, 0) || typeof importe.currency !== 'string' || !/^[A-Z]{3}$/.test(importe.currency)) return rechazo('sin_mandato', 'payment_amount')
  if (importe.currency !== carrito.moneda || importe.amount !== carrito.total) rechazo('fuera_de_mandato:importe', 'pago_no_cuadra')
  if (cerrado.payee !== undefined && (!esObjeto(cerrado.payee) || dominioDe(cerrado.payee.website) !== normalizarTienda(tienda))) rechazo('fuera_de_mandato:tienda', 'payee')
  let max: number | undefined
  for (const r of abierto.constraints === undefined ? [] : lista(abierto.constraints) ? abierto.constraints : rechazo('sin_mandato', 'constraints')) {
    if (!esObjeto(r)) return rechazo('sin_mandato', 'constraints')
    if (r.type === 'payment.amount_range') {
      if (!entero(r.max, 0) || (r.min !== undefined && !entero(r.min, 0)) || typeof r.currency !== 'string') return rechazo('sin_mandato', 'amount_range')
      if (r.currency !== importe.currency || importe.amount > r.max || importe.amount < ((r.min as number | undefined) ?? 0)) rechazo('fuera_de_mandato:importe', 'amount_range')
      max = Math.min(max ?? Infinity, r.max)
    } else if (r.type === 'payment.allowed_payees') comercios(r, tienda)
    else rechazo('sin_mandato', 'restriccion_desconocida')
  }
  return { importe: importe.amount, moneda: importe.currency, ...(max !== undefined ? { max_total: { importe: max, moneda: importe.currency } } : {}) }
}

function comprobarCheckout(cerrado: Record<string, unknown>, alg: string, ctx: ContextoMandato, t: number): boolean {
  const hash = cerrado.checkout_hash as string
  const jwt = typeof cerrado.checkout_jwt === 'string' ? cerrado.checkout_jwt : ctx.checkoutJwt
  if (jwt !== undefined && (typeof jwt !== 'string' || hashSd(jwt, alg) !== hash)) rechazo('fuera_de_mandato:linea', 'checkout_hash')
  if (ctx.claveCheckout === undefined) return false
  const clave = jwkPublica(ctx.claveCheckout)
  if (!clave) return rechazo('sin_mandato', 'clave_checkout')
  if (jwt === undefined) return rechazo('fuera_de_mandato:linea', 'sin_checkout_jwt')
  const { carga } = leerJwt(jwt)
  if (!firmaEs256Valida(jwt, clave)) rechazo('fuera_de_mandato:linea', 'firma_checkout')
  if (carga.o2a_carrito !== hashCarrito(ctx.carrito)) rechazo('fuera_de_mandato:linea', 'checkout_de_otro_carrito')
  if (!entero(carga.exp, 1) || carga.exp <= t) rechazo('mandato_caducado', 'checkout_caducado')
  return true
}

/**
 * Verifica un mandato de AP2 v0.2 contra la lista de emisores de confianza, la tienda y su carrito. Síncrona y sin
 * red. No apunta el mandato como usado: eso lo hace quien deja pasar la compra (con `mandato.jti`).
 */
export function verificarMandatoAp2(token: string, ahora: number, emisores: Record<string, EmisorAp2>, usados: Set<string>, ctx?: ContextoMandato): ResultadoVerificacion {
  try {
    if (typeof token !== 'string' || token.length > MAX_TOKEN_AP2) return no('sin_mandato', 'tamano')
    if (!esObjeto(ctx) || !texto(ctx.tienda, 2048) || !esObjeto(ctx.carrito)) return no('sin_mandato', 'sin_contexto')
    if (typeof ahora !== 'number' || !Number.isFinite(ahora) || segundos(ahora) < AHORA_MINIMO_S) return no('mandato_caducado', 'ahora')
    const t = segundos(ahora)
    if (ctx.nonce !== undefined && !texto(ctx.nonce)) return no('sin_mandato', 'sin_contexto')
    const c = verificarCadena(token, emisores, t, VCT_ABIERTO, VCT_CERRADO, ctx.tienda)
    // Si la tienda dio un nonce al agente para este cierre, el KB-JWT tiene que traer ese (y no otro reciente).
    if (ctx.nonce !== undefined && c.cierre.nonce !== ctx.nonce) return no('sin_mandato', 'nonce_esperado')
    if (!texto(c.cerrado.checkout_hash)) return no('sin_mandato', 'sin_checkout_hash')
    // Un mandato abierto vale para una compra (AP2 no permite repartirlo entre varios checkouts): se gasta la raíz.
    // `usados` es de cada tienda, así que un mandato abierto con varias tiendas en allowed_merchants se puede gastar
    // una vez en cada una (cada cierre lleva el `aud` de su tienda). Quien quiera una sola compra en total, que
    // emita el mandato con una sola tienda o comparta `usados` entre tiendas.
    const jti = `ap2:${hashSd(c.raiz.jwt)}`
    if (typeof usados?.has !== 'function' || usados.has(jti) !== false) return no('mandato_usado')
    const { tiendas, lineas } = restriccionesCheckout(c.abierto, ctx.tienda, ctx.carrito)
    const checkout_firmado = comprobarCheckout(c.cerrado, c.algCierre, ctx, t)
    const pago = ctx.pago === undefined ? undefined : comprobarPago(ctx.pago, emisores, t, ctx.tienda, ctx.carrito, c.cerrado.checkout_hash)
    return {
      ok: true,
      mandato: {
        tipo: 'abierto', emisor: c.emisor, tiendas, lineas, ...(pago?.max_total ? { max_total: pago.max_total } : {}),
        exp: c.abierto.exp as number, jti, token,
        ap2: {
          kid: c.kid, checkout_hash: c.cerrado.checkout_hash, checkout_firmado, aud: String(c.cierre.aud), nonce: c.cierre.nonce as string, iat: c.cierre.iat as number,
          // Sin Payment Mandate nada limita el importe: solo que las líneas cuadren con el carrito de la tienda.
          ...(pago ? { pago: { importe: pago.importe, moneda: pago.moneda } } : { sin_limite_importe: true as const }),
        },
      },
    }
  } catch (e) {
    if (e instanceof Rechazo) return no(e.motivo, e.message)
    if (e instanceof ErrorSdJwt) return no('sin_mandato', e.message)
    return no('sin_mandato', 'error')
  }
}

// ---- Emisores de confianza ----

/** Lista de emisores de AP2 por defecto: vacía. La tienda decide en quién confía. */
export const EMISORES_AP2_POR_DEFECTO: Readonly<Record<string, EmisorAp2>> = Object.freeze({})

/**
 * Lee O2A_EMISORES_MANDATO. Acepta:
 *   - JSON objeto `{ "<kid>": { "nombre": "…", "jwk": { EC P-256 } } }` (emisores de AP2);
 *   - JSON lista con esas entradas como `{ "kid", "nombre", "jwk" }` y, como texto, idEmisor del formato propio;
 *   - texto separado por comas: idEmisor del formato propio (como hasta ahora).
 * Las entradas que no se entienden se ignoran (un mandato de ese emisor saldrá como emisor_no_confiable).
 */
export function leerEmisoresMandato(valor?: string | null): EmisoresMandato {
  const out: EmisoresMandato = { propios: [], ap2: { ...EMISORES_AP2_POR_DEFECTO } }
  const t = String(valor ?? '').trim()
  if (!t) return out
  if (!t.startsWith('{') && !t.startsWith('[')) { out.propios = t.split(',').map((x) => x.trim()).filter(Boolean); return out }
  let v: unknown
  try { v = JSON.parse(t) } catch { return out }
  const entradas: unknown[] = Array.isArray(v) ? v : esObjeto(v) ? Object.entries(v).map(([kid, e]) => (esObjeto(e) ? { ...e, kid } : null)) : []
  for (const e of entradas) {
    if (typeof e === 'string' && e.trim()) out.propios.push(e.trim())
    else if (esObjeto(e) && texto(e.kid) && e.kid !== '__proto__') {
      const jwk = jwkPublica(e.jwk)
      if (jwk) out.ap2[e.kid] = { nombre: texto(e.nombre) ? e.nombre : e.kid, jwk }
    }
  }
  return out
}

// ---- Emitir (vectores de prueba, demo y quien integre) ----

const publica = (k: JwkEc): JwkEc => ({ kty: 'EC', crv: 'P-256', x: k.x, y: k.y })

export type OpcionesMandatoAp2 = {
  emisor: { kid: string; privada: JwkEc }
  /** Clave del agente (con `d`): su parte pública va en `cnf` y firma el cierre. */
  agente: JwkEc
  /** Contenido del mandato abierto (vct, constraints, iat, exp…). Lo marcado con `sd()` va en divulgaciones. */
  abierto: Record<string, unknown>
  /** Contenido del mandato cerrado (vct, checkout_hash, checkout_jwt…). */
  cerrado: Record<string, unknown>
  cierre: { aud: string; nonce: string; iat: number }
  alg?: 'sha-256' | 'sha-384' | 'sha-512'
}

/** Emite una cadena de AP2 (raíz del emisor + cierre del agente), lista para presentar a una tienda. */
export function emitirMandatoAp2(o: OpcionesMandatoAp2): string {
  const alg = o.alg ?? 'sha-256'
  const raiz = emitirSdJwt({ typ: 'dc+sd-jwt', kid: o.emisor.kid }, { delegate_payload: [sd({ ...o.abierto, cnf: { jwk: publica(o.agente) } })] }, o.emisor.privada, alg)
  const cierre = emitirSdJwt({ typ: 'kb+sd-jwt' }, { delegate_payload: [sd(o.cerrado)], iat: o.cierre.iat, aud: o.cierre.aud, nonce: o.cierre.nonce, sd_hash: hashSd(raiz, alg) }, o.agente, alg)
  return `${raiz}~${cierre}`
}

// ---- El checkout_jwt de la tienda ----

/** Un par de claves P-256 para que la instalación firme sus checkout_jwt. Guarda la privada como un secreto. */
export function crearClaveCheckout(): ClaveEmisor {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const privada = privateKey.export({ format: 'jwk' }) as JwkEc
  return { privada: { kty: 'EC', crv: 'P-256', x: privada.x, y: privada.y, d: privada.d }, publica: publica(privada) }
}

/**
 * El checkout_jwt que la tienda da al agente antes de pagar: el carrito que ella ha calculado, firmado con la clave de
 * la instalación. El agente lo mete en el mandato cerrado (`checkout_jwt` y `checkout_hash`), y la tienda comprueba al
 * pagar que es suyo, que es este carrito y que no ha caducado. Forma de checkout de UCP con `o2a_carrito` (hashCarrito).
 */
export function firmarCheckout(carrito: Carrito, privada: JwkEc, o: { ahora: number; tienda?: string; vida_s?: number; kid?: string }): string {
  const t = segundos(o.ahora)
  const tienda = normalizarTienda(o.tienda ?? carrito.tienda)
  return firmarEs256({ typ: 'JWT', ...(o.kid ? { kid: o.kid } : {}) }, {
    id: carrito.id,
    merchant: { id: tienda, name: tienda, website: `https://${tienda}` },
    line_items: carrito.items.map((it, i) => ({ id: `linea-${i + 1}`, item: { id: it.variante_id, title: it.titulo, price: it.precio }, quantity: it.cantidad })),
    currency: carrito.moneda,
    totals: [{ type: 'subtotal', amount: carrito.total }, { type: 'total', amount: carrito.total }],
    status: 'ready_for_complete',
    links: [],
    o2a_carrito: hashCarrito(carrito),
    iat: t,
    exp: t + (o.vida_s ?? 900),
  }, privada)
}

/** El checkout_hash de AP2: hash (el `_sd_alg` del mandato, sha-256 por defecto) del checkout_jwt, en base64url. */
export const hashCheckout = (checkoutJwt: string, alg = 'sha-256'): string => hashSd(checkoutJwt, alg)
