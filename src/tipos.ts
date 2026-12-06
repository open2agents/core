export type Clasificacion = {
  tipo: 'humano' | 'agente' | 'bot_conocido' | 'scraper'
  confianza: 'alta' | 'media' | 'baja'
  agente?: { operador: string; producto: string; keyid?: string }
  /** atribucion: lo dice la plataforma de la tienda al crear el pedido (p. ej. Order.attribution de Shopify). */
  como: 'firma' | 'ip_publicada' | 'user_agent' | 'comportamiento' | 'atribucion' | 'nada'
  señales: string[]
}

export type Señales = {
  userAgent?: string
  ruta: string
  ip?: string
  asn?: string
  peticionesUltimoMinuto: number
  firma?: { valida: boolean; operador?: string; keyid?: string }
  /**
   * Qué cabeceras de navegador trae la petición. Chrome, Safari y Firefox mandan siempre sec-fetch-* (los
   * actuales) o accept-language (todos). Si dice ser un navegador y no trae ninguna, es un programa que se hace
   * pasar por navegador (p. ej. los fetchers de asistentes de IA que no se identifican). Sin el campo, no se mira.
   */
  cabecerasNavegador?: { secFetch: boolean; idioma: boolean }
  /**
   * La red publicada (Google, OpenAI, Perplexity…) a la que pertenece la IP: así se reconoce a un agente que no
   * se identifica y a quien dice ser Googlebot sin serlo. null: se miró y no es de ninguna. Sin el campo, no se mira.
   */
  redIp?: { operador: string; clase: 'agente' | 'bot'; producto: string } | null
}

export type Item = {
  variante_id: string
  titulo: string
  cantidad: number
  precio: number
  atributos?: Record<string, string | number | boolean>
}

export type Carrito = { id: string; tienda: string; items: Item[]; total: number; moneda: 'EUR'; email?: string }

export type LineaMandato = { id: string; aceptables: { id: string; titulo: string }[]; cantidad: number }

export type MandatoVerificado = {
  tipo: 'abierto' | 'cerrado'
  emisor: string
  tiendas?: string[]
  lineas?: LineaMandato[]
  max_total?: { importe: number; moneda: string }
  checkout_hash?: string
  exp: number
  jti: string
  token: string
}

export type Motivo =
  | 'sin_mandato'
  | 'emisor_no_confiable'
  | 'mandato_caducado'
  | 'mandato_usado'
  | 'fuera_de_mandato:tienda'
  | 'fuera_de_mandato:linea'
  | 'fuera_de_mandato:cantidad'
  | 'fuera_de_mandato:importe'
  | `regla:${string}`

export type Regla = {
  id: string
  activa: boolean
  cuando: {
    total_mayor_que?: number
    primera_compra_del_dueno?: boolean
    unidades_mismo_sku_mayor_que?: number
    atributo?: { clave: string; valor: string | boolean }
  }
  entonces: 'confirmar' | 'bloquear'
}

export type Politica = { modo: 'observar' | 'proteger'; scrapers: 'bloquear' | 'limitar' | 'dejar'; reglas: Regla[] }

export type Decision = { decision: 'humano' | 'aprobado' | 'pide_permiso' | 'bloqueado'; motivos: Motivo[]; version_reglas: string }

export type ResultadoVerificacion = { ok: true; mandato: MandatoVerificado } | { ok: false; motivo: Motivo }

export type JwkEc = { kty: 'EC'; crv: 'P-256'; x: string; y: string; d?: string }

export type ClaveEmisor = { privada: JwkEc; publica: JwkEc }

export type Aprobacion = {
  resultado: 'aprobado' | 'rechazado'
  en: number
  dispositivo?: string
  // declarado_por_agente: el agente dice que la persona lo confirmó en su chat; nadie más lo ha visto.
  // agente: lo mismo, en expedientes antiguos (antes de o2a-confirmacion-2).
  // checkout: se marcó la confirmación en un checkout real de la tienda (extensión de checkout de Shopify, firmada).
  //   No prueba que fuera una persona: un agente que maneja un navegador también puede marcarla.
  metodo?: 'codigo' | 'passkey' | 'agente' | 'declarado_por_agente' | 'checkout'
  mandato_cerrado?: string
}

export type DatosExpediente = {
  clasificacion: Clasificacion
  carrito: Carrito
  mandato?: MandatoVerificado | { motivo: Motivo } | null
  decision: Decision
  aprobacion?: Aprobacion
  pedido_id?: string
  /** La firma Web Bot Auth del agente, tal como la vio la tienda (entra en el hash). */
  firma?: unknown
  /** El pedido real que avisó la tienda (webhook de pedidos), comparado con lo aprobado en la compra. */
  cotejo?: Cotejo
}

/**
 * Lo aprobado frente a lo cobrado. `compra`: el hash del expediente de la compra aprobada. `via`: cómo se asoció el
 * pedido a la compra (ref: la tienda devolvió la referencia firmada de la compra; ventana: misma hora e importe,
 * confianza baja). `diferencias`: qué no cuadra (total, moneda, cantidades…), vacío si cuadra.
 */
export type Cotejo = {
  resultado: 'cuadra' | 'no_cuadra' | 'sin_aprobacion'
  diferencias: string[]
  compra: string | null
  via: 'ref' | 'ventana' | null
}

export type Expediente = DatosExpediente & {
  version_core: string
  checkout_hash: string
  anterior_hash: string | null
  hash: string
}
