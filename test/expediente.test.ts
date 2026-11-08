import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crearExpediente, verificarCadena, hashCarrito, decidir } from '../src/index.ts'
import type { DatosExpediente, Expediente } from '../src/index.ts'
import { carrito, agenteUA, proteger } from './ayuda.ts'

const datos = (id: string): DatosExpediente => {
  const cart = carrito({ id, email: 'alguien@example.com' })
  return { clasificacion: agenteUA, carrito: cart, mandato: { motivo: 'sin_mandato' }, decision: decidir(agenteUA, cart, null, proteger) }
}

const cadena = (n: number): Expediente[] => {
  const out: Expediente[] = []
  for (let i = 0; i < n; i++) out.push(crearExpediente(datos(`c${i}`), out.at(-1)?.hash))
  return out
}

test('el primero no tiene anterior y cada uno apunta al hash del anterior', () => {
  const [a, b, c] = cadena(3)
  assert.equal(a.anterior_hash, null)
  assert.equal(b.anterior_hash, a.hash)
  assert.equal(c.anterior_hash, b.hash)
  assert.match(a.hash, /^[0-9a-f]{64}$/)
})

test('es determinista: los mismos datos dan el mismo hash', () => {
  assert.deepEqual(crearExpediente(datos('x'), 'f'.repeat(64)), crearExpediente(datos('x'), 'f'.repeat(64)))
})

test('el orden de las claves no cambia el hash', () => {
  const d = datos('x')
  const desordenado = { decision: d.decision, mandato: d.mandato, carrito: d.carrito, clasificacion: d.clasificacion }
  assert.equal(crearExpediente(desordenado).hash, crearExpediente(d).hash)
})

test('cambia el hash si cambia el anterior', () => {
  assert.notEqual(crearExpediente(datos('x')).hash, crearExpediente(datos('x'), 'a'.repeat(64)).hash)
})

test('lleva el checkout_hash del carrito y la versión de core', () => {
  const e = crearExpediente(datos('x'))
  assert.equal(e.checkout_hash, hashCarrito(datos('x').carrito))
  assert.match(e.version_core, /^\d+\.\d+\.\d+$/)
})

test('no guarda el email en claro', () => {
  const e = crearExpediente(datos('x'))
  assert.ok(!JSON.stringify(e).includes('alguien@example.com'))
})

test('verificarCadena acepta una cadena intacta', () => {
  assert.deepEqual(verificarCadena(cadena(4)), { ok: true })
  assert.deepEqual(verificarCadena([]), { ok: true })
})

test('verificarCadena detecta un expediente manipulado', () => {
  const c = cadena(4)
  c[2] = { ...c[2], decision: { ...c[2].decision, decision: 'aprobado' } }
  assert.deepEqual(verificarCadena(c), { ok: false, indice: 2 })
})

test('verificarCadena detecta un expediente borrado', () => {
  const c = cadena(4)
  c.splice(1, 1)
  assert.deepEqual(verificarCadena(c), { ok: false, indice: 1 })
})

test('verificarCadena detecta un hash rehecho sin rehacer los siguientes', () => {
  const c = cadena(3)
  const { hash: _h, anterior_hash, version_core: _v, checkout_hash: _c, ...resto } = c[1]
  c[1] = crearExpediente({ ...resto, pedido_id: 'p-falso' }, anterior_hash ?? undefined)
  assert.deepEqual(verificarCadena(c), { ok: false, indice: 2 })
})
