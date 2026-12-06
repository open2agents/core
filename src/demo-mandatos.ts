import { randomUUID } from 'node:crypto'
import { VCT_ABIERTO, VCT_CERRADO, emitirMandato, idEmisor, segundos } from './mandato.ts'
import { VCT_PAGO, VCT_PAGO_ABIERTO, emitirMandatoAp2, hashCheckout, sd } from './mandato-ap2.ts'
import { hashCarrito } from './decidir.ts'
import type { Carrito, ClaveEmisor, EmisoresMandato, JwkEc, LineaMandato, MandatoVerificado } from './tipos.ts'

export const EMISOR_DEMO = 'open2agents.demo'
export const EMISOR_AUTOFIRMADO_DEMO = 'agente-listo.example'
export const TIENDA_DEMO = 'tienda.demo'

export const CLAVES_DEMO: { emisor: ClaveEmisor; autofirmado: ClaveEmisor } = {
  emisor: {
    privada: { kty: 'EC', crv: 'P-256', x: 'dKLflViKTpH9wNeBGSWI0KqCiTVv4Qd3rEZ7Pd46lJI', y: 'xGwMFomzn3o849LrJGca_USC6kEDDH1xkuriFIMlZ5o', d: 'A8YKLiArn12WEQgkvEXNCw7_Mp2EOXEnyH4z-MVrKVs' },
    publica: { kty: 'EC', crv: 'P-256', x: 'dKLflViKTpH9wNeBGSWI0KqCiTVv4Qd3rEZ7Pd46lJI', y: 'xGwMFomzn3o849LrJGca_USC6kEDDH1xkuriFIMlZ5o' },
  },
  autofirmado: {
    privada: { kty: 'EC', crv: 'P-256', x: 'KynxaDOlJwn4hI2O966BCMQomM9QfTX5ydX1uMWEVHM', y: 'QootlDDfMveY5ROIgoueMbmFrb3h6pdmkwG6LNHJW-g', d: 'ejx3cFu7lTGqSPVT0bfrAjbt2tE_ZBJAFsDBVr-eHTY' },
    publica: { kty: 'EC', crv: 'P-256', x: 'KynxaDOlJwn4hI2O966BCMQomM9QfTX5ydX1uMWEVHM', y: 'QootlDDfMveY5ROIgoueMbmFrb3h6pdmkwG6LNHJW-g' },
  },
}

export const EMISORES_CONFIANZA_DEMO: string[] = [idEmisor(EMISOR_DEMO, CLAVES_DEMO.emisor.publica)]

export const CARRITO_DEMO: Carrito = {
  id: 'carrito-demo-1',
  tienda: TIENDA_DEMO,
  moneda: 'EUR',
  items: [
    { variante_id: 'sudadera-negra-m', titulo: 'Sudadera negra, talla M', cantidad: 1, precio: 5900, atributos: { talla: 'M', color: 'negro' } },
    { variante_id: 'camiseta-blanca-m', titulo: 'Camiseta blanca, talla M', cantidad: 1, precio: 2500, atributos: { talla: 'M', color: 'blanco' } },
  ],
  total: 8400,
}

export const lineasPara = (carrito: Carrito): LineaMandato[] =>
  carrito.items.map((it, i) => ({ id: `linea-${i + 1}`, aceptables: [{ id: it.variante_id, titulo: it.titulo }], cantidad: it.cantidad }))

export type MandatosDemo = { valido: string; autofirmado: string; caducado: string; fuera_de_importe: string; fuera_de_linea: string; cerrado: string }

export async function crearMandatosDemo(ahora: number = Date.now(), carrito: Carrito = CARRITO_DEMO): Promise<MandatosDemo> {
  const t = segundos(ahora)
  const abierto: Omit<MandatoVerificado, 'token' | 'jti'> = {
    tipo: 'abierto',
    emisor: EMISOR_DEMO,
    tiendas: [carrito.tienda],
    lineas: lineasPara(carrito),
    max_total: { importe: carrito.total + 5000, moneda: carrito.moneda },
    exp: t + 3600,
  }
  const otraVariante: LineaMandato[] = [{ id: 'linea-1', aceptables: [{ id: 'gorra-negra', titulo: 'Gorra negra' }], cantidad: 1 }]
  const { emisor, autofirmado } = CLAVES_DEMO
  return {
    valido: await emitirMandato(abierto, emisor),
    autofirmado: await emitirMandato({ ...abierto, emisor: EMISOR_AUTOFIRMADO_DEMO }, autofirmado),
    caducado: await emitirMandato({ ...abierto, exp: t - 60 }, emisor),
    fuera_de_importe: await emitirMandato({ ...abierto, max_total: { importe: Math.max(0, carrito.total - 1000), moneda: carrito.moneda } }, emisor),
    fuera_de_linea: await emitirMandato({ ...abierto, lineas: otraVariante }, emisor),
    cerrado: await emitirMandato({ tipo: 'cerrado', emisor: EMISOR_DEMO, tiendas: [carrito.tienda], checkout_hash: hashCarrito(carrito), exp: t + 600 }, emisor),
  }
}

// ---- AP2 v0.2 (SD-JWT): claves de demo, un emisor de confianza y mandatos para un carrito ----

export const KID_AP2_DEMO = 'open2agents-demo-ap2-1'

/** Claves de demo (no sirven para nada real): el emisor de AP2, el agente (cnf) y la de la tienda para el checkout_jwt. */
export const CLAVES_AP2_DEMO: { emisor: ClaveEmisor; agente: ClaveEmisor; checkout: ClaveEmisor } = {
  emisor: {
    privada: { kty: 'EC', crv: 'P-256', x: 'rkrJRfg5-X9Y6scUgK0-cnuH_isvV0krdIPKGblKCKU', y: 'WmYzKjuEZqMVCyeKhLLVJB3k8Bkhgnc1Dw6aX0dpDto', d: 'S_fiCupgKaS6cEQjWGf3K6JnOu9bzhmZWqXjK0UYRD8' },
    publica: { kty: 'EC', crv: 'P-256', x: 'rkrJRfg5-X9Y6scUgK0-cnuH_isvV0krdIPKGblKCKU', y: 'WmYzKjuEZqMVCyeKhLLVJB3k8Bkhgnc1Dw6aX0dpDto' },
  },
  agente: {
    privada: { kty: 'EC', crv: 'P-256', x: 'AKcum0ya3AKTb4ZapAol56GA5QxLqCJl61zSK0Fo5bQ', y: '18t4fOYzLqOyT2QqrvehXEoQ6yWVHutRZ23FWxBPToo', d: 'y5ApNMh42gyjXl1T99Eh4F98DCmo_vb0QKV7mNVt_6g' },
    publica: { kty: 'EC', crv: 'P-256', x: 'AKcum0ya3AKTb4ZapAol56GA5QxLqCJl61zSK0Fo5bQ', y: '18t4fOYzLqOyT2QqrvehXEoQ6yWVHutRZ23FWxBPToo' },
  },
  checkout: {
    privada: { kty: 'EC', crv: 'P-256', x: 'DIetPYE7kYtOkMtPHj6W5M_8p6uBgWhMOmAEwUztKSs', y: 'coswYD2mjNtVlbRs1okSJvA_DfTN2cxmkcWgKRKvOxQ', d: 'tIfbBwGCOteJuOoL8bZUy95_S2nw9adUi1pOpLkvKlA' },
    publica: { kty: 'EC', crv: 'P-256', x: 'DIetPYE7kYtOkMtPHj6W5M_8p6uBgWhMOmAEwUztKSs', y: 'coswYD2mjNtVlbRs1okSJvA_DfTN2cxmkcWgKRKvOxQ' },
  },
}

export const EMISORES_AP2_DEMO: EmisoresMandato = { propios: EMISORES_CONFIANZA_DEMO, ap2: { [KID_AP2_DEMO]: { nombre: 'Open2Agents (demo AP2)', jwk: CLAVES_AP2_DEMO.emisor.publica } } }

/** El mandato abierto de AP2 para un carrito: esta tienda y estos productos, con comercio y productos divulgables. */
export const abiertoAp2Para = (carrito: Carrito, exp: number, tienda: string = carrito.tienda): Record<string, unknown> => ({
  vct: VCT_ABIERTO,
  constraints: [
    { type: 'checkout.line_items', items: carrito.items.map((it, i) => ({ id: `linea-${i + 1}`, acceptable_items: [sd({ id: it.variante_id, title: it.titulo })], quantity: it.cantidad })) },
    { type: 'checkout.allowed_merchants', allowed: [sd({ id: tienda, name: tienda, website: `https://${tienda}` })] },
  ],
  exp,
})

export type OpcionesAp2Demo = {
  ahora?: number
  carrito?: Carrito
  tienda?: string
  nonce?: string
  /** El checkout_jwt firmado por la tienda; sin él, el checkout_hash es uno cualquiera (sin firma de la tienda). */
  checkoutJwt?: string
  abierto?: Record<string, unknown>
  cerrado?: Record<string, unknown>
  aud?: string
  iat?: number
  emisor?: { kid: string; privada: JwkEc }
}

/** Un mandato de AP2 de demo (raíz del emisor de demo + cierre del agente de demo) para un carrito. */
export function crearMandatoAp2Demo(o: OpcionesAp2Demo = {}): string {
  const carrito = o.carrito ?? CARRITO_DEMO
  const t = segundos(o.ahora ?? Date.now())
  const tienda = o.tienda ?? carrito.tienda
  const checkoutHash = hashCheckout(o.checkoutJwt ?? `sin-firma.${hashCarrito(carrito)}`)
  return emitirMandatoAp2({
    emisor: o.emisor ?? { kid: KID_AP2_DEMO, privada: CLAVES_AP2_DEMO.emisor.privada },
    agente: CLAVES_AP2_DEMO.agente.privada,
    abierto: o.abierto ?? abiertoAp2Para(carrito, t + 3600, tienda),
    cerrado: o.cerrado ?? { vct: VCT_CERRADO, checkout_hash: checkoutHash, ...(o.checkoutJwt ? { checkout_jwt: sd(o.checkoutJwt) } : {}) },
    cierre: { aud: o.aud ?? tienda, nonce: o.nonce ?? randomUUID(), iat: o.iat ?? t },
  })
}

/** El Payment Mandate de AP2 de demo: paga `importe` por el checkout `checkoutHash`, con un límite `max`. */
export function crearPagoAp2Demo(o: { ahora?: number; checkoutHash: string; importe: number; max: number; tienda?: string; moneda?: string }): string {
  const t = segundos(o.ahora ?? Date.now())
  const tienda = o.tienda ?? TIENDA_DEMO
  const moneda = o.moneda ?? 'EUR'
  const comercio = { id: tienda, name: tienda, website: `https://${tienda}` }
  return emitirMandatoAp2({
    emisor: { kid: KID_AP2_DEMO, privada: CLAVES_AP2_DEMO.emisor.privada },
    agente: CLAVES_AP2_DEMO.agente.privada,
    abierto: { vct: VCT_PAGO_ABIERTO, constraints: [{ type: 'payment.amount_range', currency: moneda, max: o.max }, { type: 'payment.allowed_payees', allowed: [sd(comercio)] }], exp: t + 3600 },
    cerrado: { vct: VCT_PAGO, transaction_id: o.checkoutHash, payment_amount: { amount: o.importe, currency: moneda }, payee: comercio },
    cierre: { aud: 'credential-provider.example', nonce: randomUUID(), iat: t },
  })
}
