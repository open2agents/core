import { emitirMandato, idEmisor, segundos } from './mandato.ts'
import { hashCarrito } from './decidir.ts'
import type { Carrito, ClaveEmisor, LineaMandato, MandatoVerificado } from './tipos.ts'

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
