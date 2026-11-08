import { decidir } from './decidir.ts'
import { verificarMandato } from './mandato.ts'
import type { Carrito, Clasificacion, Decision, Politica, ResultadoVerificacion } from './tipos.ts'

export type EntradaVisado = {
  token?: string | null
  ahora: number
  emisoresConfianza: string[]
  usados: Set<string>
  clasificacion: Clasificacion
  carrito: Carrito
  politica: Politica
}

export type Visado = { mandato: ResultadoVerificacion | null; decision: Decision }

const apuntable = (usados: unknown): usados is Set<string> => typeof (usados as Set<string>)?.add === 'function'

export function visar(e: EntradaVisado): Visado {
  const usados = apuntable(e?.usados) ? e.usados : { has: () => true } as unknown as Set<string>
  const mandato = typeof e?.token === 'string' && e.token !== '' ? verificarMandato(e.token, e.ahora, e.emisoresConfianza, usados) : null
  const decision = decidir(e?.clasificacion, e?.carrito, mandato === null ? null : mandato.ok ? mandato.mandato : { motivo: mandato.motivo }, e?.politica)
  if (decision.decision !== 'aprobado' || !mandato?.ok) return { mandato, decision }
  try {
    e.usados.add(mandato.mandato.jti)
  } catch {
    return { mandato, decision: { ...decision, decision: 'pide_permiso', motivos: ['mandato_usado'] } }
  }
  return { mandato, decision }
}
