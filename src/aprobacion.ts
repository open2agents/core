// Camino 1 de la aprobación (issue #115): el mandato del emisor. Es lo primero que la puerta prueba en cada compra;
// si el agente trae un mandato válido que cubre esta compra, pasa sin preguntar a la persona.
import { decidir } from './decidir.ts'
import { verificarMandato } from './mandato.ts'
import type { Clasificacion, ContextoMandato, EmisoresMandato, Politica, ResultadoMandatoEmisor } from './tipos.ts'

export type OpcionesMandatoEmisor = ContextoMandato & {
  ahora: number
  emisores: string[] | EmisoresMandato
  /** Mandatos ya gastados. No se apunta aquí: apunta `prueba.jti` cuando la compra pase. */
  usados: Set<string>
}

const AGENTE: Clasificacion = { tipo: 'agente', confianza: 'alta', como: 'firma', señales: [] }
const SOLO_MANDATO: Politica = { modo: 'proteger', scrapers: 'dejar', reglas: [] }

/**
 * Verifica el mandato y que cubre esta compra (tienda, productos, cantidades e importe del carrito de la tienda).
 * Devuelve la prueba para el expediente, o el motivo por el que no vale. Nunca lanza.
 */
export function probarMandatoEmisor(token: string, o: OpcionesMandatoEmisor): ResultadoMandatoEmisor {
  try {
    const v = verificarMandato(token, o.ahora, o.emisores, o.usados, o)
    if (!v.ok) return v
    const m = v.mandato
    // AP2 ya lo ha comprobado contra el carrito; el formato propio, no. decidir lo hace igual para los dos.
    const d = decidir(AGENTE, o.carrito, m, SOLO_MANDATO)
    if (d.motivos.length) return { ok: false, motivo: d.motivos[0], detalle: 'cobertura' }
    return {
      ok: true,
      prueba: {
        // Los dos formatos son mandato firmado por un emisor de la lista de la tienda. La confianza de «confía en esta
        // tienda» (nivel passkey, vía confianza) no sale de aquí: la da el servicio central de aprobaciones.
        nivel: 'mandato_emisor',
        via: 'mandato',
        emisor: m.emisor,
        formato: m.ap2 ? 'ap2' : 'jws',
        limites: {
          ...(m.tiendas ? { tiendas: m.tiendas } : {}),
          ...(m.lineas ? { lineas: m.lineas } : {}),
          ...(m.max_total ? { max_total: m.max_total } : {}),
          exp: m.exp,
          ...(m.ap2?.sin_limite_importe ? { sin_limite_importe: true as const } : {}),
        },
        jti: m.jti,
        checkout_firmado: m.ap2 ? m.ap2.checkout_firmado : m.tipo === 'cerrado',
        mandato: m,
      },
    }
  } catch {
    return { ok: false, motivo: 'sin_mandato', detalle: 'error' }
  }
}
