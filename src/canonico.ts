import { createHash } from 'node:crypto'

export const VERSION_CORE = '0.1.0'

type Modo = 'json' | 'exacto'
type Marco = { valor: object; claves: string[] | null; i: number; partes: string[] }
const CONTENEDOR = Symbol('contenedor')

function hoja(v: unknown, modo: Modo): string | undefined | typeof CONTENEDOR {
  if (v === null) return 'null'
  if (typeof v === 'number') return Number.isFinite(v) ? JSON.stringify(v) : modo === 'json' ? 'null' : String(v)
  if (typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v)
  if (typeof v === 'bigint') return modo === 'json' ? JSON.stringify(String(v)) : `${v}n`
  return typeof v === 'object' ? CONTENEDOR : undefined
}

const comoJson = (v: unknown, clave: string): unknown =>
  v !== null && typeof v === 'object' && typeof (v as { toJSON?: unknown }).toJSON === 'function' ? (v as { toJSON: (k: string) => unknown }).toJSON(clave) : v

function serializar(entrada: unknown, modo: Modo): string | undefined {
  const raiz = comoJson(entrada, '')
  const primera = hoja(raiz, modo)
  if (primera !== CONTENEDOR) return primera
  const enCamino = new Set<object>()
  const abrir = (v: object): Marco => {
    if (enCamino.has(v)) throw new TypeError('estructura circular')
    enCamino.add(v)
    return { valor: v, claves: Array.isArray(v) ? null : Object.keys(v).sort(), i: 0, partes: [] }
  }
  const poner = (m: Marco, clave: string | null, s: string | undefined) => {
    if (m.claves === null) m.partes.push(s ?? (modo === 'json' ? 'null' : 'undefined'))
    else if (s !== undefined) m.partes.push(`${JSON.stringify(clave)}:${s}`)
  }
  const pila: Marco[] = [abrir(raiz as object)]
  for (;;) {
    const m = pila[pila.length - 1]
    const total = m.claves === null ? (m.valor as unknown[]).length : m.claves.length
    if (m.i < total) {
      const clave = m.claves === null ? null : m.claves[m.i]
      const v = comoJson(clave === null ? (m.valor as unknown[])[m.i] : (m.valor as Record<string, unknown>)[clave], clave ?? String(m.i))
      m.i++
      const h = hoja(v, modo)
      if (h === CONTENEDOR) pila.push(abrir(v as object))
      else poner(m, clave, h)
      continue
    }
    enCamino.delete(m.valor)
    pila.pop()
    const s = m.claves === null ? `[${m.partes.join(',')}]` : `{${m.partes.join(',')}}`
    if (pila.length === 0) return s
    const padre = pila[pila.length - 1]
    poner(padre, padre.claves === null ? null : padre.claves[padre.i - 1], s)
  }
}

export const canonico = (v: unknown): string => serializar(v, 'json') ?? 'null'

export const canonicoExacto = (v: unknown): string => serializar(v, 'exacto') ?? 'undefined'

export const sha256Hex = (texto: string): string => createHash('sha256').update(texto, 'utf8').digest('hex')

export const sha256B64url = (texto: string): string => createHash('sha256').update(texto, 'utf8').digest('base64url')

export const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
