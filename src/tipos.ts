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
  /** Solo en los mandatos de AP2 v0.2 (SD-JWT). Los JWS propios (con `jwk` en la cabecera) no lo llevan. */
  ap2?: DatosAp2
}

/** Lo que queda de un mandato de AP2 verificado: de qué emisor, a qué compra quedó atado y si la tienda firmó el checkout. */
export type DatosAp2 = {
  kid: string
  /** El hash del checkout_jwt al que se ató el mandato cerrado (base64url). */
  checkout_hash: string
  /** true si la tienda firmó ese checkout_jwt y se ha comprobado (firma, hash y carrito). */
  checkout_firmado: boolean
  aud: string
  nonce: string
  iat: number
  /** El importe del Payment Mandate, si el agente lo presentó (unidades menores de ISO 4217: céntimos). */
  pago?: { importe: number; moneda: string }
  /** true si no llegó Payment Mandate: el mandato no limita el importe (ver LimitesMandato). */
  sin_limite_importe?: true
}

/** Emisor de mandatos de AP2 en quien confía la tienda: por `kid`, con su clave pública y su nombre. */
export type EmisorAp2 = { nombre: string; jwk: JwkEc }

/**
 * Quién firma mandatos en los que confía la tienda. `propios`: el formato JWS con `jwk` en la cabecera, por idEmisor.
 * `ap2`: emisores de AP2 v0.2 por `kid` (lista de confianza, AP2 no define JWKS).
 */
export type EmisoresMandato = { propios: string[]; ap2: Record<string, EmisorAp2> }

/** Lo que hace falta para verificar un mandato de AP2: está atado a una tienda y a un carrito concretos. */
export type ContextoMandato = {
  /** Dominio de la tienda (el `aud` del cierre y el `website` de `allowed_merchants`). */
  tienda: string
  /** El carrito calculado por la tienda (no el que declara el agente). */
  carrito: Carrito
  /** Payment Mandate de AP2 (otra cadena SD-JWT), si el agente lo presenta: da el límite de importe. */
  pago?: string
  /** Clave pública con la que la tienda firma sus checkout_jwt. Con ella, el checkout_hash se comprueba de verdad. */
  claveCheckout?: JwkEc
  /** El checkout_jwt que firmó la tienda, si el mandato no lo trae divulgado. */
  checkoutJwt?: string
  /** Nonce que dio la tienda al agente para este cierre. Si llega, el `nonce` del KB-JWT tiene que ser este. */
  nonce?: string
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

/** `detalle`: qué falló, para el registro y los tests (p. ej. `sin_kb`, `divulgacion_suelta`, `aud`). No entra en decidir. */
export type ResultadoVerificacion = { ok: true; mandato: MandatoVerificado } | { ok: false; motivo: Motivo; detalle?: string }

export type LimitesMandato = {
  tiendas?: string[]
  lineas?: LineaMandato[]
  max_total?: { importe: number; moneda: string }
  /** Caducidad del mandato, en segundos. */
  exp: number
  /**
   * true si el mandato de AP2 llegó sin Payment Mandate: entonces nada limita el importe más allá de que las líneas
   * cuadren con el carrito de la tienda (`line_items` fija productos y cantidades, no precios).
   */
  sin_limite_importe?: true
}

/**
 * La prueba que da un mandato firmado: lo que la puerta de compra guarda en el expediente. Siempre
 * `nivel: 'mandato_emisor'`, `via: 'mandato'` (los valores de `Aprobacion`).
 * `formato`: `ap2` (SD-JWT de AP2 v0.2) o `jws` (el JWS con `jwk` en la cabecera, de un idEmisor de `propios`).
 *            La confianza de «confía en esta tienda» no sale de aquí: la da el servicio central de aprobaciones.
 * `jti`: lo que hay que apuntar como usado cuando la compra pase. Es el de la raíz del mandato y `usados` es de cada
 *        tienda: un mandato abierto con varias tiendas en `allowed_merchants` se puede gastar una vez en cada una.
 */
export type PruebaMandatoEmisor = {
  nivel: Extract<NivelAprobacion, 'mandato_emisor'>
  via: Extract<ViaAprobacion, 'mandato'>
  emisor: string
  formato: 'ap2' | 'jws'
  limites: LimitesMandato
  jti: string
  checkout_firmado: boolean
  mandato: MandatoVerificado
}

export type ResultadoMandatoEmisor = { ok: true; prueba: PruebaMandatoEmisor } | { ok: false; motivo: Motivo; detalle?: string }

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
  /** Con qué prueba aprobó la persona (issue #115). Los expedientes del formulario antiguo no lo llevan: su nivel es su `metodo`. */
  nivel?: NivelAprobacion
  /** Por dónde llegó la aprobación. */
  via?: ViaAprobacion
  /** Identificador seudónimo de la cuenta de Open2Agents para esta tienda (hash de cuenta + tienda): la tienda no ve el email. */
  cuenta_seudonimo?: string
  /** sha256 del token de aprobación firmado por Open2Agents. */
  token_hash?: string
  /** Primera compra de esta cuenta en esta tienda (o llave de menos de 24 h): vale menos. */
  primera_vez?: boolean
  /** El carrito lo escribió el agente; la tienda no dio el suyo. */
  carrito_declarado?: boolean
  /** Hash del carrito aprobado (el que firma Open2Agents): el del envío del pago tiene que ser el mismo. */
  carrito_hash?: string
  /** Subtotal aprobado en céntimos (sin envío) y si el total aprobado incluía el envío. */
  subtotal?: number
  envio_incluido?: boolean
  /** HMAC (clave de la instalación) del email de la cuenta que aprobó: se compara con el email del pedido. */
  email_hmac?: string
  /** De dónde salió el email que ataba la aprobación: «cuenta» (sesión iniciada en la tienda; solo esa cuenta podía aprobar) o «ninguno» (cualquier cuenta podía). */
  email_origen?: 'cuenta' | 'ninguno'
}

/**
 * mandato_emisor: mandato válido de la cartera o el banco (AP2, Visa, Mastercard). passkey: la persona aprobó con su
 * llave. passkey_nueva: con una llave creada hace menos de 24 h o en su primera compra en esta tienda (vale menos).
 * confianza: la aprobó sola el mandato «confía en esta tienda» que la persona firmó antes con su llave. mcp_cliente: lo aprobó la
 * aplicación del chat (pregunta del cliente MCP). checkout: un checkout real de la tienda. declarado_por_agente: el
 * agente dice que la persona confirmó; nadie más lo ha visto.
 */
export type NivelAprobacion = 'mandato_emisor' | 'passkey' | 'passkey_nueva' | 'confianza' | 'mcp_cliente' | 'checkout' | 'declarado_por_agente'
/** mandato: lo trae el agente. tarjeta: tarjeta MCP en el chat. enlace: enlace o QR a open2agents.com/a/<id>. confianza: «confía en esta tienda». formulario: el formulario antiguo. */
export type ViaAprobacion = 'mandato' | 'tarjeta' | 'enlace' | 'confianza' | 'formulario'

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
  /**
   * La red de pago que respalda al agente: firma Trusted Agent Protocol de Visa o Agent Pay de Mastercard, verificada
   * contra su directorio. Dice quién es el agente; no sustituye a la aprobación de la persona.
   */
  agente_verificado_por?: 'visa' | 'mastercard'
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
