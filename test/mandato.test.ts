import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emitirMandato, verificarMandato, idEmisor, hashCarrito } from '../src/index.ts'
import type { MandatoVerificado } from '../src/index.ts'
import { CLAVES_DEMO, EMISOR_DEMO, EMISORES_CONFIANZA_DEMO, CARRITO_DEMO, crearMandatosDemo } from '../src/demo-mandatos.ts'
import { AHORA_MS, AHORA_S, firmarCrudo } from './ayuda.ts'

const datosAbierto: Omit<MandatoVerificado, 'token' | 'jti'> = {
  tipo: 'abierto',
  emisor: EMISOR_DEMO,
  tiendas: ['tienda.demo'],
  lineas: [{ id: 'l1', aceptables: [{ id: 'v-sudadera-negra-m', titulo: 'Sudadera negra M' }], cantidad: 1 }],
  max_total: { importe: 10000, moneda: 'EUR' },
  exp: AHORA_S + 3600,
}

const verificar = (token: string, usados = new Set<string>()) => verificarMandato(token, AHORA_MS, EMISORES_CONFIANZA_DEMO, usados)

test('emitir y verificar un mandato abierto devuelve sus datos', async () => {
  const token = await emitirMandato(datosAbierto, CLAVES_DEMO.emisor)
  const r = verificar(token)
  assert.ok(r.ok, JSON.stringify(r))
  const { jti, token: t, ...resto } = r.mandato
  assert.deepEqual(resto, datosAbierto)
  assert.equal(t, token)
  assert.match(jti, /^[0-9a-f-]{36}$/)
})

test('emitirMandato pone un jti distinto en cada mandato', async () => {
  const a = verificar(await emitirMandato(datosAbierto, CLAVES_DEMO.emisor))
  const b = verificar(await emitirMandato(datosAbierto, CLAVES_DEMO.emisor))
  assert.ok(a.ok && b.ok)
  assert.notEqual(a.mandato.jti, b.mandato.jti)
})

test('el cerrado lleva su checkout_hash', async () => {
  const token = await emitirMandato({ tipo: 'cerrado', emisor: EMISOR_DEMO, checkout_hash: hashCarrito(CARRITO_DEMO), exp: AHORA_S + 600 }, CLAVES_DEMO.emisor)
  const r = verificar(token)
  assert.ok(r.ok)
  assert.equal(r.mandato.tipo, 'cerrado')
  assert.equal(r.mandato.checkout_hash, hashCarrito(CARRITO_DEMO))
})

test('acepta ahora en milisegundos y en segundos', async () => {
  const token = await emitirMandato(datosAbierto, CLAVES_DEMO.emisor)
  assert.ok(verificarMandato(token, AHORA_MS, EMISORES_CONFIANZA_DEMO, new Set()).ok)
  assert.ok(verificarMandato(token, AHORA_S, EMISORES_CONFIANZA_DEMO, new Set()).ok)
})

test('autofirmado por una clave fuera de la lista: emisor_no_confiable', async () => {
  const token = await emitirMandato({ ...datosAbierto, emisor: 'agente-listo.example' }, CLAVES_DEMO.autofirmado)
  assert.deepEqual(verificar(token), { ok: false, motivo: 'emisor_no_confiable' })
})

test('iss de confianza firmado con otra clave: emisor_no_confiable', async () => {
  const token = await emitirMandato(datosAbierto, CLAVES_DEMO.autofirmado)
  assert.deepEqual(verificar(token), { ok: false, motivo: 'emisor_no_confiable' })
})

test('clave de confianza pero con otro iss: emisor_no_confiable', async () => {
  const token = await emitirMandato({ ...datosAbierto, emisor: 'otro.example' }, CLAVES_DEMO.emisor)
  assert.deepEqual(verificar(token), { ok: false, motivo: 'emisor_no_confiable' })
})

test('lista de confianza vacía: emisor_no_confiable', async () => {
  const token = await emitirMandato(datosAbierto, CLAVES_DEMO.emisor)
  assert.deepEqual(verificarMandato(token, AHORA_MS, [], new Set()), { ok: false, motivo: 'emisor_no_confiable' })
})

test('payload cambiado tras firmar: emisor_no_confiable', async () => {
  const token = await emitirMandato(datosAbierto, CLAVES_DEMO.emisor)
  const [h, p, s] = token.split('.')
  const carga = JSON.parse(Buffer.from(p, 'base64url').toString())
  carga.payment.amount_range.max = 999999
  const manipulado = [h, Buffer.from(JSON.stringify(carga)).toString('base64url'), s].join('.')
  assert.deepEqual(verificar(manipulado), { ok: false, motivo: 'emisor_no_confiable' })
})

test('caducado: mandato_caducado', async () => {
  const token = await emitirMandato({ ...datosAbierto, exp: AHORA_S - 1 }, CLAVES_DEMO.emisor)
  assert.deepEqual(verificar(token), { ok: false, motivo: 'mandato_caducado' })
})

test('caduca justo en exp', async () => {
  const token = await emitirMandato({ ...datosAbierto, exp: AHORA_S }, CLAVES_DEMO.emisor)
  assert.deepEqual(verificar(token), { ok: false, motivo: 'mandato_caducado' })
})

test('jti ya usado: mandato_usado', async () => {
  const token = await emitirMandato(datosAbierto, CLAVES_DEMO.emisor)
  const r = verificar(token)
  assert.ok(r.ok)
  assert.deepEqual(verificar(token, new Set([r.mandato.jti])), { ok: false, motivo: 'mandato_usado' })
})

test('verificarMandato no toca el conjunto de usados', async () => {
  const usados = new Set<string>()
  verificar(await emitirMandato(datosAbierto, CLAVES_DEMO.emisor), usados)
  assert.equal(usados.size, 0)
})

test('vct que no es de checkout: sin_mandato', async () => {
  const carga = { iss: EMISOR_DEMO, vct: 'mandate.payment.open.1', jti: 'j1', exp: AHORA_S + 60, checkout: { allowed_merchants: ['tienda.demo'], line_items: [] } }
  const token = await firmarCrudo({ alg: 'ES256', jwk: CLAVES_DEMO.emisor.publica }, carga, CLAVES_DEMO.emisor.privada)
  assert.deepEqual(verificar(token), { ok: false, motivo: 'sin_mandato' })
})

test('basura y vacío: sin_mandato', () => {
  for (const t of ['', 'hola', 'a.b.c', '...', 'a.b']) assert.deepEqual(verificar(t), { ok: false, motivo: 'sin_mandato' }, t)
})

test('idEmisor junta iss y huella de la clave pública', () => {
  const id = idEmisor(EMISOR_DEMO, CLAVES_DEMO.emisor.publica)
  assert.ok(id.startsWith(`${EMISOR_DEMO}#`))
  assert.deepEqual(EMISORES_CONFIANZA_DEMO, [id])
  assert.equal(idEmisor(EMISOR_DEMO, CLAVES_DEMO.emisor.privada), id)
})

test('los mandatos de demo salen como se espera', async () => {
  const m = await crearMandatosDemo(AHORA_MS)
  const ok = (t: string) => verificar(t)
  assert.ok(ok(m.valido).ok)
  assert.ok(ok(m.fuera_de_importe).ok)
  assert.ok(ok(m.fuera_de_linea).ok)
  assert.ok(ok(m.cerrado).ok)
  assert.deepEqual(ok(m.autofirmado), { ok: false, motivo: 'emisor_no_confiable' })
  assert.deepEqual(ok(m.caducado), { ok: false, motivo: 'mandato_caducado' })
})
