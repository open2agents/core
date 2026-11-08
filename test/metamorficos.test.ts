import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clasificar, decidir, habriaSido } from '../src/index.ts'
import type { Carrito, Item, MandatoVerificado, Politica, Regla } from '../src/index.ts'
import { agenteFirmado, proteger } from './ayuda.ts'

const VUELTAS = Number(process.env.O2A_VUELTAS ?? 2000)
const DESPLAZAMIENTO = Number(process.env.O2A_SEMILLA ?? 0)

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
  const barajar = <T>(xs: T[]): T[] => {
    const out = [...xs]
    for (let i = out.length - 1; i > 0; i--) { const j = entero(0, i); [out[i], out[j]] = [out[j], out[i]] }
    return out
  }
  return { azar, entero, uno, barajar }
}
type G = ReturnType<typeof generador>

const VARIANTES = ['a', 'b', 'c', 'd', 'e']
const sumar = (items: Item[]) => items.reduce((x, i) => x + i.cantidad * i.precio, 0)
const conItems = (c: Carrito, items: Item[]): Carrito => ({ ...c, items, total: sumar(items) })

function caso(g: G) {
  const items: Item[] = Array.from({ length: g.entero(1, 4) }, () => ({ variante_id: g.uno(VARIANTES), titulo: 't', cantidad: g.entero(1, 3), precio: g.entero(100, 5000) }))
  const carrito: Carrito = { id: 'c', tienda: 'tienda.demo', moneda: 'EUR', items, total: sumar(items) }
  const lineas = Array.from({ length: g.entero(1, 4) }, (_, i) => ({
    id: `l${i}`,
    aceptables: g.barajar(VARIANTES).slice(0, g.entero(1, 3)).map((id) => ({ id, titulo: id })),
    cantidad: g.entero(1, 6),
  }))
  const mandato: MandatoVerificado = {
    tipo: 'abierto', emisor: 'e', tiendas: ['tienda.demo'], lineas,
    ...(g.azar() < 0.7 ? { max_total: { importe: g.entero(0, 25000), moneda: 'EUR' } } : {}),
    exp: 4102444800, jti: 'j', token: 't',
  }
  return { carrito, mandato }
}

const d = (c: Carrito, m: MandatoVerificado, p: Politica = proteger) => decidir(agenteFirmado, c, m, p)
const aprobado = (c: Carrito, m: MandatoVerificado, p?: Politica) => d(c, m, p).decision === 'aprobado'

function propiedad(nombre: string, semilla: number, f: (g: G, x: ReturnType<typeof caso>) => void) {
  test(`metamórfico: ${nombre}`, () => {
    const g = generador(semilla + DESPLAZAMIENTO)
    let aprobados = 0
    for (let i = 0; i < VUELTAS; i++) {
      const x = caso(g)
      if (aprobado(x.carrito, x.mandato)) aprobados++
      f(g, x)
    }
    assert.ok(aprobados > VUELTAS * 0.05, `muy pocos aprobados (${aprobados}) para que la propiedad diga algo`)
  })
}

propiedad('barajar los ítems no cambia nada', 1, (g, { carrito, mandato }) => {
  assert.deepEqual(d(conItems(carrito, g.barajar(carrito.items)), mandato), d(carrito, mandato))
})

propiedad('partir un ítem en dos de la misma variante no cambia la decisión', 2, (g, { carrito, mandato }) => {
  const i = g.entero(0, carrito.items.length - 1)
  const it = carrito.items[i]
  if (it.cantidad < 2) return
  const k = g.entero(1, it.cantidad - 1)
  const partido = [...carrito.items.slice(0, i), { ...it, cantidad: k }, { ...it, cantidad: it.cantidad - k }, ...carrito.items.slice(i + 1)]
  assert.equal(d(conItems(carrito, partido), mandato).decision, d(carrito, mandato).decision)
})

propiedad('juntar ítems de la misma variante no cambia la decisión', 3, (_g, { carrito, mandato }) => {
  const porVariante = new Map<string, Item>()
  for (const it of carrito.items) {
    const previo = porVariante.get(it.variante_id)
    if (previo && previo.precio !== it.precio) return
    porVariante.set(it.variante_id, previo ? { ...previo, cantidad: previo.cantidad + it.cantidad } : it)
  }
  assert.equal(d(conItems(carrito, [...porVariante.values()]), mandato).decision, d(carrito, mandato).decision)
})

propiedad('subir max_total o quitarlo nunca quita un aprobado', 4, (g, { carrito, mandato }) => {
  if (!aprobado(carrito, mandato)) return
  const mas = mandato.max_total ? { ...mandato, max_total: { ...mandato.max_total, importe: mandato.max_total.importe + g.entero(0, 10000) } } : mandato
  assert.ok(aprobado(carrito, mas))
  assert.ok(aprobado(carrito, { ...mandato, max_total: undefined }))
})

propiedad('bajar max_total nunca da un aprobado nuevo', 5, (g, { carrito, mandato }) => {
  if (aprobado(carrito, mandato) || !mandato.max_total) return
  assert.ok(!aprobado(carrito, { ...mandato, max_total: { ...mandato.max_total, importe: Math.max(0, mandato.max_total.importe - g.entero(0, 10000)) } }))
})

propiedad('ensanchar el mandato (más líneas, más aceptables, más cantidad) nunca quita un aprobado', 6, (g, { carrito, mandato }) => {
  if (!aprobado(carrito, mandato)) return
  const lineas = mandato.lineas!
  const masLineas = { ...mandato, lineas: [...lineas, { id: 'extra', aceptables: [{ id: g.uno(VARIANTES), titulo: 'x' }], cantidad: g.entero(1, 5) }] }
  const masAceptables = { ...mandato, lineas: lineas.map((l) => ({ ...l, aceptables: [...l.aceptables, { id: g.uno(VARIANTES), titulo: 'x' }] })) }
  const masCantidad = { ...mandato, lineas: lineas.map((l) => ({ ...l, cantidad: l.cantidad + g.entero(0, 3) })) }
  const masTiendas = { ...mandato, tiendas: [...mandato.tiendas!, 'otra.tienda'] }
  for (const m of [masLineas, masAceptables, masCantidad, masTiendas]) assert.ok(aprobado(carrito, m), JSON.stringify({ carrito, m }))
})

propiedad('estrechar el mandato nunca da un aprobado nuevo', 7, (g, { carrito, mandato }) => {
  if (aprobado(carrito, mandato)) return
  const lineas = mandato.lineas!
  const menosCantidad = { ...mandato, lineas: lineas.map((l) => ({ ...l, cantidad: Math.max(1, l.cantidad - g.entero(0, 2)) })) }
  const menosLineas = { ...mandato, lineas: lineas.slice(0, -1) }
  for (const m of [menosCantidad, menosLineas]) assert.ok(!aprobado(carrito, m))
})

propiedad('comprar menos nunca quita un aprobado', 8, (g, { carrito, mandato }) => {
  if (!aprobado(carrito, mandato) || carrito.items.length < 2) return
  const fuera = g.entero(0, carrito.items.length - 1)
  const quitado = carrito.items.filter((_, i) => i !== fuera)
  assert.ok(aprobado(conItems(carrito, quitado), mandato))
  const menos = carrito.items.map((it) => ({ ...it, cantidad: Math.max(1, it.cantidad - 1) }))
  assert.ok(aprobado(conItems(carrito, menos), mandato))
})

propiedad('comprar más nunca da un aprobado nuevo', 9, (g, { carrito, mandato }) => {
  if (aprobado(carrito, mandato)) return
  const extra = { variante_id: g.uno(VARIANTES), titulo: 't', cantidad: g.entero(1, 3), precio: g.entero(0, 5000) }
  assert.ok(!aprobado(conItems(carrito, [...carrito.items, extra]), mandato))
})

propiedad('encender una regla más nunca da un aprobado nuevo', 10, (g, { carrito, mandato }) => {
  const regla: Regla = { id: 'r', activa: true, cuando: g.uno([{ total_mayor_que: g.entero(0, 20000) }, { unidades_mismo_sku_mayor_que: g.entero(0, 3) }]), entonces: g.uno(['confirmar', 'bloquear'] as const) }
  if (!aprobado(carrito, mandato)) assert.ok(!aprobado(carrito, mandato, { ...proteger, reglas: [regla] }))
})

propiedad('observar deja pasar y habriaSido dice lo que haría proteger', 11, (_g, { carrito, mandato }) => {
  const enProteger = d(carrito, mandato)
  const enObservar = d(carrito, mandato, { ...proteger, modo: 'observar' })
  assert.equal(enObservar.decision, 'aprobado')
  assert.equal(habriaSido(enObservar), enProteger.decision)
  assert.deepEqual(enObservar.motivos.slice(0, -1), enProteger.motivos)
})

propiedad('la tienda con mayúsculas, esquema o barra final decide lo mismo', 12, (g, { carrito, mandato }) => {
  const tienda = g.uno(['TIENDA.DEMO', 'https://tienda.demo/', 'tienda.demo//', 'Tienda.Demo'])
  assert.deepEqual(d({ ...carrito, tienda }, mandato), d(carrito, mandato))
})

propiedad('la cantidad aprobada nunca pasa de lo que suman las líneas que aceptan cada variante', 13, (_g, { carrito, mandato }) => {
  if (!aprobado(carrito, mandato)) return
  const lineas = mandato.lineas!
  const unidades = new Map<string, number>()
  for (const it of carrito.items) unidades.set(it.variante_id, (unidades.get(it.variante_id) ?? 0) + it.cantidad)
  for (const [v, n] of unidades) {
    const tope = lineas.filter((l) => l.aceptables.some((a) => a.id === v)).reduce((x, l) => x + l.cantidad, 0)
    assert.ok(n <= tope, `${v}: ${n} > ${tope}`)
  }
  const subconjuntos = 1 << unidades.size
  const vs = [...unidades.keys()]
  for (let m = 1; m < subconjuntos; m++) {
    const elegidas = vs.filter((_, i) => m & (1 << i))
    const pedidas = elegidas.reduce((x, v) => x + unidades.get(v)!, 0)
    const capacidad = lineas.filter((l) => l.aceptables.some((a) => elegidas.includes(a.id))).reduce((x, l) => x + l.cantidad, 0)
    assert.ok(pedidas <= capacidad, `Hall: ${elegidas} piden ${pedidas} y sus líneas dan ${capacidad}`)
  }
})

const ATAQUES = ['/wp-login.php', '/.env', '/.git/config', '/phpmyadmin/', '/xmlrpc.php', '/wp-admin/', '/backup.sql']
const NORMAL = { userAgent: 'Mozilla/5.0 Safari/605', peticionesUltimoMinuto: 1 }

test('metamórfico: cualquier disfraz de una ruta de ataque sigue siendo de ataque', () => {
  const g = generador(14 + DESPLAZAMIENTO)
  const codificar = (ch: string) => `%${ch.charCodeAt(0).toString(16).padStart(2, '0')}`
  for (let i = 0; i < VUELTAS; i++) {
    let ruta = g.uno(ATAQUES)
    for (let paso = g.entero(1, 4); paso > 0; paso--) {
      const k = g.entero(1, ruta.length - 1)
      ruta = g.uno([
        () => ruta.slice(0, k) + ruta[k].toUpperCase() + ruta.slice(k + 1),
        () => (ruta[k] === '/' ? ruta : ruta.slice(0, k) + codificar(ruta[k]) + ruta.slice(k + 1)),
        () => `${ruta}?${g.uno(['a=1', 'redirect=/', ''])}`,
        () => `/${ruta}`,
        () => `/tienda/es${ruta}`,
        () => ruta.replace(/%/g, '%25'),
      ])()
    }
    assert.equal(clasificar({ ...NORMAL, ruta }).tipo, 'scraper', ruta)
  }
})

test('metamórfico: rutas de tienda al estilo Shopify, con idiomas y slugs Unicode, nunca son de ataque', () => {
  const g = generador(15 + DESPLAZAMIENTO)
  const slugs = ['sudadera-negra', 'camiseta-básica', 'pantalón-cargo', 'gorra', 'env-tee', 'git-hoodie', 'php-shirt', 'admin-bag', 'wp-style', 'sql-socks', 'old-school', 'bak-pack', 'pma-cap', 'zapatillas-日本', 'çorap', 'ελληνικά', 'oferta%20verano', '2026']
  const plantillas = [
    (s: string) => `/products/${s}`, (s: string) => `/collections/${s}`, (s: string) => `/collections/${s}/products/${s}`,
    (s: string) => `/es/products/${s}`, (s: string) => `/en-gb/collections/${s}`, (s: string) => `/pages/${s}`, (s: string) => `/blogs/news/${s}`,
    (s: string) => `/products/${s}?variant=123&utm_source=${s}`, (s: string) => `/search?q=${s}`, (s: string) => `/cart/add?id=${s}`,
    (s: string) => `/products/${encodeURIComponent(s)}`, (s: string) => `/cdn/shop/files/${s}.jpg?v=1`, (s: string) => `/account/login?return_url=/products/${s}`,
  ]
  for (let i = 0; i < VUELTAS; i++) {
    const ruta = g.uno(plantillas)(g.uno(slugs))
    assert.equal(clasificar({ ...NORMAL, ruta }).tipo, 'humano', ruta)
  }
})
