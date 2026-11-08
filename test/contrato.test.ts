import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clasificar, verificarMandato, decidir, emitirMandato, crearExpediente } from '../src/index.ts'
import type { Carrito, Clasificacion, Decision, Expediente, Politica } from '../src/index.ts'

const carrito: Carrito = {
  id: 'c1', tienda: 'tienda.demo', moneda: 'EUR', total: 4990,
  items: [{ variante_id: 'v-sudadera-negra-m', titulo: 'Sudadera negra M', cantidad: 1, precio: 4990 }],
}
const politica: Politica = { modo: 'proteger', scrapers: 'bloquear', reglas: [] }

test('el paquete exporta las cinco funciones del contrato', () => {
  for (const f of [clasificar, verificarMandato, decidir, emitirMandato, crearExpediente]) assert.equal(typeof f, 'function')
})

test('las firmas del contrato devuelven valores con la forma de sus tipos', async () => {
  const c: Clasificacion = clasificar({ ruta: '/', peticionesUltimoMinuto: 1 })
  assert.ok(['humano', 'agente', 'bot_conocido', 'scraper'].includes(c.tipo))
  assert.ok(Array.isArray(c.señales))

  const v = verificarMandato('x.y.z', 0, [], new Set())
  assert.equal(typeof v.ok, 'boolean')

  const d: Decision = decidir(c, carrito, null, politica)
  assert.ok(['humano', 'aprobado', 'pide_permiso', 'bloqueado'].includes(d.decision))
  assert.ok(Array.isArray(d.motivos))
  assert.equal(typeof d.version_reglas, 'string')

  const e: Expediente = crearExpediente({ clasificacion: c, carrito, decision: d })
  assert.equal(typeof e.hash, 'string')

  assert.equal(typeof emitirMandato, 'function')
})
