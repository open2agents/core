import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clasificar, decidir, verificarMandato, crearExpediente, verificarCadena } from '../src/index.ts'
import type { Carrito, Clasificacion, Decision, Item, MandatoVerificado, Motivo, Politica, Regla } from '../src/index.ts'

const SEMILLA = Number(process.env.O2A_SEMILLA ?? 0x0a2a)
const VUELTAS = Number(process.env.O2A_VUELTAS ?? 3000)

function generador(semilla: number) {
  let s = semilla >>> 0
  const azar = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const entero = (min: number, max: number) => min + Math.floor(azar() * (max - min + 1))
  const uno = <T>(xs: readonly T[]): T => xs[entero(0, xs.length - 1)]
  return { azar, entero, uno }
}

const NUMEROS_RAROS = [0, -1, 1, 2, 3, 1.5, NaN, Infinity, -Infinity, 1e21, Number.MAX_SAFE_INTEGER, -0]
const IDS = ['v1', 'v2', 'v3', 'V1', ' v1', 'v1 ', 'v１', '', 'vé', 'vé']
const MOTIVOS_VERIFICACION: Motivo[] = ['sin_mandato', 'emisor_no_confiable', 'mandato_caducado', 'mandato_usado']

function casoAleatorio(g: ReturnType<typeof generador>) {
  const raro = () => g.azar() < 0.15
  const num = (normal: () => number) => (raro() ? g.uno(NUMEROS_RAROS) : normal())
  const items: Item[] = Array.from({ length: g.entero(0, 4) }, () => ({
    variante_id: g.uno(IDS),
    titulo: 't',
    cantidad: num(() => g.entero(1, 5)),
    precio: num(() => g.entero(0, 20000)),
    ...(g.azar() < 0.3 ? { atributos: { devolvible: g.azar() < 0.5 } } : {}),
  }))
  const suma = items.reduce((a, i) => a + i.cantidad * i.precio, 0)
  const carrito: Carrito = {
    id: `c${g.entero(0, 9)}`,
    tienda: g.uno(['tienda.demo', 'TIENDA.demo', 'tienda.demo/', 'otra.tienda']),
    items,
    total: raro() ? g.uno(NUMEROS_RAROS) : suma,
    moneda: (g.azar() < 0.9 ? 'EUR' : 'USD') as 'EUR',
  }
  const clasificacion: Clasificacion = {
    tipo: g.uno(['humano', 'agente', 'bot_conocido', 'scraper'] as const),
    confianza: g.uno(['alta', 'media', 'baja'] as const),
    como: g.uno(['firma', 'ip_publicada', 'user_agent', 'comportamiento', 'nada'] as const),
    señales: [],
  }
  const lineas = Array.from({ length: g.entero(0, 3) }, (_, i) => ({
    id: `l${i}`,
    aceptables: Array.from({ length: g.entero(0, 3) }, () => ({ id: g.uno(IDS), titulo: 't' })),
    cantidad: num(() => g.entero(1, 6)),
  }))
  const mandato: MandatoVerificado = {
    tipo: g.uno(['abierto', 'cerrado'] as const),
    emisor: 'e',
    ...(g.azar() < 0.8 ? { tiendas: [g.uno(['tienda.demo', 'otra.tienda', 'Tienda.Demo'])] } : {}),
    ...(g.azar() < 0.8 ? { lineas } : {}),
    ...(g.azar() < 0.6 ? { max_total: { importe: num(() => g.entero(0, 30000)), moneda: g.uno(['EUR', 'USD']) } } : {}),
    ...(g.azar() < 0.3 ? { checkout_hash: 'x' } : {}),
    exp: 4102444800,
    jti: 'j',
    token: 't',
  }
  const reglas: Regla[] = Array.from({ length: g.entero(0, 3) }, (_, i) => ({
    id: `r${i}`,
    activa: g.azar() < 0.7,
    cuando: g.uno([{ total_mayor_que: num(() => g.entero(0, 20000)) }, { unidades_mismo_sku_mayor_que: num(() => g.entero(0, 4)) }, { atributo: { clave: 'devolvible', valor: false } }, { primera_compra_del_dueno: true }, {}]),
    entonces: g.uno(['confirmar', 'bloquear'] as const),
  }))
  const politica: Politica = { modo: g.uno(['observar', 'proteger'] as const), scrapers: g.uno(['bloquear', 'limitar', 'dejar'] as const), reglas }
  const m = g.uno([null, mandato, mandato, { motivo: g.uno(MOTIVOS_VERIFICACION) }])
  return { clasificacion, carrito, mandato: m, politica }
}

const DECISIONES = new Set<Decision['decision']>(['humano', 'aprobado', 'pide_permiso', 'bloqueado'])
const MOTIVO_VALIDO = /^(sin_mandato|emisor_no_confiable|mandato_caducado|mandato_usado|fuera_de_mandato:(tienda|linea|cantidad|importe)|regla:.+)$/

test(`decidir con ${VUELTAS} casos aleatorios (semilla ${SEMILLA}): nunca lanza, es válida, determinista y no muta`, () => {
  const g = generador(SEMILLA)
  for (let i = 0; i < VUELTAS; i++) {
    const caso = casoAleatorio(g)
    const copia = structuredClone(caso)
    const d = decidir(caso.clasificacion, caso.carrito, caso.mandato, caso.politica)
    const ctx = `caso ${i}: ${JSON.stringify(caso)} -> ${JSON.stringify(d)}`
    assert.ok(DECISIONES.has(d.decision), ctx)
    assert.ok(Array.isArray(d.motivos), ctx)
    for (const m of d.motivos) assert.match(m, MOTIVO_VALIDO, ctx)
    assert.equal(new Set(d.motivos).size, d.motivos.length, ctx)
    assert.equal(typeof d.version_reglas, 'string', ctx)
    assert.deepEqual(decidir(copia.clasificacion, copia.carrito, copia.mandato, copia.politica), d, ctx)
    assert.deepEqual(caso, copia, `decidir mutó la entrada en el ${ctx}`)

    if (caso.clasificacion.tipo === 'humano') assert.deepEqual([d.decision, d.motivos], ['humano', []], ctx)
    if (caso.politica.modo === 'observar') assert.ok(d.decision === 'humano' || d.decision === 'aprobado', ctx)
    if (caso.politica.modo === 'proteger' && d.decision === 'aprobado') assert.deepEqual(d.motivos, [], ctx)
    if (caso.politica.modo === 'proteger' && d.decision === 'pide_permiso') assert.ok(d.motivos.length > 0, ctx)
    if (caso.clasificacion.tipo === 'scraper' && caso.clasificacion.confianza !== 'alta') assert.notEqual(d.decision, 'bloqueado', ctx)
    if (caso.mandato === null && caso.clasificacion.tipo !== 'humano' && caso.politica.modo === 'proteger') assert.notEqual(d.decision, 'aprobado', ctx)
  }
})

test('decidir: un carrito con total que no cuadra o cantidades raras nunca sale aprobado', () => {
  const g = generador(SEMILLA + 1)
  for (let i = 0; i < VUELTAS; i++) {
    const caso = casoAleatorio(g)
    const raro = caso.carrito.items.length === 0 || caso.carrito.items.some((it) => !Number.isSafeInteger(it.cantidad) || it.cantidad <= 0 || !Number.isSafeInteger(it.precio) || it.precio < 0)
      || caso.carrito.total !== caso.carrito.items.reduce((a, it) => a + it.cantidad * it.precio, 0)
      || caso.carrito.moneda !== 'EUR'
    if (!raro || caso.clasificacion.tipo === 'humano' || caso.politica.modo === 'observar') continue
    const d = decidir(caso.clasificacion, caso.carrito, caso.mandato, caso.politica)
    assert.notEqual(d.decision, 'aprobado', JSON.stringify({ caso, d }))
  }
})

test('clasificar con señales aleatorias: nunca lanza y devuelve una clasificación válida', () => {
  const g = generador(SEMILLA + 2)
  const trozos = ['/', 'wp-login.php', '%2e', 'env', '..', '%', '%%', 'ChatGPT-User', 'curl', 'GPTBot', '\u0000', 'ñ', '?a=b', '#x', '\\', ' ']
  for (let i = 0; i < VUELTAS; i++) {
    const texto = () => Array.from({ length: g.entero(0, 6) }, () => g.uno(trozos)).join('')
    const c = clasificar({
      userAgent: g.azar() < 0.8 ? texto() : undefined,
      ruta: texto(),
      asn: g.azar() < 0.3 ? g.uno(['16509', 'AS14061', 'x', '']) : undefined,
      peticionesUltimoMinuto: g.uno([...NUMEROS_RAROS, g.entero(0, 500)]),
      ...(g.azar() < 0.3 ? { firma: { valida: g.azar() < 0.5, operador: g.uno(['OpenAI', '', undefined]) } } : {}),
    })
    assert.ok(['humano', 'agente', 'bot_conocido', 'scraper'].includes(c.tipo))
    assert.ok(['alta', 'media', 'baja'].includes(c.confianza))
    assert.ok(['firma', 'ip_publicada', 'user_agent', 'comportamiento', 'nada'].includes(c.como))
    assert.ok(c.señales.every((s) => typeof s === 'string' && s.length <= 200))
  }
})

test('verificarMandato con tokens aleatorios: nunca lanza y nunca acepta', () => {
  const g = generador(SEMILLA + 3)
  const trozos = ['.', 'eyJ', 'hbGciOiJub25lIn0', 'A', '-', '_', '=', ' ', '\n', 'e30', '~']
  for (let i = 0; i < VUELTAS; i++) {
    const token = Array.from({ length: g.entero(0, 30) }, () => g.uno(trozos)).join('')
    const r = verificarMandato(token, Date.now(), ['x#y'], new Set())
    assert.equal(r.ok, false, token)
  }
})

test('crearExpediente con datos aleatorios: la cadena siempre se verifica', () => {
  const g = generador(SEMILLA + 4)
  const cadena = []
  for (let i = 0; i < 300; i++) {
    const caso = casoAleatorio(g)
    const decision = decidir(caso.clasificacion, caso.carrito, caso.mandato, caso.politica)
    cadena.push(crearExpediente({ ...caso, decision }, cadena.at(-1)?.hash))
  }
  assert.deepEqual(verificarCadena(cadena), { ok: true })
})
