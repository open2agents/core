import { VERSION_CORE, canonico, canonicoExacto, esObjeto, sha256Hex } from './canonico.ts'
import type { Carrito, Clasificacion, Decision, LineaMandato, MandatoVerificado, Motivo, Politica, Regla } from './tipos.ts'

export const MAX_ITEMS = 200
export const MAX_UNIDADES = 10000
const MAX_LINEAS = 100
const MAX_ATRIBUTOS = 100

const primitivo = (v: unknown) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))
const atributosValidos = (a: unknown) =>
  a === undefined || (esObjeto(a) && Object.keys(a).length <= MAX_ATRIBUTOS && Object.values(a).every(primitivo))

export const REGLA_NO_DEVOLVIBLE: Regla = { id: 'no_devolvible', activa: true, cuando: { atributo: { clave: 'devolvible', valor: false } }, entonces: 'confirmar' }

const congelar = <T>(v: T): T => {
  if (v && typeof v === 'object') for (const x of Object.values(v)) congelar(x)
  return Object.freeze(v)
}

export const POLITICA_POR_DEFECTO: Politica = congelar({
  modo: 'proteger',
  scrapers: 'bloquear',
  reglas: [
    REGLA_NO_DEVOLVIBLE,
    { id: 'total_alto', activa: false, cuando: { total_mayor_que: 50000 }, entonces: 'confirmar' },
    { id: 'muchas_unidades', activa: false, cuando: { unidades_mismo_sku_mayor_que: 3 }, entonces: 'confirmar' },
    { id: 'primera_compra', activa: false, cuando: { primera_compra_del_dueno: true }, entonces: 'confirmar' },
  ],
})

const MARCA_OBSERVAR = 'regla:observar:'
const IDS_RESERVADOS = new Set(['scraper', 'scraper_reto', 'scraper_limitar', 'carrito_invalido', 'error_interno'])
const idReservado = (id: string) => IDS_RESERVADOS.has(id.trim().toLowerCase()) || id.trim().toLowerCase().startsWith('observar:')
const MOTIVOS_DE_VERIFICACION = new Set<string>(['sin_mandato', 'emisor_no_confiable', 'mandato_caducado', 'mandato_usado'])
const DECISIONES = new Set<string>(['humano', 'aprobado', 'pide_permiso', 'bloqueado'])

type Real = Pick<Decision, 'decision' | 'motivos'>
type Analisis = { valido: boolean; importe: number; porVariante: Map<string, number> }

export function hashCarrito(carrito: Carrito): string {
  const { email: _email, ...resto } = carrito
  return sha256Hex(canonico(resto))
}

function versionReglas(politica: Politica): string {
  try {
    return `core@${VERSION_CORE}+${sha256Hex(canonicoExacto(politica)).slice(0, 12)}`
  } catch {
    return `core@${VERSION_CORE}+invalida`
  }
}

const unidadesValidas = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1 && (n as number) <= MAX_UNIDADES
const precioValido = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0

function analizar(carrito: Carrito): Analisis {
  const todos = Array.isArray(carrito?.items) ? carrito.items : []
  const items = todos.slice(0, MAX_ITEMS)
  const porVariante = new Map<string, number>()
  let suma = 0
  let valido = esObjeto(carrito) && todos.length >= 1 && todos.length <= MAX_ITEMS && carrito.moneda === 'EUR' && typeof carrito.tienda === 'string'
  for (const it of items) {
    const id = typeof it?.variante_id === 'string' ? it.variante_id : ''
    const ok = id !== '' && unidadesValidas(it.cantidad) && precioValido(it.precio) && atributosValidos(it.atributos)
    valido &&= ok
    suma += ok ? it.cantidad * it.precio : Infinity
    porVariante.set(id, (porVariante.get(id) ?? 0) + (ok ? it.cantidad : 0))
  }
  const declarado = typeof carrito?.total === 'number' && Number.isFinite(carrito.total) ? carrito.total : Infinity
  valido &&= Number.isSafeInteger(suma) && declarado === suma
  return { valido, importe: Math.max(suma, declarado), porVariante }
}

// Con y sin www es la misma tienda (como en la aduana: una firma para www.tienda.com vale en tienda.com).
export const normalizarTienda = (t: unknown): string => String(t ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '').replace(/^www\./, '')

function tiendaCubierta(m: MandatoVerificado, carrito: Carrito): boolean {
  if (m.tiendas === undefined) return m.tipo === 'cerrado'
  return Array.isArray(m.tiendas) && m.tiendas.some((t) => normalizarTienda(t) === normalizarTienda(carrito?.tienda))
}

function caminoAumentante(cap: number[][], s: number, t: number): number[] | null {
  const previo = new Array<number>(cap.length).fill(-1)
  previo[s] = s
  const cola = [s]
  for (let i = 0; i < cola.length && previo[t] === -1; i++) {
    const u = cola[i]
    for (let w = 0; w < cap.length; w++) if (previo[w] === -1 && cap[u][w] > 0) { previo[w] = u; cola.push(w) }
  }
  return previo[t] === -1 ? null : previo
}

export function flujoMaximo(cantidades: number[], capacidades: number[], acepta: boolean[][]): number {
  const V = cantidades.length
  const n = V + capacidades.length + 2
  const s = n - 2
  const t = n - 1
  const cap = Array.from({ length: n }, () => new Array<number>(n).fill(0))
  cantidades.forEach((q, v) => { cap[s][v] = q; acepta[v].forEach((ok, l) => { if (ok) cap[v][V + l] = Infinity }) })
  capacidades.forEach((k, l) => { cap[V + l][t] = k })
  let total = 0
  for (let previo = caminoAumentante(cap, s, t); previo; previo = caminoAumentante(cap, s, t)) {
    let paso = Infinity
    for (let w = t; w !== s; w = previo[w]) paso = Math.min(paso, cap[previo[w]][w])
    for (let w = t; w !== s; w = previo[w]) { cap[previo[w]][w] -= paso; cap[w][previo[w]] += paso }
    total += paso
  }
  return total
}

function lineasCubiertas(m: MandatoVerificado, a: Analisis): 'ok' | 'linea' | 'cantidad' {
  if (m.lineas === undefined) return m.tipo === 'cerrado' ? 'ok' : 'linea'
  const lineas: LineaMandato[] = Array.isArray(m.lineas) ? m.lineas.slice(0, MAX_LINEAS).filter(esObjeto) : []
  const variantes = [...a.porVariante.keys()]
  const ids = lineas.map((l) => new Set(Array.isArray(l.aceptables) ? l.aceptables.slice(0, MAX_LINEAS).map((x) => x?.id) : []))
  const acepta = variantes.map((v) => ids.map((s) => s.has(v)))
  if (acepta.some((fila) => !fila.includes(true))) return 'linea'
  const capacidades = lineas.map((l) => (unidadesValidas(l.cantidad) ? l.cantidad : 0))
  const cantidades = variantes.map((v) => a.porVariante.get(v) ?? 0)
  const pedidas = cantidades.reduce((x, y) => x + y, 0)
  return flujoMaximo(cantidades, capacidades, acepta) === pedidas ? 'ok' : 'cantidad'
}

function importeCubierto(m: MandatoVerificado, carrito: Carrito, a: Analisis): boolean {
  if (m.max_total === undefined) return true
  const { importe, moneda } = esObjeto(m.max_total) ? m.max_total : { importe: NaN, moneda: '' }
  return moneda === carrito?.moneda && Number.isFinite(importe) && a.importe <= importe
}

const esVerificado = (m: unknown): m is MandatoVerificado => esObjeto(m) && !('motivo' in m) && (m.tipo === 'abierto' || m.tipo === 'cerrado')

function motivosDelMandato(mandato: MandatoVerificado | { motivo: Motivo } | null, carrito: Carrito, a: Analisis): Motivo[] {
  if (!esVerificado(mandato)) {
    const motivo = esObjeto(mandato) ? mandato.motivo : undefined
    return [typeof motivo === 'string' && MOTIVOS_DE_VERIFICACION.has(motivo) ? motivo as Motivo : 'sin_mandato']
  }
  const out: Motivo[] = []
  if (!tiendaCubierta(mandato, carrito)) out.push('fuera_de_mandato:tienda')
  const lineas = lineasCubiertas(mandato, a)
  const hashOk = mandato.tipo !== 'cerrado' || mandato.checkout_hash === hashCarrito(carrito)
  if (lineas === 'linea' || !hashOk) out.push('fuera_de_mandato:linea')
  else if (lineas === 'cantidad') out.push('fuera_de_mandato:cantidad')
  if (!importeCubierto(mandato, carrito, a)) out.push('fuera_de_mandato:importe')
  return out
}

const VERDADEROS = new Set(['true', '1', 'si', 'sí', 'yes'])
const FALSOS = new Set(['false', '0', 'no'])

function comoBooleano(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v
  if (v === 0 || v === 1) return v === 1
  if (typeof v !== 'string') return undefined
  const t = v.trim().toLowerCase()
  return VERDADEROS.has(t) ? true : FALSOS.has(t) ? false : undefined
}

function igualAtributo(valor: unknown, esperado: unknown): boolean {
  if (valor === esperado) return true
  const booleano = typeof esperado === 'boolean' ? esperado : comoBooleano(esperado)
  if (booleano !== undefined && comoBooleano(valor) !== undefined) return comoBooleano(valor) === booleano
  if (typeof esperado === 'boolean') return false
  return typeof esperado === 'string' && typeof valor === 'string' && valor.trim().toLowerCase() === esperado.trim().toLowerCase()
}

const clave = (k: string) => k.trim().toLowerCase()

function tieneAtributo(atributos: unknown, nombre: string, valor: unknown): boolean {
  if (!esObjeto(atributos)) return false
  return Object.keys(atributos).slice(0, MAX_ATRIBUTOS).some((k) => clave(k) === clave(nombre) && igualAtributo(atributos[k], valor))
}

function seCumple(cuando: Regla['cuando'], carrito: Carrito, a: Analisis): boolean {
  if (!esObjeto(cuando)) return false
  const condiciones: boolean[] = []
  if (typeof cuando.total_mayor_que === 'number') condiciones.push(a.importe > cuando.total_mayor_que)
  if (cuando.primera_compra_del_dueno === true) condiciones.push(true)
  if (typeof cuando.unidades_mismo_sku_mayor_que === 'number') condiciones.push(Math.max(0, ...a.porVariante.values()) > cuando.unidades_mismo_sku_mayor_que)
  if (esObjeto(cuando.atributo) && typeof cuando.atributo.clave === 'string') {
    const { clave: nombre, valor } = cuando.atributo
    const items = Array.isArray(carrito?.items) ? carrito.items.slice(0, MAX_ITEMS) : []
    condiciones.push(items.some((it) => tieneAtributo(it?.atributos, nombre, valor)))
  }
  return condiciones.length > 0 && condiciones.every(Boolean)
}

function aplicarReglas(politica: Politica, carrito: Carrito, a: Analisis): { motivos: Motivo[]; bloquea: boolean } {
  const motivos: Motivo[] = []
  let bloquea = false
  for (const r of politica.reglas) {
    if (!esObjeto(r) || r.activa !== true || typeof r.id !== 'string' || r.id === '' || idReservado(r.id)) continue
    if (!seCumple(r.cuando, carrito, a)) continue
    motivos.push(`regla:${r.id}`)
    bloquea ||= r.entonces === 'bloquear'
  }
  return { motivos, bloquea }
}

function decidirScraper(c: Clasificacion, mandato: unknown, politica: Politica): Real | null {
  const trato = politica.scrapers
  if (trato === 'dejar') return null
  if (c.confianza === 'alta') return trato === 'bloquear' ? { decision: 'bloqueado', motivos: ['regla:scraper'] } : { decision: 'pide_permiso', motivos: ['regla:scraper_limitar'] }
  if (esVerificado(mandato)) return null
  return { decision: 'pide_permiso', motivos: [trato === 'limitar' ? 'regla:scraper_limitar' : 'regla:scraper_reto'] }
}

function decidirEnSerio(c: Clasificacion, carrito: Carrito, mandato: MandatoVerificado | { motivo: Motivo } | null, politica: Politica): Real {
  if (c?.tipo === 'humano') return { decision: 'humano', motivos: [] }
  if (c?.tipo === 'scraper') {
    const r = decidirScraper(c, mandato, politica)
    if (r) return r
  }
  const a = analizar(carrito)
  const reglas = aplicarReglas(politica, carrito, a)
  const motivos = [...new Set<Motivo>([
    ...motivosDelMandato(mandato, carrito, a),
    ...(a.valido ? [] : ['regla:carrito_invalido' as const]),
    ...reglas.motivos,
  ])]
  const scraperDudoso = c?.tipo === 'scraper' && c.confianza !== 'alta'
  if (reglas.bloquea && !scraperDudoso) return { decision: 'bloqueado', motivos }
  return { decision: motivos.length ? 'pide_permiso' : 'aprobado', motivos }
}

function enModo(real: Real, politica: Politica): Real {
  if (politica.modo !== 'observar' || real.decision === 'humano') return real
  return { decision: 'aprobado', motivos: [...real.motivos, `${MARCA_OBSERVAR}${real.decision}`] }
}

export function politicaEfectiva(p: Politica): Politica {
  return {
    modo: p?.modo === 'observar' ? 'observar' : 'proteger',
    scrapers: p?.scrapers === 'limitar' || p?.scrapers === 'dejar' ? p.scrapers : 'bloquear',
    reglas: Array.isArray(p?.reglas) ? p.reglas : POLITICA_POR_DEFECTO.reglas,
  }
}

export function decidir(c: Clasificacion, carrito: Carrito, mandato: MandatoVerificado | { motivo: Motivo } | null, politica: Politica): Decision {
  try {
    const p = politicaEfectiva(politica)
    return { ...enModo(decidirEnSerio(c, carrito, mandato, p), p), version_reglas: versionReglas(p) }
  } catch {
    return { decision: 'pide_permiso', motivos: ['regla:error_interno'], version_reglas: `core@${VERSION_CORE}+invalida` }
  }
}

export function habriaSido(d: Decision): Decision['decision'] {
  const marca = d.motivos.findLast((m) => m.startsWith(MARCA_OBSERVAR))?.slice(MARCA_OBSERVAR.length)
  return marca && DECISIONES.has(marca) ? (marca as Decision['decision']) : d.decision
}
