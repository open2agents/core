import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decidir, hashCarrito, habriaSido, POLITICA_POR_DEFECTO, REGLA_NO_DEVOLVIBLE } from '../src/index.ts'
import type { Carrito, Clasificacion, Decision, MandatoVerificado, Motivo, Politica } from '../src/index.ts'
import { carrito, humano, agenteFirmado, agenteUA, scraperAlta, scraperMedia, scraperBaja, botConocido, proteger } from './ayuda.ts'

const abierto = (cambios: Partial<MandatoVerificado> = {}): MandatoVerificado => ({
  tipo: 'abierto',
  emisor: 'open2agents.demo',
  tiendas: ['tienda.demo'],
  lineas: [{ id: 'l1', aceptables: [{ id: 'v-sudadera-negra-m', titulo: 'Sudadera negra M' }, { id: 'v-sudadera-negra-l', titulo: 'Sudadera negra L' }], cantidad: 1 }],
  max_total: { importe: 8000, moneda: 'EUR' },
  exp: 4102444800,
  jti: 'jti-1',
  token: 'a.b.c',
  ...cambios,
})
const cerrado = (c: Carrito): MandatoVerificado => ({ tipo: 'cerrado', emisor: 'open2agents.demo', checkout_hash: hashCarrito(c), exp: 4102444800, jti: 'jti-2', token: 'a.b.c' })

const noDevolvible = carrito({ items: [{ variante_id: 'v-sudadera-negra-m', titulo: 'Sudadera negra M', cantidad: 1, precio: 5900, atributos: { devolvible: false } }] })
const dos = carrito({ items: [{ variante_id: 'v-sudadera-negra-m', titulo: 'Sudadera negra M', cantidad: 2, precio: 3000 }], total: 6000 })
const otraVariante = carrito({ items: [{ variante_id: 'v-gorra', titulo: 'Gorra', cantidad: 1, precio: 2000 }], total: 2000 })
const caro = carrito({ items: [{ variante_id: 'v-sudadera-negra-m', titulo: 'Sudadera negra M', cantidad: 1, precio: 9000 }], total: 9000 })

const conReglas = (...reglas: Politica['reglas']): Politica => ({ ...proteger, reglas })

type Fila = [string, Clasificacion, Carrito, MandatoVerificado | { motivo: Motivo } | null, Politica, Decision['decision'], Motivo[]]
const filas: Fila[] = [
  ['escena 15.1 humano compra sin ver nada', humano, carrito(), null, POLITICA_POR_DEFECTO, 'humano', []],
  ['escena 15.2 agente con permiso de un emisor de confianza pasa directo', agenteFirmado, carrito(), abierto(), POLITICA_POR_DEFECTO, 'aprobado', []],
  ['escena 15.3 agente fuera del permiso pide permiso', agenteFirmado, caro, abierto(), POLITICA_POR_DEFECTO, 'pide_permiso', ['fuera_de_mandato:importe']],
  ['escena 15.3 tras aprobar en el móvil, el cerrado pasa', agenteFirmado, caro, cerrado(caro), POLITICA_POR_DEFECTO, 'aprobado', []],
  ['escena 15.4 agente sin permiso pide permiso', agenteUA, carrito(), null, POLITICA_POR_DEFECTO, 'pide_permiso', ['sin_mandato']],
  ['escena 15.5 scraper bloqueado', scraperAlta, carrito(), null, POLITICA_POR_DEFECTO, 'bloqueado', ['regla:scraper']],

  ['motivo sin_mandato', agenteFirmado, carrito(), null, proteger, 'pide_permiso', ['sin_mandato']],
  ['motivo emisor_no_confiable', agenteFirmado, carrito(), { motivo: 'emisor_no_confiable' }, proteger, 'pide_permiso', ['emisor_no_confiable']],
  ['motivo mandato_caducado', agenteFirmado, carrito(), { motivo: 'mandato_caducado' }, proteger, 'pide_permiso', ['mandato_caducado']],
  ['motivo mandato_usado', agenteFirmado, carrito(), { motivo: 'mandato_usado' }, proteger, 'pide_permiso', ['mandato_usado']],
  ['motivo fuera_de_mandato:tienda', agenteFirmado, carrito(), abierto({ tiendas: ['otra.tienda'] }), proteger, 'pide_permiso', ['fuera_de_mandato:tienda']],
  ['motivo fuera_de_mandato:linea', agenteFirmado, otraVariante, abierto(), proteger, 'pide_permiso', ['fuera_de_mandato:linea']],
  ['motivo fuera_de_mandato:cantidad', agenteFirmado, dos, abierto(), proteger, 'pide_permiso', ['fuera_de_mandato:cantidad']],
  ['motivo fuera_de_mandato:importe', agenteFirmado, caro, abierto(), proteger, 'pide_permiso', ['fuera_de_mandato:importe']],
  ['motivo regla:no_devolvible (por defecto)', agenteFirmado, noDevolvible, abierto(), POLITICA_POR_DEFECTO, 'pide_permiso', ['regla:no_devolvible']],
  ['motivo regla:<id> total alto', agenteFirmado, carrito(), abierto(), conReglas({ id: 'total_alto', activa: true, cuando: { total_mayor_que: 5000 }, entonces: 'confirmar' }), 'pide_permiso', ['regla:total_alto']],
  ['motivo regla:<id> unidades', agenteFirmado, dos, abierto({ lineas: [{ id: 'l1', aceptables: [{ id: 'v-sudadera-negra-m', titulo: 'S' }], cantidad: 5 }] }), conReglas({ id: 'unidades', activa: true, cuando: { unidades_mismo_sku_mayor_que: 1 }, entonces: 'confirmar' }), 'pide_permiso', ['regla:unidades']],
  ['motivo regla:<id> que bloquea', agenteFirmado, carrito(), abierto(), conReglas({ id: 'veto', activa: true, cuando: { total_mayor_que: 0 }, entonces: 'bloquear' }), 'bloqueado', ['regla:veto']],
  ['motivo regla:scraper_reto (confianza media)', scraperMedia, carrito(), null, proteger, 'pide_permiso', ['regla:scraper_reto']],
  ['motivo regla:scraper_reto (confianza baja)', scraperBaja, carrito(), null, proteger, 'pide_permiso', ['regla:scraper_reto']],
  ['motivo regla:scraper_limitar', scraperAlta, carrito(), null, { ...proteger, scrapers: 'limitar' }, 'pide_permiso', ['regla:scraper_limitar']],
  ['motivo regla:carrito_invalido', agenteFirmado, carrito({ total: 1 }), abierto(), proteger, 'pide_permiso', ['regla:carrito_invalido']],
  ['motivo regla:observar:bloqueado', scraperAlta, carrito(), null, { ...proteger, modo: 'observar' }, 'aprobado', ['regla:scraper', 'regla:observar:bloqueado']],

  ['scraper de confianza baja con mandato válido que cubre el carrito pasa', scraperBaja, carrito(), abierto(), proteger, 'aprobado', []],
  ['scraper de confianza media con regla que bloquea: pide permiso, no bloquea', scraperMedia, carrito(), abierto(), { ...conReglas({ id: 'veto', activa: true, cuando: { total_mayor_que: 0 }, entonces: 'bloquear' }), scrapers: 'dejar' }, 'pide_permiso', ['regla:veto']],
  ['scraper con scrapers=dejar va por el camino del agente', scraperAlta, carrito(), null, { ...proteger, scrapers: 'dejar' }, 'pide_permiso', ['sin_mandato']],
  ['bot conocido en el checkout necesita mandato', botConocido, carrito(), null, proteger, 'pide_permiso', ['sin_mandato']],
  ['agente por User-Agent con mandato válido pasa', agenteUA, carrito(), abierto(), proteger, 'aprobado', []],
  ['reglas apagadas no cuentan', agenteFirmado, carrito(), abierto(), conReglas({ id: 'total_alto', activa: false, cuando: { total_mayor_que: 1 }, entonces: 'confirmar' }), 'aprobado', []],
  ['las reglas se aplican aunque el mandato cubra el carrito', agenteFirmado, noDevolvible, cerrado(noDevolvible), POLITICA_POR_DEFECTO, 'pide_permiso', ['regla:no_devolvible']],
  ['las reglas también se anotan sin mandato', agenteFirmado, noDevolvible, null, POLITICA_POR_DEFECTO, 'pide_permiso', ['sin_mandato', 'regla:no_devolvible']],
  ['la variante puede ir en cualquiera de los aceptables', agenteFirmado, carrito({ items: [{ variante_id: 'v-sudadera-negra-l', titulo: 'L', cantidad: 1, precio: 5900 }] }), abierto(), proteger, 'aprobado', []],
  ['varios motivos a la vez, en orden fijo', agenteFirmado, carrito({ tienda: 'otra', items: [{ variante_id: 'v-gorra', titulo: 'G', cantidad: 1, precio: 9000 }], total: 9000 }), abierto(), proteger, 'pide_permiso', ['fuera_de_mandato:tienda', 'fuera_de_mandato:linea', 'fuera_de_mandato:importe']],
  ['cerrado de otro carrito', agenteFirmado, carrito(), cerrado(caro), proteger, 'pide_permiso', ['fuera_de_mandato:linea']],
  ['abierto sin lineas no cubre ningún artículo', agenteFirmado, carrito(), abierto({ lineas: undefined }), proteger, 'pide_permiso', ['fuera_de_mandato:linea']],
  ['abierto sin tiendas no cubre ninguna tienda', agenteFirmado, carrito(), abierto({ tiendas: undefined }), proteger, 'pide_permiso', ['fuera_de_mandato:tienda']],
  ['abierto sin max_total no limita el importe', agenteFirmado, carrito(), abierto({ max_total: undefined }), proteger, 'aprobado', []],
  ['humano en modo observar sigue siendo humano', humano, carrito(), null, { ...proteger, modo: 'observar' }, 'humano', []],
  ['observar con agente que habría pedido permiso', agenteUA, carrito(), null, { ...proteger, modo: 'observar' }, 'aprobado', ['sin_mandato', 'regla:observar:pide_permiso']],
  ['observar con agente que habría pasado', agenteFirmado, carrito(), abierto(), { ...proteger, modo: 'observar' }, 'aprobado', ['regla:observar:aprobado']],
]

for (const [nombre, c, cart, m, p, decision, motivos] of filas) {
  test(`decidir: ${nombre}`, () => {
    const d = decidir(c, cart, m, p)
    assert.equal(d.decision, decision, JSON.stringify(d))
    assert.deepEqual(d.motivos, motivos)
  })
}

test('habriaSido lee la decisión real en modo observar', () => {
  const p: Politica = { ...proteger, modo: 'observar' }
  assert.equal(habriaSido(decidir(scraperAlta, carrito(), null, p)), 'bloqueado')
  assert.equal(habriaSido(decidir(agenteUA, carrito(), null, p)), 'pide_permiso')
  assert.equal(habriaSido(decidir(agenteFirmado, carrito(), abierto(), p)), 'aprobado')
  assert.equal(habriaSido(decidir(agenteUA, carrito(), null, proteger)), 'pide_permiso')
})

test('version_reglas es estable y cambia con la política', () => {
  const a = decidir(agenteUA, carrito(), null, POLITICA_POR_DEFECTO).version_reglas
  const b = decidir(humano, otraVariante, abierto(), structuredClone(POLITICA_POR_DEFECTO)).version_reglas
  const c = decidir(agenteUA, carrito(), null, conReglas(REGLA_NO_DEVOLVIBLE, { id: 'x', activa: true, cuando: { total_mayor_que: 1 }, entonces: 'confirmar' })).version_reglas
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.match(a, /^core@\d+\.\d+\.\d+\+[0-9a-f]{12}$/)
})

test('version_reglas no depende del orden de las claves', () => {
  const p1: Politica = { modo: 'proteger', scrapers: 'bloquear', reglas: [{ id: 'r', activa: true, cuando: { total_mayor_que: 1 }, entonces: 'confirmar' }] }
  const p2 = { reglas: [{ entonces: 'confirmar', cuando: { total_mayor_que: 1 }, activa: true, id: 'r' }], scrapers: 'bloquear', modo: 'proteger' } as Politica
  assert.equal(decidir(humano, carrito(), null, p1).version_reglas, decidir(humano, carrito(), null, p2).version_reglas)
})

test('la política por defecto: proteger, bloquear scrapers y solo no_devolvible activa', () => {
  assert.equal(POLITICA_POR_DEFECTO.modo, 'proteger')
  assert.equal(POLITICA_POR_DEFECTO.scrapers, 'bloquear')
  assert.deepEqual(POLITICA_POR_DEFECTO.reglas.filter((r) => r.activa).map((r) => r.id), ['no_devolvible'])
})
