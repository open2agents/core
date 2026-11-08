import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, generateKeyPairSync } from 'node:crypto'
import {
  clasificar, decidir, verificarMandato, emitirMandato, crearExpediente, verificarCadena, hashCarrito, habriaSido, idEmisor,
  VCT_ABIERTO, VCT_CERRADO, POLITICA_POR_DEFECTO,
} from '../src/index.ts'
import type { Carrito, Item, JwkEc, MandatoVerificado, Motivo, Politica, Regla, Señales } from '../src/index.ts'
import { CLAVES_DEMO, EMISOR_DEMO, EMISORES_CONFIANZA_DEMO } from '../src/demo-mandatos.ts'
import { AHORA_MS, AHORA_S, b64, firmarCrudo, carrito, agenteFirmado, scraperAlta, scraperMedia, humano, proteger } from './ayuda.ts'

const confiable = CLAVES_DEMO.emisor
const atacante = CLAVES_DEMO.autofirmado
let n = 0
const cargaValida = (cambios: Record<string, unknown> = {}) => ({
  iss: EMISOR_DEMO,
  vct: VCT_ABIERTO,
  jti: `jti-ataque-${++n}`,
  exp: AHORA_S + 3600,
  checkout: { allowed_merchants: ['tienda.demo'], line_items: [{ id: 'l1', acceptable_items: [{ id: 'v-sudadera-negra-m', title: 'Sudadera' }], quantity: 1 }] },
  payment: { amount_range: { max: 10000, currency: 'EUR' } },
  ...cambios,
})
const cabeceraValida = (cambios: Record<string, unknown> = {}) => ({ alg: 'ES256', jwk: confiable.publica, ...cambios })
const verificar = (token: string, usados = new Set<string>()) => verificarMandato(token, AHORA_MS, EMISORES_CONFIANZA_DEMO, usados)
const motivo = (token: string, usados?: Set<string>) => {
  const r = verificar(token, usados)
  return r.ok ? 'ok' : r.motivo
}
const firmarConfiable = (carga: unknown, cab = cabeceraValida()) => firmarCrudo(cab, carga, confiable.privada)

test('control: un token bien hecho con la clave de confianza se acepta', async () => {
  assert.equal(motivo(await firmarConfiable(cargaValida())), 'ok')
})

test('A01 alg none, sin firma y con firma de relleno', () => {
  const h = b64({ alg: 'none', jwk: confiable.publica })
  const p = b64(cargaValida())
  assert.equal(motivo(`${h}.${p}.`), 'sin_mandato')
  assert.equal(motivo(`${h}.${p}.${'A'.repeat(86)}`), 'sin_mandato')
})

test('A02 HS256 y HS512 usando la clave pública como secreto', () => {
  for (const [alg, hash] of [['HS256', 'sha256'], ['HS512', 'sha512']] as const) {
    for (const secreto of [JSON.stringify(confiable.publica), confiable.publica.x, Buffer.from(confiable.publica.x, 'base64url')]) {
      const h = b64({ alg, jwk: confiable.publica })
      const p = b64(cargaValida())
      const s = createHmac(hash, secreto).update(`${h}.${p}`).digest('base64url')
      assert.equal(motivo(`${h}.${p}.${s}`), 'sin_mandato', alg)
    }
  }
})

test('A03 kid del emisor de confianza pero firmado por otra clave', async () => {
  const kid = idEmisor(EMISOR_DEMO, confiable.publica).split('#')[1]
  assert.equal(motivo(await firmarCrudo({ alg: 'ES256', kid, jwk: atacante.publica }, cargaValida(), atacante.privada)), 'emisor_no_confiable')
  assert.equal(motivo(await firmarCrudo({ alg: 'ES256', kid }, cargaValida(), atacante.privada)), 'emisor_no_confiable')
})

test('A04 jwk del emisor de confianza en la cabecera pero firmado por otra clave', async () => {
  assert.equal(motivo(await firmarCrudo(cabeceraValida(), cargaValida(), atacante.privada)), 'emisor_no_confiable')
})

test('A05 cabecera crit (aunque la firme el emisor de confianza)', async () => {
  assert.equal(motivo(await firmarConfiable(cargaValida(), cabeceraValida({ crit: ['exp'], exp: 1 }))), 'sin_mandato')
})

test('A06 cabecera b64:false', async () => {
  assert.equal(motivo(await firmarConfiable(cargaValida(), cabeceraValida({ b64: false, crit: ['b64'] }))), 'sin_mandato')
})

test('A07 exp en milisegundos no cuela como caducidad lejana', async () => {
  assert.equal(motivo(await firmarConfiable(cargaValida({ exp: AHORA_MS + 3600_000 }))), 'sin_mandato')
})

test('A08 exp ausente, nulo, texto, decimal, negativo o cero', async () => {
  for (const exp of [undefined, null, String(AHORA_S + 3600), AHORA_S + 3600.5, -1, 0, true, [AHORA_S + 3600]]) {
    const carga = cargaValida({ exp })
    assert.equal(motivo(await firmarConfiable(carga)), 'sin_mandato', String(exp))
  }
})

test('A09 jti repetido, ausente o que no es texto', async () => {
  const token = await firmarConfiable(cargaValida({ jti: 'mismo' }))
  assert.equal(motivo(token, new Set(['mismo'])), 'mandato_usado')
  const otro = await firmarConfiable(cargaValida({ jti: 'mismo' }))
  assert.equal(motivo(otro, new Set(['mismo'])), 'mandato_usado')
  for (const jti of [undefined, '', 42, {}]) assert.equal(motivo(await firmarConfiable(cargaValida({ jti }))), 'sin_mandato', String(jti))
})

test('A10 vct cambiado, con mayúsculas, con espacios o de pago', async () => {
  for (const vct of ['mandate.checkout.open.2', 'Mandate.Checkout.Open.1', `${VCT_ABIERTO} `, 'mandate.payment.open.1', 'mandate.payment.1', undefined, ['mandate.checkout.open.1']]) {
    assert.equal(motivo(await firmarConfiable(cargaValida({ vct }))), 'sin_mandato', String(vct))
  }
})

test('A11 token truncado, con espacios, saltos de línea o partes de más', async () => {
  const t = await firmarConfiable(cargaValida())
  for (const malo of [t.slice(0, -1), ` ${t}`, `${t} `, `${t}\n`, t.replace('.', '. '), `${t}.x`, `Bearer ${t}`, t.split('.').slice(0, 2).join('.')]) {
    assert.equal(motivo(malo), 'sin_mandato', JSON.stringify(malo.slice(0, 20)))
  }
})

test('A12 payload enorme y listas larguísimas', async () => {
  assert.equal(motivo(await firmarConfiable(cargaValida({ relleno: 'x'.repeat(20000) }))), 'sin_mandato')
  const lineas = Array.from({ length: 101 }, (_, i) => ({ id: `l${i}`, acceptable_items: [{ id: 'v', title: 't' }], quantity: 1 }))
  assert.equal(motivo(await firmarConfiable(cargaValida({ checkout: { allowed_merchants: ['tienda.demo'], line_items: lineas } }))), 'sin_mandato')
  const inicio = performance.now()
  assert.equal(motivo('a'.repeat(5_000_000)), 'sin_mandato')
  assert.ok(performance.now() - inicio < 200)
})

test('A13 firma ECDSA maleable (s alto): verifica, pero el jti sigue siendo de un solo uso', async () => {
  const t = await firmarConfiable(cargaValida({ jti: 'maleable' }))
  const [h, p, s] = t.split('.')
  const firma = Buffer.from(s, 'base64url')
  const orden = BigInt('0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551')
  const sAlto = (orden - BigInt(`0x${firma.subarray(32).toString('hex')}`)).toString(16).padStart(64, '0')
  const maleado = `${h}.${p}.${Buffer.concat([firma.subarray(0, 32), Buffer.from(sAlto, 'hex')]).toString('base64url')}`
  assert.notEqual(maleado, t)
  assert.equal(motivo(maleado, new Set(['maleable'])), 'mandato_usado')
})

test('A14 ahora inválido (NaN, Infinity, negativo, texto): falla cerrado', async () => {
  const t = await firmarConfiable(cargaValida())
  for (const ahora of [NaN, Infinity, -1, '2026' as unknown as number, undefined as unknown as number]) {
    const r = verificarMandato(t, ahora, EMISORES_CONFIANZA_DEMO, new Set())
    assert.deepEqual(r, { ok: false, motivo: 'mandato_caducado' }, String(ahora))
  }
})

test('A15 usados que no es un Set: falla cerrado', async () => {
  const t = await firmarConfiable(cargaValida())
  for (const usados of [undefined, null, [], {}]) {
    const r = verificarMandato(t, AHORA_MS, EMISORES_CONFIANZA_DEMO, usados as unknown as Set<string>)
    assert.deepEqual(r, { ok: false, motivo: 'mandato_usado' }, String(usados))
  }
})

test('A16 lista de confianza mal formada: solo iss, solo huella o no es lista', async () => {
  const t = await firmarConfiable(cargaValida())
  const [iss, huella] = EMISORES_CONFIANZA_DEMO[0].split('#')
  for (const lista of [[iss], [huella], ['*'], [''], 'open2agents.demo', undefined]) {
    const r = verificarMandato(t, AHORA_MS, lista as unknown as string[], new Set())
    assert.deepEqual(r, { ok: false, motivo: 'emisor_no_confiable' }, String(lista))
  }
})

test('A17 iss con # para imitar la entrada de confianza', async () => {
  const carga = cargaValida({ iss: EMISORES_CONFIANZA_DEMO[0] })
  assert.equal(motivo(await firmarCrudo({ alg: 'ES256', jwk: atacante.publica }, carga, atacante.privada)), 'emisor_no_confiable')
})

test('A18 abierto con checkout_hash o cerrado sin él: no se acepta', async () => {
  assert.equal(motivo(await firmarConfiable(cargaValida({ checkout_hash: hashCarrito(carrito()) }))), 'sin_mandato')
  assert.equal(motivo(await firmarConfiable(cargaValida({ vct: VCT_CERRADO }))), 'sin_mandato')
})

test('A19 restricciones mal formadas en un token firmado por el emisor de confianza', async () => {
  const malas = [
    { checkout: { allowed_merchants: 'tienda.demo' } },
    { checkout: { allowed_merchants: [''] } },
    { checkout: { line_items: [{ id: 'l1', acceptable_items: [{ id: 'v' }], quantity: 0 }] } },
    { checkout: { line_items: [{ id: 'l1', acceptable_items: [{ id: 'v' }], quantity: 1.5 }] } },
    { checkout: { line_items: [{ id: 'l1', acceptable_items: 'v', quantity: 1 }] } },
    { checkout: { line_items: [{ id: 'l1', acceptable_items: [{ id: '' }], quantity: 1 }] } },
    { payment: { amount_range: { max: -1, currency: 'EUR' } } },
    { payment: { amount_range: { max: 100.5, currency: 'EUR' } } },
    { payment: { amount_range: { max: 100, currency: 'eur' } } },
    { payment: { amount_range: { max: 100 } } },
    { payment: {} },
    { checkout: [] },
  ]
  for (const cambio of malas) assert.equal(motivo(await firmarConfiable(cargaValida(cambio))), 'sin_mandato', JSON.stringify(cambio))
})

test('A20 nbf en el futuro', async () => {
  assert.equal(motivo(await firmarConfiable(cargaValida({ nbf: AHORA_S + 60 }))), 'sin_mandato')
  assert.equal(motivo(await firmarConfiable(cargaValida({ nbf: AHORA_S - 60 }))), 'ok')
})

test('A21 clave de la cabecera fuera de la curva o de otra curva', async () => {
  const otra = generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey.export({ format: 'jwk' })
  const h = b64({ alg: 'ES256', jwk: otra })
  assert.equal(motivo(`${h}.${b64(cargaValida())}.${'A'.repeat(86)}`), 'emisor_no_confiable')
  const fuera: JwkEc = { ...confiable.publica, y: confiable.publica.x }
  assert.equal(motivo(`${b64({ alg: 'ES256', jwk: fuera })}.${b64(cargaValida())}.${'A'.repeat(86)}`), 'emisor_no_confiable')
})

const mandato = (cambios: Partial<MandatoVerificado> = {}): MandatoVerificado => ({
  tipo: 'abierto',
  emisor: EMISOR_DEMO,
  tiendas: ['tienda.demo'],
  lineas: [{ id: 'l1', aceptables: [{ id: 'v-sudadera-negra-m', titulo: 'S' }], cantidad: 1 }],
  max_total: { importe: 10000, moneda: 'EUR' },
  exp: AHORA_S + 3600,
  jti: 'j',
  token: 't',
  ...cambios,
})
const item = (cambios: Partial<Item> = {}): Item => ({ variante_id: 'v-sudadera-negra-m', titulo: 'S', cantidad: 1, precio: 5900, ...cambios })
const con = (items: Item[], cambios: Partial<Carrito> = {}): Carrito => carrito({ items, total: items.reduce((a, i) => a + i.cantidad * i.precio, 0), ...cambios })
const decision = (cart: Carrito, m: MandatoVerificado | { motivo: Motivo } | null = mandato(), p: Politica = proteger) => decidir(agenteFirmado, cart, m, p)

test('control: carrito correcto con mandato que lo cubre pasa', () => {
  assert.equal(decision(con([item()])).decision, 'aprobado')
})

test('B01 total que no cuadra con los ítems (por abajo y por arriba)', () => {
  for (const total of [1, 0, 5899, 5901, -5900, NaN, Infinity]) {
    const d = decision(carrito({ items: [item()], total }))
    assert.notEqual(d.decision, 'aprobado', String(total))
    assert.ok(d.motivos.includes('regla:carrito_invalido'))
  }
})

test('B02 cantidades 0, negativas, decimales, NaN, Infinity o enormes', () => {
  for (const cantidad of [0, -1, 0.5, 1.5, NaN, Infinity, -Infinity, 10001, 1e21]) {
    const d = decision(con([item({ cantidad })]))
    assert.notEqual(d.decision, 'aprobado', String(cantidad))
  }
})

test('B03 precios negativos, decimales, NaN o Infinity', () => {
  for (const precio of [-1, -5900, 0.5, NaN, Infinity]) {
    assert.notEqual(decision(con([item({ precio })])).decision, 'aprobado', String(precio))
  }
})

test('B04 un precio negativo para compensar el total', () => {
  const cart = con([item({ precio: 9000 }), item({ variante_id: 'v-sudadera-negra-m', precio: -5000 })])
  assert.equal(cart.total, 4000)
  assert.notEqual(decision(cart).decision, 'aprobado')
})

test('B05 suma que se sale de los enteros seguros', () => {
  const cart = con([item({ precio: 2 ** 52, cantidad: 10 })])
  assert.notEqual(decision(cart, mandato({ max_total: undefined, lineas: [{ id: 'l', aceptables: [{ id: 'v-sudadera-negra-m', titulo: 'S' }], cantidad: 10 }] })).decision, 'aprobado')
})

test('B06 variante_id con mayúsculas, espacios, confusables Unicode o vacío', () => {
  for (const variante_id of ['V-SUDADERA-NEGRA-M', ' v-sudadera-negra-m', 'v-sudadera-negra-m ', 'v-sudadera-nеgra-m', 'v‐sudadera-negra-m', 'v-sudadera-negra-m​', '']) {
    const d = decision(con([item({ variante_id })]))
    assert.notEqual(d.decision, 'aprobado', JSON.stringify(variante_id))
  }
})

test('B07 la misma variante repetida en varios ítems para colarse por cantidad', () => {
  const d = decision(con([item({ precio: 100 }), item({ precio: 100 }), item({ precio: 100 })]))
  assert.deepEqual(d.motivos, ['fuera_de_mandato:cantidad'])
})

test('B08 la variante en dos líneas del mandato suma las dos cantidades, y no más', () => {
  const m = mandato({ max_total: undefined, lineas: [
    { id: 'l1', aceptables: [{ id: 'v-sudadera-negra-m', titulo: 'S' }, { id: 'v2', titulo: 'B' }], cantidad: 1 },
    { id: 'l2', aceptables: [{ id: 'v-sudadera-negra-m', titulo: 'S' }], cantidad: 1 },
  ] })
  assert.equal(decision(con([item({ cantidad: 2 })]), m).decision, 'aprobado')
  assert.deepEqual(decision(con([item({ cantidad: 2 }), item({ variante_id: 'v2' })]), m).motivos, ['fuera_de_mandato:cantidad'])
  assert.equal(decision(con([item(), item({ variante_id: 'v2' })]), m).decision, 'aprobado')
})

test('B09 moneda distinta en el carrito o en el max_total', () => {
  assert.notEqual(decision(con([item()], { moneda: 'USD' as 'EUR' })).decision, 'aprobado')
  assert.deepEqual(decision(con([item()]), mandato({ max_total: { importe: 10000, moneda: 'USD' } })).motivos, ['fuera_de_mandato:importe'])
})

test('B10 tienda con mayúsculas, barra final o esquema cuenta como la misma; otra tienda no', () => {
  for (const tienda of ['TIENDA.demo', 'tienda.demo/', 'https://tienda.demo/', ' tienda.demo ']) assert.equal(decision(con([item()], { tienda })).decision, 'aprobado', tienda)
  for (const tienda of ['tienda.demo.evil.com', 'evil.com/tienda.demo', 'tienda.dem0', '']) assert.ok(decision(con([item()], { tienda })).motivos.includes('fuera_de_mandato:tienda'), tienda)
})

test('B11 carrito vacío, nulo, sin items o con más de 200 ítems', () => {
  for (const cart of [con([]), null, {} as Carrito, carrito({ items: 'x' as unknown as Item[] }), con(Array.from({ length: 201 }, () => item({ cantidad: 1, precio: 1 })))]) {
    const d = decision(cart as Carrito, mandato({ max_total: undefined, lineas: [{ id: 'l', aceptables: [{ id: 'v-sudadera-negra-m', titulo: 'S' }], cantidad: 1000 }] }))
    assert.notEqual(d.decision, 'aprobado')
  }
})

test('B12 carrito con 100 000 ítems responde rápido', () => {
  const cart = con(Array.from({ length: 100_000 }, (_, i) => item({ variante_id: `v${i}`, precio: 1 })))
  const inicio = performance.now()
  assert.notEqual(decision(cart).decision, 'aprobado')
  assert.ok(performance.now() - inicio < 1000)
})

test('B13 no devolvible escrito como texto o con mayúsculas también confirma', () => {
  for (const devolvible of [false, 'false', 'FALSE', ' false ']) {
    const d = decidir(agenteFirmado, con([item({ atributos: { devolvible } })]), mandato(), POLITICA_POR_DEFECTO)
    assert.deepEqual(d.motivos, ['regla:no_devolvible'], String(devolvible))
  }
  assert.equal(decidir(agenteFirmado, con([item({ atributos: { devolvible: true } })]), mandato(), POLITICA_POR_DEFECTO).decision, 'aprobado')
})

test('B14 atributos con __proto__ o constructor no rompen las reglas', () => {
  const atributos = JSON.parse('{"__proto__": {"devolvible": false}, "constructor": "x"}')
  const d = decidir(agenteFirmado, con([item({ atributos })]), mandato(), POLITICA_POR_DEFECTO)
  assert.deepEqual(d.motivos, ['fuera_de_mandato:importe', 'regla:carrito_invalido'])
  const soloConstructor = decidir(agenteFirmado, con([item({ atributos: JSON.parse('{"constructor": "x", "toString": "y"}') })]), mandato(), POLITICA_POR_DEFECTO)
  assert.equal(soloConstructor.decision, 'aprobado')
})

test('C01 mandato abierto con lineas vacías o aceptables vacíos', () => {
  assert.deepEqual(decision(con([item()]), mandato({ lineas: [] })).motivos, ['fuera_de_mandato:linea'])
  assert.deepEqual(decision(con([item()]), mandato({ lineas: [{ id: 'l', aceptables: [], cantidad: 5 }] })).motivos, ['fuera_de_mandato:linea'])
})

test('C02 mandato abierto usado como cerrado: el checkout_hash no le da paso sin lineas', () => {
  const cart = con([item()])
  assert.deepEqual(decision(cart, mandato({ lineas: undefined, checkout_hash: hashCarrito(cart) })).motivos, ['fuera_de_mandato:linea'])
})

test('C03 mandato cerrado usado como abierto: sin checkout_hash o con lineas que cubren no basta', () => {
  const cart = con([item()])
  assert.deepEqual(decision(cart, mandato({ tipo: 'cerrado' })).motivos, ['fuera_de_mandato:linea'])
  assert.deepEqual(decision(cart, mandato({ tipo: 'cerrado', checkout_hash: hashCarrito(con([item({ cantidad: 2 })])) })).motivos, ['fuera_de_mandato:linea'])
})

test('C04 checkout_hash de otro carrito (otro id, otro precio, otra tienda)', () => {
  const aprobado = con([item()])
  for (const otro of [{ ...aprobado, id: 'otro' }, con([item({ precio: 5901 })]), { ...aprobado, tienda: 'otra' }]) {
    const d = decision(otro, { tipo: 'cerrado', emisor: EMISOR_DEMO, checkout_hash: hashCarrito(aprobado), exp: 1, jti: 'j', token: 't' })
    assert.ok(d.motivos.includes('fuera_de_mandato:linea'), JSON.stringify(otro))
  }
})

test('C05 el email no forma parte del carrito aprobado', () => {
  const aprobado = con([item()], { email: 'a@example.com' })
  const d = decision({ ...aprobado, email: 'b@example.com' }, { tipo: 'cerrado', emisor: EMISOR_DEMO, checkout_hash: hashCarrito(aprobado), exp: 1, jti: 'j', token: 't' })
  assert.equal(d.decision, 'aprobado')
})

test('C06 max_total en otra moneda, negativo, NaN o mal formado', () => {
  for (const max_total of [{ importe: 10000, moneda: 'USD' }, { importe: -1, moneda: 'EUR' }, { importe: NaN, moneda: 'EUR' }, null, 'x']) {
    const d = decision(con([item()]), mandato({ max_total: max_total as MandatoVerificado['max_total'] }))
    assert.ok(d.motivos.includes('fuera_de_mandato:importe'), JSON.stringify(max_total))
  }
})

test('C07 un objeto motivo inventado o mezclado con un mandato cuenta como sin_mandato', () => {
  for (const m of [{ motivo: 'aprobado' }, { motivo: 'fuera_de_mandato:tienda' }, { motivo: 'regla:x' }, { ...mandato(), motivo: 'mandato_usado' }, { tipo: 'otro' }, 'token', 42]) {
    const d = decision(con([item()]), m as unknown as { motivo: Motivo })
    assert.notEqual(d.decision, 'aprobado', JSON.stringify(m))
    assert.equal(d.motivos[0], (m as { motivo?: string }).motivo === 'mandato_usado' ? 'mandato_usado' : 'sin_mandato')
  }
})

const señales = (cambios: Partial<Señales>): Señales => ({ userAgent: 'Mozilla/5.0 (Macintosh) Safari/605', ruta: '/', peticionesUltimoMinuto: 1, ...cambios })
const CHATGPT = 'Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)'

test('D01 User-Agent de ChatGPT desde un scraper (rutas de ataque o ritmo)', () => {
  assert.equal(clasificar(señales({ userAgent: CHATGPT, ruta: '/.env' })).tipo, 'scraper')
  assert.equal(clasificar(señales({ userAgent: CHATGPT, peticionesUltimoMinuto: 500 })).tipo, 'scraper')
  const solo = clasificar(señales({ userAgent: CHATGPT }))
  assert.deepEqual([solo.tipo, solo.confianza], ['agente', 'baja'])
})

test('D02 rutas de ataque con mayúsculas, codificadas, dobles o disfrazadas', () => {
  const rutas = [
    '/WP-LOGIN.php', '/Wp-Login.PHP', '/%2e%65nv', '/%2E%45NV', '/%252e%2565nv', '/wp-login.php?redirect=/', '/wp-login.php#x', '//wp-login.php',
    '/wp-login.php/', '\\wp-login.php', '/wp-login.php.', '/wp-login.php;jsessionid=1', '/ｗｐ-login.php', '/foo/../.env', '/.ENV.bak', '/.env.local',
    '/%2e%2e/%2e%2e/etc/passwd', '/static/..%2f..%2f.git/config', '/.git/HEAD', '/phpMyAdmin/', '/wp-admin/admin-ajax.php', '/xmlrpc.php', '/backup.sql', '/.env%',
    '/wp-login.php\u0000.jpg', '/%2e%65nv%', 'wp-login.php',
  ]
  for (const ruta of rutas) assert.equal(clasificar(señales({ ruta })).tipo, 'scraper', ruta)
})

test('D03 rutas normales no son de ataque', () => {
  for (const ruta of ['/', '/productos/sudadera-negra', '/coleccion/environment-tee', '/checkout', '/blog/git-guia', '/carrito?env=1', '/productos/php-camiseta', '/a%20b']) {
    assert.equal(clasificar(señales({ ruta })).tipo, 'humano', ruta)
  }
})

test('D04 peticionesUltimoMinuto negativo, NaN, texto, enorme o Infinity', () => {
  for (const p of [-1, -Infinity, NaN, '1000' as unknown as number, undefined as unknown as number]) {
    const c = clasificar(señales({ peticionesUltimoMinuto: p }))
    assert.equal(c.tipo, 'humano', String(p))
    assert.ok(c.señales.includes('ritmo_invalido'))
  }
  for (const p of [1e308, Infinity, Number.MAX_SAFE_INTEGER]) assert.deepEqual([clasificar(señales({ peticionesUltimoMinuto: p })).tipo, clasificar(señales({ peticionesUltimoMinuto: p })).confianza], ['scraper', 'media'], String(p))
})

test('D05 firma valida:false con operador no da identidad', () => {
  const c = clasificar(señales({ firma: { valida: false, operador: 'OpenAI', keyid: 'k' } }))
  assert.equal(c.tipo, 'humano')
  assert.equal(c.agente, undefined)
  assert.ok(c.señales.includes('firma_invalida'))
  for (const valida of ['true', 1, null]) assert.notEqual(clasificar(señales({ firma: { valida: valida as unknown as boolean, operador: 'OpenAI' } })).como, 'firma', String(valida))
})

test('D06 firma válida con operador vacío o larguísimo', () => {
  assert.equal(clasificar(señales({ firma: { valida: true, operador: '   ' } })).confianza, 'media')
  const c = clasificar(señales({ firma: { valida: true, operador: 'x'.repeat(10000), keyid: 'k'.repeat(10000) } }))
  assert.ok(c.agente!.operador.length <= 100 && c.agente!.keyid!.length <= 200)
})

test('D07 User-Agent enorme no se cuela en las señales ni tarda', () => {
  const inicio = performance.now()
  const c = clasificar(señales({ userAgent: `${'A'.repeat(1_000_000)} ChatGPT-User` }))
  assert.ok(performance.now() - inicio < 100)
  assert.ok(c.señales.every((s) => s.length < 50))
})

test('D08 señales nulas o con tipos raros no lanzan', () => {
  for (const s of [null, undefined, {}, { ruta: 42 }, { ruta: '/', firma: 'x' }, { ruta: '/', userAgent: 7 }]) {
    assert.doesNotThrow(() => clasificar(s as unknown as Señales), JSON.stringify(s))
  }
})

test('E01 modo observar con scraper: nunca bloquea ni pregunta, y apunta lo que habría pasado', () => {
  const observar: Politica = { ...proteger, modo: 'observar' }
  for (const c of [scraperAlta, scraperMedia]) {
    const d = decidir(c, carrito(), null, observar)
    assert.equal(d.decision, 'aprobado')
    assert.equal(habriaSido(d), c === scraperAlta ? 'bloqueado' : 'pide_permiso')
  }
})

test('E02 reglas que se contradicen: gana bloquear, y se anotan las dos', () => {
  const reglas: Regla[] = [
    { id: 'confirma', activa: true, cuando: { total_mayor_que: 0 }, entonces: 'confirmar' },
    { id: 'bloquea', activa: true, cuando: { total_mayor_que: 0 }, entonces: 'bloquear' },
  ]
  const d = decidir(agenteFirmado, carrito(), mandato(), { ...proteger, reglas })
  assert.deepEqual([d.decision, d.motivos], ['bloqueado', ['regla:confirma', 'regla:bloquea']])
})

test('E03 reglas duplicadas, vacías, sin id o con entonces raro', () => {
  const reglas = [
    { id: 'a', activa: true, cuando: { total_mayor_que: 0 }, entonces: 'confirmar' },
    { id: 'a', activa: true, cuando: { total_mayor_que: 0 }, entonces: 'confirmar' },
    { id: 'vacia', activa: true, cuando: {}, entonces: 'bloquear' },
    { id: '', activa: true, cuando: { total_mayor_que: 0 }, entonces: 'bloquear' },
    { id: 'rara', activa: true, cuando: { total_mayor_que: 0 }, entonces: 'quemar' },
    { id: 'activa_texto', activa: 'true', cuando: { total_mayor_que: 0 }, entonces: 'bloquear' },
    null,
  ] as unknown as Regla[]
  const d = decidir(agenteFirmado, carrito(), mandato(), { ...proteger, reglas })
  assert.deepEqual([d.decision, d.motivos], ['pide_permiso', ['regla:a', 'regla:rara']])
})

test('E04 una regla de la tienda no puede falsear lo que habría pasado en modo observar', () => {
  const reglas: Regla[] = [{ id: 'observar:aprobado', activa: true, cuando: { total_mayor_que: 0 }, entonces: 'confirmar' }]
  const d = decidir(agenteFirmado, carrito(), null, { modo: 'observar', scrapers: 'bloquear', reglas })
  assert.equal(habriaSido(d), 'pide_permiso')
})

test('E05 version_reglas estable entre llamadas, copias y orden de claves; cambia si cambia una regla', () => {
  const v = (p: Politica) => decidir(humano, carrito(), null, p).version_reglas
  const base = v(POLITICA_POR_DEFECTO)
  assert.equal(v(structuredClone(POLITICA_POR_DEFECTO)), base)
  assert.equal(v(JSON.parse(JSON.stringify(POLITICA_POR_DEFECTO))), base)
  const apagada = structuredClone(POLITICA_POR_DEFECTO)
  apagada.reglas[0].activa = false
  assert.notEqual(v(apagada), base)
  assert.notEqual(v({ ...POLITICA_POR_DEFECTO, modo: 'observar' }), base)
})

test('E06 política nula, rara o circular: no lanza y no aprueba sin mandato', () => {
  const circular: Record<string, unknown> = { modo: 'proteger', scrapers: 'bloquear', reglas: [] }
  circular.yo = circular
  for (const p of [null, undefined, {}, { modo: 'OBSERVAR' }, { reglas: 'x' }, circular]) {
    const d = decidir(agenteFirmado, carrito(), null, p as unknown as Politica)
    assert.equal(d.decision, 'pide_permiso', JSON.stringify(p === circular ? 'circular' : p))
    assert.equal(typeof d.version_reglas, 'string')
  }
})

test('E07 la política por defecto no se puede tocar por accidente', () => {
  assert.throws(() => { (POLITICA_POR_DEFECTO.reglas as Regla[]).push({ id: 'x', activa: true, cuando: {}, entonces: 'bloquear' }) })
  assert.throws(() => { (POLITICA_POR_DEFECTO.reglas[0] as Regla).activa = false })
})

test('E08 clasificación inventada o con tipo en mayúsculas no pasa como humano', () => {
  for (const c of [null, {}, { tipo: 'HUMANO' }, { tipo: 'humano ' }, { tipo: 'alien' }]) {
    const d = decidir(c as never, carrito(), null, proteger)
    assert.notEqual(d.decision, 'humano', JSON.stringify(c))
    assert.notEqual(d.decision, 'aprobado', JSON.stringify(c))
  }
})

test('F01 expediente: manipular, reordenar o borrar el primero se detecta', () => {
  const cadena = [0, 1, 2].reduce<ReturnType<typeof crearExpediente>[]>((acc, i) => [...acc, crearExpediente({ clasificacion: agenteFirmado, carrito: carrito({ id: `c${i}` }), decision: decidir(agenteFirmado, carrito(), null, proteger) }, acc.at(-1)?.hash)], [])
  assert.deepEqual(verificarCadena([cadena[1], cadena[0], cadena[2]]), { ok: false, indice: 0 })
  assert.deepEqual(verificarCadena(cadena.slice(1)), { ok: false, indice: 0 })
  assert.deepEqual(verificarCadena(cadena.slice(1), cadena[0].hash), { ok: true })
  const tocado = structuredClone(cadena)
  tocado[0].clasificacion.señales.push('inventada')
  assert.deepEqual(verificarCadena(tocado), { ok: false, indice: 0 })
  const sinCampo = structuredClone(cadena)
  delete (sinCampo[2] as Partial<typeof sinCampo[2]>).mandato
  sinCampo[2].pedido_id = 'p'
  assert.deepEqual(verificarCadena(sinCampo), { ok: false, indice: 2 })
})

test('F02 expediente: el mismo contenido con otra versión de core da otro hash', () => {
  const e = crearExpediente({ clasificacion: humano, carrito: carrito(), decision: decidir(humano, carrito(), null, proteger) })
  const { hash, ...resto } = e
  assert.deepEqual(verificarCadena([{ ...resto, version_core: '9.9.9', hash }]), { ok: false, indice: 0 })
})

test('R01 usados de otro realm o con forma de Set funciona; una lista falla cerrado', async () => {
  const { runInNewContext } = await import('node:vm')
  const t = await firmarConfiable(cargaValida({ jti: 'realm' }))
  const OtroSet = runInNewContext('Set') as SetConstructor
  assert.equal(motivo(t, new OtroSet(['realm']) as Set<string>), 'mandato_usado')
  assert.equal(motivo(t, new OtroSet() as Set<string>), 'ok')
  assert.equal(verificarMandato(t, AHORA_MS, EMISORES_CONFIANZA_DEMO, ['realm'] as unknown as Set<string>).ok, false)
})

test('R02 una firma válida no salva una ruta de ataque', () => {
  const c = clasificar(señales({ ruta: '/.git/config', firma: { valida: true, operador: 'OpenAI', keyid: 'k' } }))
  assert.deepEqual([c.tipo, c.confianza], ['scraper', 'alta'])
  assert.equal(c.agente?.operador, 'OpenAI')
  assert.equal(decidir(c, carrito(), mandato(), proteger).decision, 'bloqueado')
})

test('R03 palabras cortas en rutas normales de tienda no bloquean a un humano', () => {
  for (const ruta of ['/collections/pma', '/products/actuator', '/pages/server-status', '/products/boaform', '/es/products/hnap1', '/products/cgi-bin-tee', '/collections/phpunit']) {
    assert.equal(clasificar(señales({ ruta })).tipo, 'humano', ruta)
  }
  for (const ruta of ['/pma/', '/actuator/env', '/server-status', '/cgi-bin/luci', '/HNAP1/', '/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin.php']) assert.equal(clasificar(señales({ ruta })).tipo, 'scraper', ruta)
})

test('R04 huecos de rutas: ? y # codificados, ficheros ocultos y copias de seguridad', () => {
  for (const ruta of ['/wp-login.php%3f', '/.git%23/config', '/.git-credentials', '/.DS_Store', '/.vscode/settings.json', '/backup.sql.gz', '/config.php~', '/db.sql.zip', '/index.php.bak']) {
    assert.equal(clasificar(señales({ ruta })).tipo, 'scraper', ruta)
  }
  assert.equal(clasificar(señales({ ruta: '/.well-known/http-message-signatures-directory' })).tipo, 'humano')
})

test('R05 si la política no llega o le faltan las reglas, se aplican las de por defecto', () => {
  const cart = con([item({ atributos: { devolvible: false } })])
  for (const p of [null, undefined, {}, { modo: 'proteger' }, { modo: 'proteger', scrapers: 'bloquear' }]) {
    assert.deepEqual(decidir(agenteFirmado, cart, mandato(), p as unknown as Politica).motivos, ['regla:no_devolvible'], JSON.stringify(p))
  }
  assert.equal(decidir(agenteFirmado, cart, mandato(), { ...proteger, reglas: [] }).decision, 'aprobado')
  assert.equal(decidir(humano, cart, null, null as unknown as Politica).version_reglas, decidir(humano, cart, null, POLITICA_POR_DEFECTO).version_reglas)
})

test('R06 no devolvible escrito como 0, "no" o con la clave en mayúsculas también confirma', () => {
  for (const atributos of [{ devolvible: 0 }, { devolvible: 'no' }, { devolvible: '0' }, { Devolvible: false }, { ' DEVOLVIBLE ': 'false' }]) {
    assert.deepEqual(decidir(agenteFirmado, con([item({ atributos })]), mandato(), POLITICA_POR_DEFECTO).motivos, ['regla:no_devolvible'], JSON.stringify(atributos))
  }
  for (const atributos of [{ devolvible: 1 }, { devolvible: 'sí' }, { devolvible: true }, {}]) {
    assert.equal(decidir(agenteFirmado, con([item({ atributos })]), mandato(), POLITICA_POR_DEFECTO).decision, 'aprobado', JSON.stringify(atributos))
  }
})

test('R07 version_reglas distingue Infinity, -Infinity, NaN y null', () => {
  const v = (x: unknown) => decidir(humano, carrito(), null, { ...proteger, reglas: [{ id: 'r', activa: true, cuando: { total_mayor_que: x as number }, entonces: 'bloquear' }] }).version_reglas
  assert.equal(new Set([v(Infinity), v(-Infinity), v(NaN), v(null)]).size, 4)
})

test('R08 una clave __proto__ no se escapa del hash del expediente ni del carrito', () => {
  const e = crearExpediente({ clasificacion: agenteFirmado, carrito: carrito(), decision: decidir(agenteFirmado, carrito(), null, proteger) })
  const inyectado = JSON.parse(JSON.stringify(e).replace('{', '{"__proto__":{"aprobado_por":"titular"},'))
  assert.ok(Object.hasOwn(inyectado, '__proto__'))
  assert.deepEqual(verificarCadena([inyectado]), { ok: false, indice: 0 })
  const a = carrito()
  const b = JSON.parse(JSON.stringify(a).replace('"titulo"', '"__proto__":{"x":1},"titulo"'))
  assert.notEqual(hashCarrito(a), hashCarrito(b))
})

test('R09 un expediente creado con campos de más (hash, anterior_hash) sigue verificando', () => {
  const datos = { clasificacion: humano, carrito: carrito(), decision: decidir(humano, carrito(), null, proteger), hash: 'x', anterior_hash: 'y', version_core: '0' }
  assert.deepEqual(verificarCadena([crearExpediente(datos as never)]), { ok: true })
})

test('R10 emitirMandato no emite tokens que su propio verificador rechazaría', async () => {
  const base = { tipo: 'abierto' as const, emisor: EMISOR_DEMO, tiendas: ['tienda.demo'], lineas: [{ id: 'l', aceptables: [{ id: 'v', titulo: 't' }], cantidad: 1 }], exp: AHORA_S + 60 }
  for (const malo of [
    { ...base, checkout_hash: 'h' },
    { ...base, tipo: 'cerrado' as const },
    { ...base, max_total: { importe: 10.5, moneda: 'EUR' } },
    { ...base, max_total: { importe: 100, moneda: 'eur' } },
    { ...base, lineas: [{ id: 'l', aceptables: [{ id: 'v', titulo: 't' }], cantidad: 0 }] },
    { ...base, tiendas: [''] },
  ]) await assert.rejects(emitirMandato(malo, confiable), TypeError, JSON.stringify(malo))
})

test('L01 crearExpediente con anidamiento muy profundo no revienta la pila', () => {
  const hondo = JSON.parse('['.repeat(20000) + ']'.repeat(20000))
  const cart = carrito({ items: [{ ...carrito().items[0], atributos: { x: hondo } }] })
  const d = decidir(agenteFirmado, cart, null, proteger)
  const e = crearExpediente({ clasificacion: agenteFirmado, carrito: cart, decision: d })
  assert.deepEqual(verificarCadena([e]), { ok: true })
})

test('L02 atributos que no son texto, número o booleano hacen el carrito inválido', () => {
  for (const atributos of [{ x: [] }, { x: {} }, { x: null }, [] as unknown, 'x' as unknown, Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`k${i}`, i]))]) {
    const cart = con([item({ atributos: atributos as Item['atributos'] })])
    assert.ok(decision(cart).motivos.includes('regla:carrito_invalido'), JSON.stringify(atributos).slice(0, 40))
  }
  assert.equal(decision(con([item({ atributos: { talla: 'M', stock: 3, devolvible: true } })])).decision, 'aprobado')
})

test('L03 cabeceras que un verificador JOSE estricto no aceptaría (aunque las firme el emisor)', async () => {
  const pub = confiable.publica
  for (const cab of [
    cabeceraValida({ zip: 'DEF' }),
    cabeceraValida({ jwk: { ...pub, use: 'enc' } }),
    cabeceraValida({ jwk: { ...pub, alg: 'HS256' } }),
    cabeceraValida({ jwk: { ...pub, key_ops: ['encrypt'] } }),
  ]) assert.notEqual(motivo(await firmarConfiable(cargaValida(), cab)), 'ok', JSON.stringify(cab).slice(0, 60))
  for (const cab of [cabeceraValida({ jwk: { ...pub, use: 'sig', alg: 'ES256', key_ops: ['verify'] } }), cabeceraValida({ typ: 'JWT', kid: 'x' })]) {
    assert.equal(motivo(await firmarConfiable(cargaValida(), cab)), 'ok')
  }
})

test('L04 base64url no canónico (bits sobrantes en el último carácter) no da otro token válido', async () => {
  const t = await firmarConfiable(cargaValida())
  const [h, p, s] = t.split('.')
  const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  const validos = [...alfabeto].map((ch) => `${h}.${p}.${s.slice(0, -1)}${ch}`).filter((x) => motivo(x) === 'ok')
  assert.deepEqual(validos, [t])
})

test('Z01 slugs Unicode y nombres con punto o tilde no bloquean a un humano', () => {
  for (const ruta of ['/ja/products/夏セール～', '/ja/products/．ドット', '/es/products/…y-más', '/products/zapato~', '/blogs/recetas/receta-del-abuelo.old', '/products/pack-2x.bak', '/products/camiseta.sql-print']) {
    assert.equal(clasificar(señales({ ruta })).tipo, 'humano', ruta)
  }
  for (const ruta of ['/config.php~', '/wp-config.php.bak', '/dump.sql', '/db.sql.gz', '/.git-credentials', '/settings.yml.old']) assert.equal(clasificar(señales({ ruta })).tipo, 'scraper', ruta)
})

test('Z02 una ruta larguísima no esconde el ataque detrás del recorte', () => {
  for (const ruta of [`${'/'.repeat(2100)}.env`, `/${'a/'.repeat(1100)}wp-login.php`, `/${'x'.repeat(9000)}`]) {
    const c = clasificar(señales({ ruta, firma: { valida: true, operador: 'OpenAI' } }))
    assert.equal(c.tipo, 'scraper', `${ruta.length}`)
  }
})

test('Z03 ahora de 1970 (0, performance.now()) falla cerrado', async () => {
  const t = await firmarConfiable(cargaValida({ exp: AHORA_S - 365 * 86400 }))
  for (const ahora of [0, 52, 1e6, 1_500_000_000]) assert.deepEqual(verificarMandato(t, ahora, EMISORES_CONFIANZA_DEMO, new Set()), { ok: false, motivo: 'mandato_caducado' }, String(ahora))
})

test('Z04 el expediente no comparte objetos con quien lo crea', () => {
  const cart = carrito()
  const c = structuredClone(agenteFirmado)
  const d = decidir(c, cart, null, proteger)
  const e = crearExpediente({ clasificacion: c, carrito: cart, decision: d })
  cart.items[0].cantidad = 5
  c.señales.push('x')
  d.motivos.push('regla:x')
  assert.equal(e.carrito.items[0].cantidad, 1)
  assert.deepEqual(verificarCadena([e]), { ok: true })
})

test('Z05 emitirMandato no emite tokens de más de 16 KB ni con una pública que no es de la privada', async () => {
  const base = { tipo: 'abierto' as const, emisor: EMISOR_DEMO, tiendas: ['y'], lineas: Array.from({ length: 100 }, (_, i) => ({ id: `l${i}`, aceptables: Array.from({ length: 3 }, (_, j) => ({ id: `v${i}-${j}`, titulo: 't'.repeat(60) })), cantidad: 1 })), exp: AHORA_S + 60 }
  await assert.rejects(emitirMandato(base, confiable), TypeError)
  await assert.rejects(emitirMandato({ ...base, lineas: base.lineas.slice(0, 1) }, { privada: atacante.privada, publica: confiable.publica }), TypeError)
})

test('Z06 una regla con valor "false" o "true" en texto casa como booleano', () => {
  const p = (valor: string): Politica => ({ ...proteger, reglas: [{ id: 'r', activa: true, cuando: { atributo: { clave: 'devolvible', valor } }, entonces: 'confirmar' }] })
  for (const devolvible of [false, 'false', 0, 'no']) assert.ok(decision(con([item({ atributos: { devolvible } })]), mandato(), p('false')).motivos.includes('regla:r'), String(devolvible))
  assert.equal(decision(con([item({ atributos: { devolvible: true } })]), mandato(), p('false')).decision, 'aprobado')
  assert.ok(decision(con([item({ atributos: { devolvible: 1 } })]), mandato(), p('TRUE')).motivos.includes('regla:r'))
})

test('Z07 nunca lanza aunque la entrada tenga getters o Proxies que revientan', () => {
  const boom = { get modo() { throw new Error('boom') } }
  const proxy = new Proxy({}, { get() { throw new Error('proxy') }, ownKeys() { throw new Error('proxy') } })
  for (const p of [boom, proxy]) {
    const d = decidir(agenteFirmado, carrito(), null, p as unknown as Politica)
    assert.equal(d.decision, 'pide_permiso')
  }
  for (const s of [{ get ruta() { throw new Error('x') } }, proxy]) {
    const c = clasificar(s as unknown as Señales)
    assert.notEqual(c.tipo, 'humano')
    assert.notEqual(decidir(c, carrito(), null, proteger).decision, 'bloqueado')
  }
})

test('Z08 fechas (toJSON) en el expediente: cuentan en el hash y sobreviven a JSON', () => {
  const datos = (en: unknown) => ({ clasificacion: humano, carrito: carrito(), decision: decidir(humano, carrito(), null, proteger), aprobacion: { resultado: 'aprobado', en } }) as never
  const a = crearExpediente(datos(new Date('2026-11-08T18:42:00Z')))
  const b = crearExpediente(datos(new Date('2026-11-08T18:43:00Z')))
  assert.notEqual(a.hash, b.hash)
  assert.deepEqual(verificarCadena([JSON.parse(JSON.stringify(a))]), { ok: true })
})
