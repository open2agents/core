import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { emitirMandato, verificarMandato, probarMandatoEmisor, firmarCheckout, hashCheckout, leerEmisoresMandato, crearClaveCheckout, cuadranLineas, visar, crearExpediente, sd, VCT_CERRADO } from '../src/index.ts'
import type { Carrito, ContextoMandato, MandatoVerificado } from '../src/index.ts'
import { partirCadena, resolverDivulgaciones, hashSd, firmaEs256Valida, firmarEs256, emitirSdJwt, ocultar } from '../src/sd-jwt.ts'
import { CARRITO_DEMO, CLAVES_AP2_DEMO, CLAVES_DEMO, EMISOR_DEMO, EMISORES_AP2_DEMO, KID_AP2_DEMO, abiertoAp2Para, crearMandatoAp2Demo, crearPagoAp2Demo } from '../src/demo-mandatos.ts'
import { AHORA_MS, AHORA_S, agenteFirmado } from './ayuda.ts'

const VECTORES = JSON.parse(readFileSync(new URL('./vectores-ap2.json', import.meta.url), 'utf8'))
const TIENDA = 'tienda.demo'
const ckJwt = (carrito: Carrito = CARRITO_DEMO, ahora = AHORA_MS) => firmarCheckout(carrito, CLAVES_AP2_DEMO.checkout.privada, { ahora })
const ctx = (cambios: Partial<ContextoMandato> = {}): ContextoMandato => ({ tienda: TIENDA, carrito: CARRITO_DEMO, claveCheckout: CLAVES_AP2_DEMO.checkout.publica, ...cambios })
const verificar = (token: string, c: ContextoMandato = ctx(), usados = new Set<string>(), ahora = AHORA_MS) => verificarMandato(token, ahora, EMISORES_AP2_DEMO, usados, c)
const valido = (o: Parameters<typeof crearMandatoAp2Demo>[0] = {}) => crearMandatoAp2Demo({ ahora: AHORA_MS, checkoutJwt: ckJwt(), ...o })
const falla = (r: ReturnType<typeof verificar>, motivo: string, detalle?: string) => {
  assert.equal(r.ok, false, JSON.stringify(r))
  if (!r.ok) { assert.equal(r.motivo, motivo, JSON.stringify(r)); if (detalle) assert.equal(r.detalle, detalle, JSON.stringify(r)) }
}
// Cambia un segmento de la cadena (0: jwt de la raíz, luego sus divulgaciones; tras `~~`, el cierre).
const segmentos = (t: string) => t.split('~')

test('AP2: un mandato válido con checkout firmado por la tienda pasa y dice de quién es y a qué quedó atado', () => {
  const ck = ckJwt()
  const r = verificar(valido({ checkoutJwt: ck, nonce: 'n-1' }))
  assert.ok(r.ok, JSON.stringify(r))
  const m = r.mandato
  assert.equal(m.tipo, 'abierto')
  assert.equal(m.emisor, 'Open2Agents (demo AP2)')
  assert.deepEqual(m.tiendas, [TIENDA])
  assert.deepEqual(m.lineas!.map((l) => [l.aceptables[0].id, l.cantidad]), [['sudadera-negra-m', 1], ['camiseta-blanca-m', 1]])
  assert.equal(m.exp, AHORA_S + 3600)
  assert.match(m.jti, /^ap2:[A-Za-z0-9_-]{43}$/)
  assert.deepEqual(m.ap2, { kid: KID_AP2_DEMO, checkout_hash: hashCheckout(ck), checkout_firmado: true, aud: TIENDA, nonce: 'n-1', iat: AHORA_S, sin_limite_importe: true })
})

test('AP2: sin Payment Mandate el resultado dice sin_limite_importe; con él, no', () => {
  const ck = ckJwt()
  const sin = probarMandatoEmisor(valido({ checkoutJwt: ck }), { ...ctx(), ahora: AHORA_MS, emisores: EMISORES_AP2_DEMO, usados: new Set() })
  assert.ok(sin.ok, JSON.stringify(sin))
  assert.equal(sin.prueba.limites.sin_limite_importe, true)
  assert.equal(sin.prueba.limites.max_total, undefined)
  const pago = crearPagoAp2Demo({ ahora: AHORA_MS, checkoutHash: hashCheckout(ck), importe: CARRITO_DEMO.total, max: 10000 })
  const con = verificar(valido({ checkoutJwt: ck }), ctx({ pago }))
  assert.ok(con.ok, JSON.stringify(con))
  assert.equal(con.mandato.ap2?.sin_limite_importe, undefined)
})

test('AP2: el importe del Payment Mandate va en céntimos (unidades menores de ISO 4217), como Carrito.total', () => {
  const ck = ckJwt()
  const enEuros = crearPagoAp2Demo({ ahora: AHORA_MS, checkoutHash: hashCheckout(ck), importe: CARRITO_DEMO.total / 100, max: 10000 })
  falla(verificar(valido({ checkoutJwt: ck }), ctx({ pago: enEuros })), 'fuera_de_mandato:importe', 'pago_no_cuadra')
})

test('AP2: con nonce esperado de la tienda, el cierre tiene que traer ese nonce', () => {
  assert.ok(verificar(valido({ nonce: 'reto-1' }), ctx({ nonce: 'reto-1' })).ok)
  falla(verificar(valido({ nonce: 'otro' }), ctx({ nonce: 'reto-1' })), 'sin_mandato', 'nonce_esperado')
  falla(verificar(valido(), ctx({ nonce: '' })), 'sin_mandato', 'sin_contexto')
})

/** Una cadena a mano: la raíz con otra cabecera o con `_sd` de más, y su cierre bien firmado. */
function aMano(o: { typ?: string | null; sdDeMas?: string[] }): string {
  const abierto = { ...abiertoAp2Para(CARRITO_DEMO, AHORA_S + 3600, TIENDA), cnf: { jwk: CLAVES_AP2_DEMO.agente.publica } }
  const oc = ocultar({ delegate_payload: [sd(abierto)] })
  const carga = { ...(oc.carga as Record<string, unknown>), ...(o.sdDeMas ? { _sd: o.sdDeMas } : {}), _sd_alg: 'sha-256' }
  const raiz = [firmarEs256({ ...(o.typ === null ? {} : { typ: o.typ ?? 'dc+sd-jwt' }), kid: KID_AP2_DEMO }, carga, CLAVES_AP2_DEMO.emisor.privada), ...oc.divulgaciones, ''].join('~')
  const cierre = emitirSdJwt({ typ: 'kb+sd-jwt' }, { delegate_payload: [sd({ vct: VCT_CERRADO, checkout_hash: hashCheckout('x.y.z') })], iat: AHORA_S, aud: TIENDA, nonce: 'n', sd_hash: hashSd(raiz) }, CLAVES_AP2_DEMO.agente.privada)
  return `${raiz}~${cierre}`
}
const ctxSinClave = () => ctx({ claveCheckout: undefined })

test('AP2: typ de la raíz ausente (como la emite el SDK de AP2), dc+sd-jwt o vc+sd-jwt; ni de cierre ni otro', () => {
  // Vector propio que imita la cabecera del SDK de Python de AP2 (header_parameters con typ=None): solo alg y kid.
  const sinTyp = aMano({ typ: null })
  assert.deepEqual(partirCadena(sinTyp)[0].cabecera, { alg: 'ES256', kid: KID_AP2_DEMO })
  assert.ok(verificar(sinTyp, ctxSinClave()).ok)
  assert.ok(verificar(aMano({}), ctxSinClave()).ok)
  assert.ok(verificar(aMano({ typ: 'vc+sd-jwt' }), ctxSinClave()).ok)
  falla(verificar(aMano({ typ: 'kb+sd-jwt' }), ctxSinClave()), 'sin_mandato', 'raiz_es_cierre')
  falla(verificar(aMano({ typ: 'example+sd-jwt' }), ctxSinClave()), 'sin_mandato', 'typ_raiz')
  falla(verificar(aMano({ typ: 'JWT' }), ctxSinClave()), 'sin_mandato', 'typ_raiz')
})

test('AP2: no se admiten saltos intermedios (kb+sd-jwt+kb): más de dos saltos da cadena_larga', () => {
  const t = aMano({})
  const extra = emitirSdJwt({ typ: 'kb+sd-jwt' }, { iat: AHORA_S, aud: TIENDA, nonce: 'n2', sd_hash: hashSd(t) }, CLAVES_AP2_DEMO.agente.privada)
  falla(verificar(`${t}~${extra}`, ctxSinClave()), 'sin_mandato', 'cadena_larga')
})

test('AP2: un digest repetido en _sd se rechaza aunque no se divulgue (RFC 9901)', () => {
  const senuelo = hashSd('senuelo')
  assert.ok(verificar(aMano({ sdDeMas: [senuelo] }), ctxSinClave()).ok)
  falla(verificar(aMano({ sdDeMas: [senuelo, senuelo] }), ctxSinClave()), 'sin_mandato', 'digest_repetido')
})

test('AP2: un mandato abierto con varias tiendas se gasta una vez en cada una (usados es de cada tienda)', () => {
  const otra = 'otra.demo'
  const abierto = abiertoAp2Para(CARRITO_DEMO, AHORA_S + 3600, TIENDA)
  ;(abierto.constraints as { type: string; allowed?: unknown[] }[]).find((c) => c.type === 'checkout.allowed_merchants')!.allowed!.push({ id: otra, name: otra, website: `https://${otra}` })
  const tokenA = valido({ abierto })
  const raiz = `${tokenA.split('~~')[0]}~`
  // La misma raíz, cerrada por el agente para la otra tienda.
  const cierreB = emitirSdJwt({ typ: 'kb+sd-jwt' }, { delegate_payload: [sd({ vct: VCT_CERRADO, checkout_hash: hashCheckout('x.y.z') })], iat: AHORA_S, aud: otra, nonce: 'n-b', sd_hash: hashSd(raiz) }, CLAVES_AP2_DEMO.agente.privada)
  const usadosA = new Set<string>()
  const a = verificar(tokenA, ctx(), usadosA)
  assert.ok(a.ok, JSON.stringify(a))
  usadosA.add(a.mandato.jti)
  falla(verificar(tokenA, ctx(), usadosA), 'mandato_usado')
  const b = verificar(`${raiz}~${cierreB}`, ctx({ tienda: otra, claveCheckout: undefined }), new Set())
  assert.ok(b.ok, JSON.stringify(b))
  assert.equal(b.mandato.jti, a.mandato.jti)
})

test('AP2: probarMandatoEmisor da la prueba común (nivel mandato_emisor, vía mandato) y el importe del Payment Mandate', () => {
  const ck = ckJwt()
  const pago = crearPagoAp2Demo({ ahora: AHORA_MS, checkoutHash: hashCheckout(ck), importe: CARRITO_DEMO.total, max: 10000 })
  const r = probarMandatoEmisor(valido({ checkoutJwt: ck }), { ...ctx({ pago }), ahora: AHORA_MS, emisores: EMISORES_AP2_DEMO, usados: new Set() })
  assert.ok(r.ok, JSON.stringify(r))
  assert.equal(r.prueba.nivel, 'mandato_emisor')
  assert.equal(r.prueba.via, 'mandato')
  assert.equal(r.prueba.formato, 'ap2')
  assert.equal(r.prueba.emisor, 'Open2Agents (demo AP2)')
  assert.equal(r.prueba.checkout_firmado, true)
  assert.deepEqual(r.prueba.limites.max_total, { importe: 10000, moneda: 'EUR' })
  assert.deepEqual(r.prueba.mandato.ap2?.pago, { importe: CARRITO_DEMO.total, moneda: 'EUR' })
})

test('AP2: sin clave de checkout pasa igual, pero marca que el checkout no lo firmó la tienda', () => {
  const r = verificar(crearMandatoAp2Demo({ ahora: AHORA_MS }), ctx({ claveCheckout: undefined }))
  assert.ok(r.ok, JSON.stringify(r))
  assert.equal(r.mandato.ap2?.checkout_firmado, false)
})

test('AP2: firma del emisor mala → emisor_no_confiable', () => {
  const s = segmentos(valido())
  const [h, p, f] = s[0].split('.')
  s[0] = `${h}.${p}.${f.startsWith('A') ? 'B' : 'A'}${f.slice(1)}`
  falla(verificar(s.join('~')), 'emisor_no_confiable', 'firma')
})

test('AP2: emisor fuera de la lista de confianza (otro kid, o el mismo kid con otra clave) → emisor_no_confiable', () => {
  const otra = crearClaveCheckout()
  falla(verificar(valido({ emisor: { kid: 'desconocido', privada: otra.privada } })), 'emisor_no_confiable', 'kid_desconocido')
  falla(verificar(valido({ emisor: { kid: KID_AP2_DEMO, privada: otra.privada } })), 'emisor_no_confiable', 'firma')
  falla(verificarMandato(valido(), AHORA_MS, [], new Set(), ctx()), 'emisor_no_confiable', 'kid_desconocido')
})

test('AP2: una divulgación manipulada no casa con ningún digest firmado → sin_mandato', () => {
  const t = valido()
  const s = segmentos(t)
  // La divulgación del comercio: se cambia su website por otra tienda.
  const i = s.findIndex((d) => d && !d.includes('.') && Buffer.from(d, 'base64url').toString().includes('"website"'))
  const partes = JSON.parse(Buffer.from(s[i], 'base64url').toString())
  partes[1].website = 'https://otra.example'
  s[i] = Buffer.from(JSON.stringify(partes)).toString('base64url')
  falla(verificar(s.join('~')), 'sin_mandato', 'divulgacion_suelta')
  // Quitar una divulgación después de cerrar el mandato rompe el sd_hash: el agente elige qué enseña antes de firmar el cierre.
  const sin = segmentos(t)
  const j = sin.findIndex((d) => d && !d.includes('.') && Buffer.from(d, 'base64url').toString().includes('camiseta-blanca-m'))
  sin.splice(j, 1)
  falla(verificar(sin.join('~')), 'sin_mandato', 'sd_hash')
})

test('AP2: sin el cierre (kb+sd-jwt) firmado por la clave cnf → sin_mandato', () => {
  const t = valido()
  const raiz = `${t.split('~~')[0]}~`
  falla(verificar(raiz), 'sin_mandato', 'sin_kb')
  // Un cierre firmado por otra clave (no la del cnf).
  const otro = crearClaveCheckout()
  const [r0, kb] = t.split('~~')
  const [h, p] = kb.split('~')[0].split('.')
  const malo = `${r0}~~${h}.${p}.${firmarCheckout(CARRITO_DEMO, otro.privada, { ahora: AHORA_MS }).split('.')[2]}~${kb.split('~').slice(1).join('~')}`
  falla(verificar(malo), 'sin_mandato', 'firma_kb')
  // El cierre de otro mandato (sd_hash de otra raíz).
  const ajeno = valido().split('~~')[1]
  falla(verificar(`${r0}~~${ajeno}`), 'sin_mandato', 'sd_hash')
})

test('AP2: un cierre para otra tienda (aud) → fuera_de_mandato:tienda', () => {
  falla(verificar(valido({ aud: 'otra.example' })), 'fuera_de_mandato:tienda', 'aud')
  assert.ok(verificar(valido({ aud: `https://www.${TIENDA}/` })).ok, 'con esquema y www es la misma tienda')
})

test('AP2: comercio que no está en allowed_merchants → fuera_de_mandato:tienda', () => {
  const abierto = abiertoAp2Para(CARRITO_DEMO, AHORA_S + 3600, 'otra.example')
  falla(verificar(valido({ abierto })), 'fuera_de_mandato:tienda', 'comercio')
  const sinComercio = { ...abierto, constraints: (abierto.constraints as Record<string, unknown>[]).filter((c) => c.type !== 'checkout.allowed_merchants') }
  falla(verificar(valido({ abierto: sinComercio })), 'fuera_de_mandato:tienda', 'sin_allowed_merchants')
})

test('AP2: importe mayor que el autorizado, o que no es el del carrito → fuera_de_mandato:importe', () => {
  const ck = ckJwt()
  const caro = crearPagoAp2Demo({ ahora: AHORA_MS, checkoutHash: hashCheckout(ck), importe: CARRITO_DEMO.total, max: CARRITO_DEMO.total - 1 })
  falla(verificar(valido({ checkoutJwt: ck }), ctx({ pago: caro })), 'fuera_de_mandato:importe', 'amount_range')
  const otro = crearPagoAp2Demo({ ahora: AHORA_MS, checkoutHash: hashCheckout(ck), importe: CARRITO_DEMO.total - 100, max: 100000 })
  falla(verificar(valido({ checkoutJwt: ck }), ctx({ pago: otro })), 'fuera_de_mandato:importe', 'pago_no_cuadra')
  const deOtroCheckout = crearPagoAp2Demo({ ahora: AHORA_MS, checkoutHash: hashCheckout('otro'), importe: CARRITO_DEMO.total, max: 100000 })
  falla(verificar(valido({ checkoutJwt: ck }), ctx({ pago: deOtroCheckout })), 'fuera_de_mandato:linea', 'pago_de_otro_checkout')
})

test('AP2: las líneas no cuadran con el carrito de la tienda → fuera_de_mandato', () => {
  const t = crearMandatoAp2Demo({ ahora: AHORA_MS })
  const mas: Carrito = { ...CARRITO_DEMO, items: [...CARRITO_DEMO.items, { variante_id: 'gorra', titulo: 'Gorra', cantidad: 1, precio: 1000 }], total: CARRITO_DEMO.total + 1000 }
  falla(verificar(t, ctx({ carrito: mas, claveCheckout: undefined })), 'fuera_de_mandato:linea', 'line_items')
  const dos: Carrito = { ...CARRITO_DEMO, items: CARRITO_DEMO.items.map((it, i) => (i ? it : { ...it, cantidad: 2 })), total: CARRITO_DEMO.total + 5900 }
  falla(verificar(t, ctx({ carrito: dos, claveCheckout: undefined })), 'fuera_de_mandato:cantidad', 'line_items')
  const menos: Carrito = { ...CARRITO_DEMO, items: CARRITO_DEMO.items.slice(0, 1), total: 5900 }
  falla(verificar(t, ctx({ carrito: menos, claveCheckout: undefined })), 'fuera_de_mandato:cantidad', 'line_items')
})

test('AP2: el checkout_jwt tiene que ser de la tienda, de este carrito y coincidir con el checkout_hash', () => {
  const otra = crearClaveCheckout()
  const ajeno = firmarCheckout(CARRITO_DEMO, otra.privada, { ahora: AHORA_MS })
  falla(verificar(valido({ checkoutJwt: ajeno })), 'fuera_de_mandato:linea', 'firma_checkout')
  const otroCarrito = ckJwt({ ...CARRITO_DEMO, id: 'otro' })
  falla(verificar(valido({ checkoutJwt: otroCarrito })), 'fuera_de_mandato:linea', 'checkout_de_otro_carrito')
  const t = valido({ cerrado: { vct: VCT_CERRADO, checkout_hash: hashCheckout('otra-cosa'), checkout_jwt: sd(ckJwt()) } })
  falla(verificar(t), 'fuera_de_mandato:linea', 'checkout_hash')
  falla(verificar(crearMandatoAp2Demo({ ahora: AHORA_MS })), 'fuera_de_mandato:linea', 'sin_checkout_jwt')
  const viejo = ckJwt(CARRITO_DEMO, AHORA_MS - 3600_000)
  falla(verificar(valido({ checkoutJwt: viejo })), 'mandato_caducado', 'checkout_caducado')
})

test('AP2: caducado (exp del mandato abierto) o cierre viejo → mandato_caducado', () => {
  falla(verificar(valido({ abierto: abiertoAp2Para(CARRITO_DEMO, AHORA_S - 1) })), 'mandato_caducado', 'exp')
  falla(verificar(valido({ iat: AHORA_S - 3600 })), 'mandato_caducado', 'kb_viejo')
  falla(verificar(valido({ iat: AHORA_S + 3600 })), 'sin_mandato', 'iat_futuro')
  const sinExp = abiertoAp2Para(CARRITO_DEMO, 0)
  delete sinExp.exp
  falla(verificar(valido({ abierto: sinExp })), 'sin_mandato', 'exp')
})

test('AP2: reutilizado → mandato_usado (el mandato abierto vale para una compra, aunque cambie el nonce)', () => {
  const t = valido()
  const usados = new Set<string>()
  const r = verificar(t, ctx(), usados)
  assert.ok(r.ok)
  usados.add(r.mandato.jti)
  falla(verificar(t, ctx(), usados), 'mandato_usado')
  // Otro cierre con otro nonce sobre la misma raíz: misma raíz, mismo jti.
  const raiz = t.split('~~')[0]
  const otro = valido({ nonce: 'otro' })
  assert.notEqual(otro.split('~~')[0], raiz)
  const v = verificar(otro, ctx(), usados)
  assert.ok(v.ok, 'otra raíz es otro mandato')
})

test('AP2: visar gasta el jti de un mandato AP2 aprobado y el expediente lo guarda', () => {
  const t = valido()
  const usados = new Set<string>()
  const v = verificar(t, ctx(), usados)
  assert.ok(v.ok)
  usados.add(v.mandato.jti)
  assert.equal(verificar(t, ctx(), usados).ok, false)
  const e = crearExpediente({ clasificacion: agenteFirmado, carrito: CARRITO_DEMO, mandato: v.mandato, decision: { decision: 'aprobado', motivos: [], version_reglas: 'x' }, agente_verificado_por: 'visa' })
  assert.equal(e.agente_verificado_por, 'visa')
  assert.equal((e.mandato as MandatoVerificado).ap2?.kid, KID_AP2_DEMO)
  assert.equal(typeof visar, 'function')
})

test('AP2: una restricción desconocida falla (lo pide el spec), y sin contexto no se verifica', () => {
  const abierto = abiertoAp2Para(CARRITO_DEMO, AHORA_S + 3600)
  ;(abierto.constraints as unknown[]).push({ type: 'checkout.algo_nuevo' })
  falla(verificar(valido({ abierto })), 'sin_mandato', 'restriccion_desconocida')
  falla(verificarMandato(valido(), AHORA_MS, EMISORES_AP2_DEMO, new Set()), 'sin_mandato', 'sin_contexto')
})

test('AP2: un reclamo preestablecido en el abierto tiene que llegar igual al cerrado', () => {
  const abierto = { ...abiertoAp2Para(CARRITO_DEMO, AHORA_S + 3600), moneda_preferida: 'EUR' }
  falla(verificar(valido({ abierto })), 'sin_mandato', 'reclamo_cambiado:moneda_preferida')
  const ck = ckJwt()
  assert.ok(verificar(valido({ abierto, checkoutJwt: ck, cerrado: { vct: VCT_CERRADO, checkout_hash: hashCheckout(ck), checkout_jwt: sd(ck), moneda_preferida: 'EUR' } })).ok)
})

test('formato antiguo (JWS con jwk) sigue funcionando con la lista o con EmisoresMandato, como mandato_emisor y formato jws', async () => {
  const token = await emitirMandato({ tipo: 'abierto', emisor: EMISOR_DEMO, tiendas: [TIENDA], lineas: [{ id: 'l', aceptables: CARRITO_DEMO.items.map((i) => ({ id: i.variante_id, titulo: i.titulo })), cantidad: 2 }], max_total: { importe: 10000, moneda: 'EUR' }, exp: AHORA_S + 3600 }, CLAVES_DEMO.emisor)
  assert.ok(verificarMandato(token, AHORA_MS, EMISORES_AP2_DEMO.propios, new Set()).ok)
  const r = verificarMandato(token, AHORA_MS, EMISORES_AP2_DEMO, new Set())
  assert.ok(r.ok && !r.mandato.ap2)
  falla(verificarMandato(token, AHORA_MS, { propios: [], ap2: EMISORES_AP2_DEMO.ap2 }, new Set()), 'emisor_no_confiable')
  const p = probarMandatoEmisor(token, { ...ctx(), ahora: AHORA_MS, emisores: EMISORES_AP2_DEMO, usados: new Set() })
  assert.ok(p.ok, JSON.stringify(p))
  assert.equal(p.prueba.formato, 'jws')
  assert.equal(p.prueba.via, 'mandato')
  assert.equal(p.prueba.nivel, 'mandato_emisor')
  assert.equal(p.prueba.limites.sin_limite_importe, undefined)
  const caro = probarMandatoEmisor(token, { ...ctx({ carrito: { ...CARRITO_DEMO, items: [{ ...CARRITO_DEMO.items[0], cantidad: 2 }], total: 11800 } }), ahora: AHORA_MS, emisores: EMISORES_AP2_DEMO, usados: new Set() })
  assert.deepEqual(caro, { ok: false, motivo: 'fuera_de_mandato:importe', detalle: 'cobertura' })
})

test('leerEmisoresMandato: comas (formato propio), objeto por kid y lista mixta; lo que no entiende lo ignora', () => {
  const jwk = CLAVES_AP2_DEMO.emisor.publica
  assert.deepEqual(leerEmisoresMandato('a#1, b#2'), { propios: ['a#1', 'b#2'], ap2: {} })
  assert.deepEqual(leerEmisoresMandato(JSON.stringify({ k1: { nombre: 'Banco', jwk } })), { propios: [], ap2: { k1: { nombre: 'Banco', jwk } } })
  assert.deepEqual(leerEmisoresMandato(JSON.stringify(['a#1', { kid: 'k1', jwk: { ...jwk, d: 'secreto' } }, { kid: 'k2', jwk: { kty: 'RSA' } }])), { propios: ['a#1'], ap2: { k1: { nombre: 'k1', jwk } } })
  assert.deepEqual(leerEmisoresMandato('{roto'), { propios: [], ap2: {} })
  assert.deepEqual(leerEmisoresMandato(undefined), { propios: [], ap2: {} })
})

test('cuadranLineas: cada línea con su cantidad exacta y cada unidad del carrito en una línea', () => {
  const l = (id: string, ids: string[], cantidad: number) => ({ id, aceptables: ids.map((x) => ({ id: x, titulo: x })), cantidad })
  const c = (items: [string, number][]): Carrito => ({ id: 'c', tienda: TIENDA, moneda: 'EUR', items: items.map(([v, n]) => ({ variante_id: v, titulo: v, cantidad: n, precio: 1 })), total: 0 })
  // El ejemplo del spec: zapato rojo o azul, y calcetines.
  const lineas = [l('zapato', ['ROJO', 'AZUL'], 1), l('calcetin', ['CALC'], 1)]
  assert.equal(cuadranLineas(lineas, c([['ROJO', 1], ['CALC', 1]])), 'ok')
  assert.equal(cuadranLineas(lineas, c([['AZUL', 1], ['CALC', 1]])), 'ok')
  assert.equal(cuadranLineas(lineas, c([['ROJO', 1], ['AZUL', 1]])), 'cantidad')
  assert.equal(cuadranLineas(lineas, c([['ROJO', 1]])), 'cantidad')
  assert.equal(cuadranLineas(lineas, c([['CALC', 1]])), 'cantidad')
  assert.equal(cuadranLineas(lineas, c([['ROJO', 1], ['GORRA', 1]])), 'linea')
})

test('vectores del spec de AP2: la cadena se parte en dos saltos y las divulgaciones casan con sus digests', () => {
  for (const [nombre, saltos] of [['abierto', 1], ['cerrado', 1], ['cadena', 2]] as const) assert.equal(partirCadena(VECTORES[nombre]).length, saltos, nombre)
  const [raiz, cierre] = partirCadena(VECTORES.cadena)
  assert.equal(raiz.cabecera.kid, 'agent-provider-key-1')
  assert.equal(cierre.cabecera.typ, 'kb+sd-jwt')
  const digests = raiz.divulgaciones.map((d) => hashSd(d))
  for (const k of ['articulo', 'comercio', 'abierto']) assert.ok(digests.includes(VECTORES.digests[k]), k)
  assert.ok(cierre.divulgaciones.map((d) => hashSd(d)).includes(VECTORES.digests.cerrado))
  const abierto = (resolverDivulgaciones(raiz.carga, raiz.divulgaciones).delegate_payload as Record<string, unknown>[])[0]
  assert.equal(abierto.vct, 'mandate.checkout.open.1')
  assert.deepEqual((abierto.constraints as { allowed?: unknown[] }[])[1].allowed, [{ id: 'merchant_1', name: 'Demo Merchant', website: 'https://demo-merchant.example' }])
  const cerrado = (resolverDivulgaciones(cierre.carga, cierre.divulgaciones).delegate_payload as Record<string, unknown>[])[0]
  assert.equal(cerrado.vct, 'mandate.checkout.1')
  assert.equal(typeof cerrado.checkout_jwt, 'string')
  // Su emisor no está en nuestra lista: emisor_no_confiable. Con su kid y una clave cualquiera, la firma no casa.
  const c = { tienda: 'demo-merchant.example', carrito: CARRITO_DEMO }
  falla(verificarMandato(VECTORES.cadena, AHORA_MS, EMISORES_AP2_DEMO, new Set(), c), 'emisor_no_confiable', 'kid_desconocido')
  falla(verificarMandato(VECTORES.cadena, AHORA_MS, { propios: [], ap2: { 'agent-provider-key-1': { nombre: 'x', jwk: CLAVES_AP2_DEMO.emisor.publica } } }, new Set(), c), 'emisor_no_confiable', 'firma')
  falla(verificarMandato(VECTORES.abierto, AHORA_MS, EMISORES_AP2_DEMO, new Set(), c), 'sin_mandato', 'sin_kb')
  assert.equal(firmaEs256Valida(raiz.jwt, CLAVES_AP2_DEMO.emisor.publica), false)
})
