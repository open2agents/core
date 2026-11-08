import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crearExpediente, decidir, emitirMandato, esRutaDeAtaque, verificarCadena, verificarMandato, visar, MAX_VIDA_S } from '../src/index.ts'
import type { Carrito, Clasificacion, MandatoVerificado, Politica, Regla } from '../src/index.ts'
import { CARRITO_DEMO, CLAVES_DEMO, EMISOR_DEMO, EMISORES_CONFIANZA_DEMO, TIENDA_DEMO, lineasPara } from '../src/demo-mandatos.ts'
import { AHORA_MS, AHORA_S, agenteFirmado, carrito, humano, proteger } from './ayuda.ts'

const abierto = (exp = AHORA_S + 3600, c: Carrito = CARRITO_DEMO) =>
  emitirMandato({ tipo: 'abierto', emisor: EMISOR_DEMO, tiendas: [TIENDA_DEMO], lineas: lineasPara(c), max_total: { importe: c.total, moneda: 'EUR' }, exp }, CLAVES_DEMO.emisor)

const entrada = (token: string | null, usados: Set<string>, cambios: Partial<Parameters<typeof visar>[0]> = {}) => ({
  token, ahora: AHORA_MS, emisoresConfianza: EMISORES_CONFIANZA_DEMO, usados, clasificacion: agenteFirmado, carrito: CARRITO_DEMO, politica: proteger, ...cambios,
})

const mandatoCubre = (c: Carrito): MandatoVerificado => ({ tipo: 'abierto', emisor: EMISOR_DEMO, tiendas: [c.tienda], lineas: lineasPara(c), exp: AHORA_S + 60, jti: 'j', token: 't' })

const conRegla = (r: Regla): Politica => ({ ...proteger, reglas: [r] })

test('K01 visar aprueba una vez y apunta el jti; la segunda vez, mandato_usado', async () => {
  const token = await abierto()
  const usados = new Set<string>()
  const primera = visar(entrada(token, usados))
  assert.equal(primera.decision.decision, 'aprobado')
  assert.ok(primera.mandato?.ok && usados.has(primera.mandato.mandato.jti))
  const segunda = visar(entrada(token, usados))
  assert.equal(segunda.decision.decision, 'pide_permiso')
  assert.deepEqual(segunda.decision.motivos, ['mandato_usado'])
})

test('K01b visar no quema el mandato si la compra no pasa, ni en un humano, ni sin token', async () => {
  const token = await abierto()
  const usados = new Set<string>()
  const caro = carrito({ items: [{ ...CARRITO_DEMO.items[0], cantidad: 9 }], total: CARRITO_DEMO.items[0].precio * 9 })
  assert.equal(visar(entrada(token, usados, { carrito: caro })).decision.decision, 'pide_permiso')
  assert.equal(visar(entrada(token, usados, { clasificacion: humano })).decision.decision, 'humano')
  assert.equal(usados.size, 0)
  const sin = visar(entrada(null, usados))
  assert.equal(sin.mandato, null)
  assert.deepEqual(sin.decision.motivos, ['sin_mandato'])
  assert.equal(visar(entrada(token, usados)).decision.decision, 'aprobado')
})

test('K01c visar falla cerrado si usados no se puede apuntar', async () => {
  const token = await abierto()
  const soloLee = { has: () => false } as unknown as Set<string>
  const r = visar(entrada(token, soloLee))
  assert.equal(r.decision.decision, 'pide_permiso')
  assert.deepEqual(r.decision.motivos, ['mandato_usado'])
  const rompe = { has: () => false, add: () => { throw new Error('lleno') } } as unknown as Set<string>
  assert.equal(visar(entrada(token, rompe)).decision.decision, 'pide_permiso')
})

test('K01d 300 peticiones a la vez con await antes de visar: un solo aprobado', async () => {
  const token = await abierto()
  const usados = new Set<string>()
  const esperar = () => new Promise((r) => setTimeout(r, Math.random() * 5))
  const r = await Promise.all(Array.from({ length: 300 }, async () => { await esperar(); const v = visar(entrada(token, usados)); await esperar(); return v.decision.decision }))
  assert.equal(r.filter((d) => d === 'aprobado').length, 1)
})

test('K02 un mandato que vive más de 30 días no vale', async () => {
  assert.equal(MAX_VIDA_S, 30 * 86400)
  const usados = new Set<string>()
  assert.equal(verificarMandato(await abierto(AHORA_S + MAX_VIDA_S), AHORA_MS, EMISORES_CONFIANZA_DEMO, usados).ok, true)
  const largo = verificarMandato(await abierto(AHORA_S + MAX_VIDA_S + 1), AHORA_MS, EMISORES_CONFIANZA_DEMO, usados)
  assert.deepEqual(largo, { ok: false, motivo: 'sin_mandato' })
  assert.deepEqual(verificarMandato(await abierto(4102444800), AHORA_MS, EMISORES_CONFIANZA_DEMO, usados), { ok: false, motivo: 'sin_mandato' })
})

test('K03 una regla de primera compra activa confirma siempre (core no sabe quién es el dueño)', () => {
  const c = carrito()
  const d = decidir(agenteFirmado, c, mandatoCubre(c), conRegla({ id: 'primera_compra', activa: true, cuando: { primera_compra_del_dueno: true }, entonces: 'confirmar' }))
  assert.equal(d.decision, 'pide_permiso')
  assert.deepEqual(d.motivos, ['regla:primera_compra'])
  const apagada = decidir(agenteFirmado, c, mandatoCubre(c), conRegla({ id: 'primera_compra', activa: false, cuando: { primera_compra_del_dueno: true }, entonces: 'confirmar' }))
  assert.equal(apagada.decision, 'aprobado')
})

test('K04 las reglas de la tienda no pueden usar ids reservados de core', () => {
  const c = carrito()
  for (const id of ['scraper', 'scraper_reto', 'scraper_limitar', 'carrito_invalido', 'error_interno', ' Scraper ', 'CARRITO_INVALIDO', 'observar:aprobado']) {
    const d = decidir(agenteFirmado, c, mandatoCubre(c), conRegla({ id, activa: true, cuando: { total_mayor_que: 0 }, entonces: 'bloquear' }))
    assert.equal(d.decision, 'aprobado', id)
  }
  const propia = decidir(agenteFirmado, c, mandatoCubre(c), conRegla({ id: 'scraperos', activa: true, cuando: { total_mayor_que: 0 }, entonces: 'confirmar' }))
  assert.deepEqual(propia.motivos, ['regla:scraperos'])
})

test('K05 debug.log y error_log son rutas de ataque, también dentro de wp-content', () => {
  for (const r of ['/wp-content/debug.log', '/debug.log', '/DEBUG.LOG', '/error_log', '/tienda/error_log', '/wp-content/DeBuG.log;x'])assert.ok(esRutaDeAtaque(r), r)
  for (const r of ['/blog/debug-logging', '/productos/log', '/error-log-camiseta', '/debug']) assert.ok(!esRutaDeAtaque(r), r)
})

test('K06 verificarCadena con la cabeza guardada fuera detecta que se quitaron los últimos', () => {
  const c: Clasificacion = humano
  const datos = (i: number) => ({ clasificacion: c, carrito: carrito({ id: `c${i}` }), decision: decidir(c, carrito({ id: `c${i}` }), null, proteger) })
  const e1 = crearExpediente(datos(1))
  const e2 = crearExpediente(datos(2), e1.hash)
  const e3 = crearExpediente(datos(3), e2.hash)
  assert.deepEqual(verificarCadena([e1, e2, e3], null, e3.hash), { ok: true })
  assert.deepEqual(verificarCadena([e1, e2], null, e3.hash), { ok: false, indice: 2 })
  assert.deepEqual(verificarCadena([], null, e3.hash), { ok: false, indice: 0 })
  assert.deepEqual(verificarCadena([], null, null), { ok: true })
  assert.deepEqual(verificarCadena([e1, e2]), { ok: true })
})
