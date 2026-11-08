import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clasificar, verificarMandato, decidir, crearExpediente, verificarCadena, POLITICA_POR_DEFECTO } from '../src/index.ts'
import type { Carrito, Decision, Expediente, Motivo, Señales } from '../src/index.ts'
import { CARRITO_DEMO, EMISORES_CONFIANZA_DEMO, crearMandatosDemo } from '../src/demo-mandatos.ts'
import { AHORA_MS } from './ayuda.ts'

const NAVEGADOR = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1'
const CHATGPT = 'Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)'
const firmado: Partial<Señales> = { userAgent: 'open2agents-demo-agent/1.0', firma: { valida: true, operador: 'open2agents', keyid: 'demo' } }

function checkout(señales: Partial<Señales>, token: string | null, usados: Set<string>, carrito: Carrito = CARRITO_DEMO) {
  const c = clasificar({ ruta: '/api/checkout', peticionesUltimoMinuto: 4, ...señales })
  const v = token === null ? null : verificarMandato(token, AHORA_MS, EMISORES_CONFIANZA_DEMO, usados)
  const mandato = v === null ? null : v.ok ? v.mandato : { motivo: v.motivo }
  const d = decidir(c, carrito, mandato, POLITICA_POR_DEFECTO)
  if (d.decision === 'aprobado' && v?.ok) usados.add(v.mandato.jti)
  return { c, mandato, d }
}

const espera = (d: Decision, decision: Decision['decision'], motivos: Motivo[]) => assert.deepEqual([d.decision, d.motivos], [decision, motivos])

test('las escenas de la demo, de punta a punta, con sus mandatos de demo', async () => {
  const m = await crearMandatosDemo(AHORA_MS)
  const usados = new Set<string>()
  const expedientes: Expediente[] = []
  const apuntar = (r: ReturnType<typeof checkout>) => expedientes.push(crearExpediente({ clasificacion: r.c, carrito: CARRITO_DEMO, mandato: r.mandato, decision: r.d }, expedientes.at(-1)?.hash))

  const humano = checkout({ userAgent: NAVEGADOR }, null, usados)
  espera(humano.d, 'humano', [])

  const directo = checkout(firmado, m.valido, usados)
  espera(directo.d, 'aprobado', [])
  apuntar(directo)

  espera(checkout(firmado, m.valido, usados).d, 'pide_permiso', ['mandato_usado'])
  espera(checkout(firmado, m.fuera_de_importe, usados).d, 'pide_permiso', ['fuera_de_mandato:importe'])
  espera(checkout(firmado, m.fuera_de_linea, usados).d, 'pide_permiso', ['fuera_de_mandato:linea'])
  espera(checkout(firmado, m.caducado, usados).d, 'pide_permiso', ['mandato_caducado'])
  espera(checkout(firmado, m.autofirmado, usados).d, 'pide_permiso', ['emisor_no_confiable'])

  const sinPermiso = checkout({ userAgent: CHATGPT }, null, usados)
  espera(sinPermiso.d, 'pide_permiso', ['sin_mandato'])
  apuntar(sinPermiso)

  const tras = checkout({ userAgent: CHATGPT }, m.cerrado, usados)
  espera(tras.d, 'aprobado', [])
  apuntar(tras)
  espera(checkout({ userAgent: CHATGPT }, m.cerrado, usados).d, 'pide_permiso', ['mandato_usado'])

  const otroCarrito = { ...CARRITO_DEMO, total: CARRITO_DEMO.total + 100, items: [...CARRITO_DEMO.items, { variante_id: 'calcetines', titulo: 'Calcetines', cantidad: 1, precio: 100 }] }
  const m2 = await crearMandatosDemo(AHORA_MS)
  espera(checkout({ userAgent: CHATGPT }, m2.cerrado, usados, otroCarrito).d, 'pide_permiso', ['fuera_de_mandato:linea'])

  espera(checkout({ userAgent: CHATGPT, firma: { valida: false, operador: 'OpenAI' } }, null, usados).d, 'pide_permiso', ['sin_mandato'])

  const scraper = checkout({ userAgent: 'python-requests/2.32', ruta: '/wp-login.php', peticionesUltimoMinuto: 600 }, null, usados)
  espera(scraper.d, 'bloqueado', ['regla:scraper'])
  apuntar(scraper)

  assert.deepEqual(verificarCadena(expedientes), { ok: true })
})
