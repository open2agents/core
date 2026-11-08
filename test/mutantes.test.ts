import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clasificar, decidir, verificarMandato, crearExpediente, habriaSido, POLITICA_POR_DEFECTO, VCT_ABIERTO } from '../src/index.ts'
import type { Carrito, Item, MandatoVerificado, Politica, Regla, Señales } from '../src/index.ts'
import { CLAVES_DEMO, EMISOR_DEMO, EMISORES_CONFIANZA_DEMO } from '../src/demo-mandatos.ts'
import { AHORA_MS, AHORA_S, firmarCrudo, carrito, agenteFirmado, agenteUA, humano, proteger } from './ayuda.ts'

const mandato = (cambios: Partial<MandatoVerificado> = {}): MandatoVerificado => ({
  tipo: 'abierto', emisor: EMISOR_DEMO, tiendas: ['tienda.demo'],
  lineas: [{ id: 'l1', aceptables: [{ id: 'a', titulo: 'A' }, { id: 'b', titulo: 'B' }], cantidad: 10000 }],
  exp: AHORA_S + 3600, jti: 'j', token: 't', ...cambios,
})
const item = (cambios: Partial<Item> = {}): Item => ({ variante_id: 'a', titulo: 'A', cantidad: 1, precio: 1000, ...cambios })
const con = (items: Item[], cambios: Partial<Carrito> = {}): Carrito => carrito({ items, total: items.reduce((x, i) => x + i.cantidad * i.precio, 0), ...cambios })
const regla = (cuando: Regla['cuando'], entonces: Regla['entonces'] = 'confirmar'): Politica => ({ ...proteger, reglas: [{ id: 'r', activa: true, cuando, entonces }] })
const salta = (cart: Carrito, cuando: Regla['cuando']) => decidir(agenteFirmado, cart, mandato(), regla(cuando)).motivos.includes('regla:r')

test('M01 el expediente guarda el mandato, la aprobación y el pedido', () => {
  const m = mandato()
  const aprobacion = { resultado: 'aprobado' as const, en: AHORA_MS, dispositivo: 'iPhone', metodo: 'codigo' as const }
  const e = crearExpediente({ clasificacion: agenteFirmado, carrito: carrito(), mandato: m, decision: decidir(agenteFirmado, carrito(), m, proteger), aprobacion, pedido_id: 'p-1' })
  assert.deepEqual([e.mandato, e.aprobacion, e.pedido_id], [m, aprobacion, 'p-1'])
  const sin = crearExpediente({ clasificacion: humano, carrito: carrito(), decision: decidir(humano, carrito(), null, proteger) })
  assert.ok(!('mandato' in sin) && !('aprobacion' in sin) && !('pedido_id' in sin))
})

test('M02 la regla de atributo salta con que un solo ítem lo cumpla', () => {
  assert.ok(salta(con([item(), item({ variante_id: 'b', atributos: { devolvible: false } })]), { atributo: { clave: 'devolvible', valor: false } }))
})

test('M03 las condiciones de una regla se cumplen todas o no salta', () => {
  const cart = con([item({ cantidad: 5 })])
  assert.ok(salta(cart, { total_mayor_que: 100, unidades_mismo_sku_mayor_que: 3 }))
  assert.ok(!salta(cart, { total_mayor_que: 100, unidades_mismo_sku_mayor_que: 9 }))
  assert.ok(!salta(cart, { total_mayor_que: 999999, unidades_mismo_sku_mayor_que: 3 }))
})

test('M04 bordes de las reglas: igual al umbral no salta', () => {
  assert.ok(!salta(con([item({ precio: 5000 })]), { total_mayor_que: 5000 }))
  assert.ok(salta(con([item({ precio: 5001 })]), { total_mayor_que: 5000 }))
  assert.ok(!salta(con([item({ cantidad: 3 })]), { unidades_mismo_sku_mayor_que: 3 }))
  assert.ok(salta(con([item({ cantidad: 4 })]), { unidades_mismo_sku_mayor_que: 3 }))
})

test('M05 reglas con valor de texto: sin mayúsculas ni espacios, y solo con texto', () => {
  const cart = (categoria: string | number | boolean) => con([item({ atributos: { categoria } })])
  assert.ok(salta(cart(' Outlet '), { atributo: { clave: 'categoria', valor: 'outlet' } }))
  assert.ok(salta(cart('outlet'), { atributo: { clave: 'categoria', valor: ' OUTLET ' } }))
  assert.ok(!salta(cart('outlets'), { atributo: { clave: 'categoria', valor: 'outlet' } }))
  assert.ok(salta(cart(true), { atributo: { clave: 'categoria', valor: 'true' } }))
  assert.ok(!salta(cart(7), { atributo: { clave: 'categoria', valor: '7x' } }))
})

test('M06 valor true casa con 1 y "1"', () => {
  for (const personalizado of [1, '1', 'sí', true]) assert.ok(salta(con([item({ atributos: { personalizado } })]), { atributo: { clave: 'personalizado', valor: true } }), String(personalizado))
  for (const personalizado of [0, 2, 'quizá', false]) assert.ok(!salta(con([item({ atributos: { personalizado } })]), { atributo: { clave: 'personalizado', valor: true } }), String(personalizado))
})

test('M07 cuando nulo o que no es objeto, o primera_compra_del_dueno en false, no saltan nunca; en true salta siempre', () => {
  for (const cuando of [null, 'x', 1, [], { primera_compra_del_dueno: false }]) {
    assert.ok(!salta(con([item()]), cuando as Regla['cuando']), JSON.stringify(cuando))
  }
  assert.ok(salta(con([item()]), { primera_compra_del_dueno: true }))
})

test('M08 una regla bloquear bloquea a un agente de confianza baja (solo el scraper dudoso se libra)', () => {
  assert.equal(decidir(agenteUA, con([item()]), mandato(), regla({ total_mayor_que: 0 }, 'bloquear')).decision, 'bloqueado')
})

test('M09 importe justo igual al max_total pasa; un céntimo más no', () => {
  assert.equal(decidir(agenteFirmado, con([item({ precio: 8000 })]), mandato({ max_total: { importe: 8000, moneda: 'EUR' } }), proteger).decision, 'aprobado')
  assert.deepEqual(decidir(agenteFirmado, con([item({ precio: 8001 })]), mandato({ max_total: { importe: 8000, moneda: 'EUR' } }), proteger).motivos, ['fuera_de_mandato:importe'])
})

test('M10 con un total declarado más bajo que la suma, el importe se compara con la suma', () => {
  const cart = carrito({ items: [item({ precio: 9000 })], total: 100 })
  assert.deepEqual(decidir(agenteFirmado, cart, mandato({ max_total: { importe: 8000, moneda: 'EUR' } }), proteger).motivos, ['fuera_de_mandato:importe', 'regla:carrito_invalido'])
})

test('M11 una variante sin línea junto a otra que sí la tiene da linea, no cantidad', () => {
  assert.deepEqual(decidir(agenteFirmado, con([item(), item({ variante_id: 'z' })]), mandato(), proteger).motivos, ['fuera_de_mandato:linea'])
})

test('M12 un ítem con cantidad inválida no suma unidades a su variante', () => {
  const m = mandato({ lineas: [{ id: 'l', aceptables: [{ id: 'a', titulo: 'A' }], cantidad: 1 }] })
  assert.deepEqual(decidir(agenteFirmado, carrito({ items: [item(), item({ cantidad: 0 })], total: 1000 }), m, proteger).motivos, ['regla:carrito_invalido'])
})

test('M13 bordes del carrito: precio 0, 10 000 unidades y 200 ítems son válidos', () => {
  assert.equal(decidir(agenteFirmado, con([item(), item({ variante_id: 'b', precio: 0 })]), mandato(), proteger).decision, 'aprobado')
  assert.equal(decidir(agenteFirmado, con([item({ cantidad: 10000, precio: 1 })]), mandato(), proteger).decision, 'aprobado')
  assert.equal(decidir(agenteFirmado, con(Array.from({ length: 200 }, () => item({ precio: 1 }))), mandato(), proteger).decision, 'aprobado')
})

test('M14 sin precipicios de rendimiento: carrito de 100 000 variantes distintas y un mandato con 100 000 aceptables', () => {
  const ids = Array.from({ length: 100_000 }, (_, i) => `v${i}`)
  const cart = con(ids.map((variante_id) => item({ variante_id, precio: 1 })))
  const alFinal = con(ids.slice(-200).map((variante_id) => item({ variante_id, precio: 1 })))
  const aceptables = ids.map((id) => ({ id, titulo: id }))
  const m = mandato({ lineas: Array.from({ length: 1000 }, (_, i) => ({ id: `l${i}`, aceptables, cantidad: 100 })) })
  const inicio = performance.now()
  assert.notEqual(decidir(agenteFirmado, cart, m, proteger).decision, 'aprobado')
  decidir(agenteFirmado, alFinal, m, proteger)
  assert.ok(performance.now() - inicio < 2000, `${performance.now() - inicio} ms`)
})

test('M15 la política por defecto, entera', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(POLITICA_POR_DEFECTO)), {
    modo: 'proteger', scrapers: 'bloquear', reglas: [
      { id: 'no_devolvible', activa: true, cuando: { atributo: { clave: 'devolvible', valor: false } }, entonces: 'confirmar' },
      { id: 'total_alto', activa: false, cuando: { total_mayor_que: 50000 }, entonces: 'confirmar' },
      { id: 'muchas_unidades', activa: false, cuando: { unidades_mismo_sku_mayor_que: 3 }, entonces: 'confirmar' },
      { id: 'primera_compra', activa: false, cuando: { primera_compra_del_dueno: true }, entonces: 'confirmar' },
    ],
  })
})

test('M16 habriaSido ignora marcas que no son una decisión', () => {
  assert.equal(habriaSido({ decision: 'aprobado', motivos: ['regla:observar:inventada'], version_reglas: 'v' }), 'aprobado')
})

const s = (c: Partial<Señales>): Señales => ({ userAgent: 'Mozilla/5.0 Safari', ruta: '/', peticionesUltimoMinuto: 1, ...c })

test('M17 umbral de ritmo exacto: 60 no, 61 sí; 0 es un ritmo válido', () => {
  assert.equal(clasificar(s({ peticionesUltimoMinuto: 60 })).tipo, 'humano')
  assert.equal(clasificar(s({ peticionesUltimoMinuto: 61 })).tipo, 'scraper')
  assert.ok(!clasificar(s({ peticionesUltimoMinuto: 0 })).señales.includes('ritmo_invalido'))
})

test('M18 User-Agent de solo espacios cuenta como ausente; operador y ASN con espacios se limpian', () => {
  assert.ok(clasificar(s({ userAgent: '   ' })).señales.includes('sin_user_agent'))
  assert.equal(clasificar(s({ firma: { valida: true, operador: '  OpenAI  ', keyid: ' k ' } })).agente?.operador, 'OpenAI')
  assert.equal(clasificar(s({ firma: { valida: true, operador: 'OpenAI', keyid: ' k ' } })).agente?.keyid, 'k')
  assert.ok(clasificar(s({ asn: ' AS16509 ' })).señales.includes('asn_centro_de_datos'))
})

test('M19 rutas codificadas cuatro veces, y %00 en una ruta mal codificada', () => {
  assert.equal(clasificar(s({ ruta: '/%2525252e%25252565nv' })).tipo, 'scraper')
  assert.equal(clasificar(s({ ruta: '/wp-login.php%00.jpg%' })).tipo, 'scraper')
})

test('M20 una ruta de 10 MB se clasifica rápido', () => {
  const inicio = performance.now()
  clasificar(s({ ruta: `/${'%2e'.repeat(3_000_000)}` }))
  assert.ok(performance.now() - inicio < 500, `${performance.now() - inicio} ms`)
})

const firmar = (carga: unknown) => firmarCrudo({ alg: 'ES256', jwk: CLAVES_DEMO.emisor.publica }, carga, CLAVES_DEMO.emisor.privada)
const valida = (c: Record<string, unknown> = {}) => ({ iss: EMISOR_DEMO, vct: VCT_ABIERTO, jti: 'j', exp: AHORA_S + 60, checkout: { allowed_merchants: ['y'], line_items: [{ id: 'l', acceptable_items: [{ id: 'v', title: 't' }], quantity: 1 }] }, ...c })
const motivo = async (carga: unknown, ahora = AHORA_MS) => { const r = verificarMandato(await firmar(carga), ahora, EMISORES_CONFIANZA_DEMO, new Set()); return r.ok ? 'ok' : r.motivo }

test('M21 payload firmado que no es un objeto', async () => {
  for (const carga of [[], 'x', 42, null]) assert.equal(await motivo(carga), 'sin_mandato', JSON.stringify(carga))
})

test('M22 líneas y tiendas con un elemento malo entre buenos', async () => {
  const buena = { id: 'l', acceptable_items: [{ id: 'v', title: 't' }], quantity: 1 }
  for (const checkout of [
    { allowed_merchants: ['y'], line_items: [buena, { acceptable_items: [{ id: 'v' }], quantity: 1 }] },
    { allowed_merchants: ['y'], line_items: [{ ...buena, acceptable_items: [{ id: 'v' }, { title: 'sin id' }] }] },
    { allowed_merchants: ['y', ''], line_items: [buena] },
    { allowed_merchants: ['y', 7], line_items: [buena] },
  ]) assert.equal(await motivo(valida({ checkout })), 'sin_mandato', JSON.stringify(checkout))
})

test('M23 bordes del token: max 0, jti de 1 y de 256, 100 líneas, nbf igual a ahora, ahora 0', async () => {
  assert.equal(await motivo(valida({ payment: { amount_range: { max: 0, currency: 'EUR' } } })), 'ok')
  assert.equal(await motivo(valida({ jti: 'x' })), 'ok')
  assert.equal(await motivo(valida({ jti: 'x'.repeat(256) })), 'ok')
  assert.equal(await motivo(valida({ jti: 'x'.repeat(257) })), 'sin_mandato')
  const lineas = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `l${i}`, acceptable_items: [{ id: 'v', title: 't' }], quantity: 1 }))
  assert.equal(await motivo(valida({ checkout: { allowed_merchants: ['y'], line_items: lineas(100) } })), 'ok')
  assert.equal(await motivo(valida({ nbf: AHORA_S })), 'ok')
  assert.equal(await motivo(valida({ exp: 1 }), 0), 'mandato_caducado')
  assert.equal(await motivo(valida({ exp: 1_600_000_001 }), 1_600_000_000), 'ok')
  assert.equal(await motivo(valida({ exp: 1e11 - 1 })), 'sin_mandato')
})

test('M24 el título de un aceptable se recorta a 256', async () => {
  const r = verificarMandato(await firmar(valida({ checkout: { allowed_merchants: ['y'], line_items: [{ id: 'l', acceptable_items: [{ id: 'v', title: 't'.repeat(5000) }], quantity: 1 }] } })), AHORA_MS, EMISORES_CONFIANZA_DEMO, new Set())
  assert.ok(r.ok && r.mandato.lineas![0].aceptables[0].titulo.length === 256)
})

test('M25 jwk con kty o crv que no son EC P-256 no identifica a nadie', async () => {
  for (const jwk of [{ ...CLAVES_DEMO.emisor.publica, kty: 'OKP' }, { ...CLAVES_DEMO.emisor.publica, crv: 'P-384' }, { ...CLAVES_DEMO.emisor.publica, x: 7 }]) {
    const t = await firmarCrudo({ alg: 'ES256', jwk }, valida(), CLAVES_DEMO.emisor.privada)
    assert.deepEqual(verificarMandato(t, AHORA_MS, EMISORES_CONFIANZA_DEMO, new Set()), { ok: false, motivo: 'emisor_no_confiable' }, JSON.stringify(jwk).slice(0, 30))
  }
})

test('M26 el JSON canónico es JSON.stringify con las claves ordenadas, para cualquier JSON', async () => {
  const { canonico } = await import('../src/canonico.ts')
  const ordenar = (v: unknown): unknown => Array.isArray(v) ? v.map(ordenar) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordenar((v as Record<string, unknown>)[k])])) : v
  let s = 7
  const azar = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296)
  const valor = (n: number): unknown => {
    const r = azar()
    if (n > 4 || r < 0.3) return [null, true, false, 0, -0, 1.5, -1e21, 'ñ"\\\n ', '', NaN, Infinity][Math.floor(azar() * 11)]
    if (r < 0.6) return Array.from({ length: Math.floor(azar() * 4) }, () => valor(n + 1))
    return Object.fromEntries(Array.from({ length: Math.floor(azar() * 4) }, () => [['b', 'a', 'é', '10', '2', '__proto__x', ''][Math.floor(azar() * 7)], valor(n + 1)]))
  }
  for (let i = 0; i < 5000; i++) {
    const v = valor(0)
    assert.deepEqual(JSON.parse(canonico(v)), JSON.parse(JSON.stringify(ordenar(v)) ?? 'null'))
    assert.equal(canonico(JSON.parse(canonico(v))), canonico(v))
    assert.equal(canonico(JSON.parse(JSON.stringify(v) ?? 'null')), canonico(v))
  }
})
