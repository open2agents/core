import { VERSION_CORE, canonico, sha256Hex } from './canonico.ts'
import { hashCarrito } from './decidir.ts'
import type { DatosExpediente, Expediente } from './tipos.ts'

const hashDe = (sinHash: Omit<Expediente, 'hash'>): string => sha256Hex(canonico(sinHash))

function soloDatos(e: DatosExpediente): DatosExpediente {
  const { email: _email, ...carrito } = e.carrito
  const { clasificacion, decision, mandato, aprobacion, pedido_id, firma, cotejo, agente_verificado_por } = e
  return {
    clasificacion,
    carrito,
    decision,
    ...(mandato !== undefined ? { mandato } : {}),
    ...(aprobacion !== undefined ? { aprobacion } : {}),
    ...(pedido_id !== undefined ? { pedido_id } : {}),
    ...(firma !== undefined ? { firma } : {}),
    ...(cotejo !== undefined ? { cotejo } : {}),
    ...(agente_verificado_por !== undefined ? { agente_verificado_por } : {}),
  }
}

export function crearExpediente(e: DatosExpediente, anterior_hash?: string): Expediente {
  const sinHash: Omit<Expediente, 'hash'> = JSON.parse(canonico({
    ...soloDatos(e),
    version_core: VERSION_CORE,
    checkout_hash: hashCarrito(e.carrito),
    anterior_hash: anterior_hash ?? null,
  }))
  return { ...sinHash, hash: hashDe(sinHash) }
}

export function verificarCadena(expedientes: Expediente[], anterior: string | null = null, cabeza?: string | null): { ok: true } | { ok: false; indice: number } {
  let previo = anterior
  for (let i = 0; i < expedientes.length; i++) {
    const { hash, ...resto } = expedientes[i]
    if (resto.anterior_hash !== previo || hashDe(resto) !== hash) return { ok: false, indice: i }
    previo = hash
  }
  if (cabeza !== undefined && cabeza !== previo) return { ok: false, indice: expedientes.length }
  return { ok: true }
}
