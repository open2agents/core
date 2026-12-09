import type { Clasificacion, Señales } from './tipos.ts'

export const UMBRAL_RITMO = 60

const AGENTES_UA: [RegExp, string, string][] = [
  [/chatgpt-user/i, 'OpenAI', 'ChatGPT-User'],
  [/chatgpt[ -]?agent/i, 'OpenAI', 'ChatGPT agent'],
  [/claude-user/i, 'Anthropic', 'Claude-User'],
  [/perplexity-user/i, 'Perplexity', 'Perplexity-User'],
  [/mistralai-user/i, 'Mistral', 'MistralAI-User'],
  [/meta-externalfetcher/i, 'Meta', 'Meta-ExternalFetcher'],
  [/duckassistbot/i, 'DuckDuckGo', 'DuckAssistBot'],
]
// Los que publican sus IPs: si el user-agent dice ser uno de ellos y la IP no es suya, es un suplantador.
// (ChatGPT agent no está: firma con Web Bot Auth y no garantiza salir de los rangos de chatgpt-user.)
const VERIFICABLES_POR_IP: [RegExp, string][] = [
  [/googlebot/i, 'Google'], [/gptbot|oai-searchbot|chatgpt-user/i, 'OpenAI'], [/perplexitybot|perplexity-user/i, 'Perplexity'],
]
// Rastreadores conocidos: quién es cada uno y si es de IA (lee la web para entrenar o para responder) o un buscador.
const BOTS_UA: [string, string, string, boolean][] = [
  ['gptbot', 'OpenAI', 'GPTBot', true],
  ['oai-searchbot', 'OpenAI', 'OAI-SearchBot', true],
  ['claudebot', 'Anthropic', 'ClaudeBot', true],
  ['claude-searchbot', 'Anthropic', 'Claude-SearchBot', true],
  ['anthropic-ai', 'Anthropic', 'anthropic-ai', true],
  ['perplexitybot', 'Perplexity', 'PerplexityBot', true],
  ['google-extended', 'Google', 'Google-Extended', true],
  ['googlebot', 'Google', 'Googlebot', false],
  ['bingbot', 'Microsoft', 'Bingbot', false],
  ['applebot', 'Apple', 'Applebot', true],
  ['duckduckbot', 'DuckDuckGo', 'DuckDuckBot', false],
  ['yandexbot', 'Yandex', 'YandexBot', false],
  ['baiduspider', 'Baidu', 'Baiduspider', false],
  ['ccbot', 'Common Crawl', 'CCBot', true],
  ['bytespider', 'ByteDance', 'Bytespider', true],
  ['amazonbot', 'Amazon', 'Amazonbot', true],
  ['meta-externalagent', 'Meta', 'Meta-ExternalAgent', true],
  ['facebookexternalhit', 'Meta', 'facebookexternalhit', false],
]
/** Los user-agents exactos de las comprobaciones de Open2Agents (instalador, diagnóstico, revisión). Solo esos:
 * «python-requests open2agents» sigue siendo una herramienta. Quien copie uno entero pasa por bot conocido sin IP
 * verificada (como quien dice ser Bingbot); el ritmo y las rutas de ataque van antes y lo siguen parando. */
export const TOKEN_PROPIO = 'open2agents-comprobacion/'
const UA_PROPIO = /^mozilla\/5\.0 (?:\(open2agents-instalador\)$|\(compatible; open2agents-revision\/\d|.*\) open2agents-comprobacion\/\d)/i
export const esPropio = (ua: unknown) => typeof ua === 'string' && UA_PROPIO.test(ua.slice(0, MAX_UA).trim())
/** Operadores de IA: sus agentes y rastreadores leen la web para responder a personas o para entrenar. */
export const OPERADORES_IA = new Set(['OpenAI', 'Anthropic', 'Perplexity', 'Google', 'Apple', 'Common Crawl', 'ByteDance', 'Amazon', 'Meta', 'Mistral', 'DuckDuckGo'])
/** ¿Es de IA este rastreador (por su user-agent)? Googlebot no: es el buscador, aunque Google también sea de IA. */
export function esRastreadorIA(ua: unknown): boolean {
  if (typeof ua !== 'string') return false
  const t = ua.slice(0, MAX_UA).toLowerCase()
  if (esPropio(t)) return false
  return TOKENS_RASTREADOR_IA.some((x) => t.includes(x))
}
/** Lo que identifica a cada rastreador de IA en el user-agent (en minúsculas), para buscarlo también en SQL. */
export const TOKENS_RASTREADOR_IA = BOTS_UA.filter(([, , , ia]) => ia).map(([token]) => token)
const HERRAMIENTAS_UA = /^\s*(curl|wget|python-requests|python-urllib|python-httpx|aiohttp|scrapy|go-http-client|java\/|okhttp|libwww-perl|httpie|node-fetch|axios|undici|node$)|headlesschrome|phantomjs/i

const SEGMENTOS_ATAQUE = new Set(['wp-login.php', 'wp-admin', 'xmlrpc.php', 'wp-config.php', 'phpmyadmin', 'debug.log', 'error_log'])
const SEGMENTOS_ATAQUE_EN_RAIZ = new Set(['pma', 'myadmin', 'server-status', 'cgi-bin', 'actuator', 'boaform', 'hnap1'])
const COPIA_DE_SEGURIDAD = /\.(sql|sqlite|db|dump)(\.(gz|zip|bz2|7z|xz|tar))?$|\.(php\d?|phtml|aspx?|jsp|conf|config|ini|ya?ml|env|json|xml|inc)(\.(bak|old|orig|save|swp|tmp)|~)$/
export const MAX_RUTA = 8192
const ASN_CENTRO_DE_DATOS = new Set(['16509', '14618', '15169', '396982', '8075', '14061', '16276', '24940', '63949', '20473', '31898', '45102', '13335'])
const MAX_UA = 512

type LecturaUA =
  | { tipo: 'agente'; operador: string; producto: string }
  | { tipo: 'bot'; operador: string; producto: string }
  | { tipo: 'herramienta' | 'ausente' | 'navegador' }

function leerUserAgent(ua: unknown): LecturaUA {
  if (typeof ua !== 'string' || ua.trim() === '') return { tipo: 'ausente' }
  const texto = ua.slice(0, MAX_UA)
  // Las comprobaciones de Open2Agents (instalador, diagnóstico, avisos): no son un visitante de la tienda.
  if (esPropio(texto)) return { tipo: 'bot', operador: 'Open2Agents', producto: 'Open2Agents (comprobación)' }
  for (const [patron, operador, producto] of AGENTES_UA) if (patron.test(texto)) return { tipo: 'agente', operador, producto }
  const minus = texto.toLowerCase()
  for (const [token, operador, producto] of BOTS_UA) if (minus.includes(token)) return { tipo: 'bot', operador, producto }
  if (HERRAMIENTAS_UA.test(texto)) return { tipo: 'herramienta' }
  // Todos los navegadores de verdad empiezan por Mozilla/ (Opera antiguo, por Opera/). Lo demás es un programa.
  if (!/^\s*(mozilla|opera)\//i.test(texto)) return { tipo: 'herramienta' }
  return { tipo: 'navegador' }
}

export function normalizarRuta(ruta: unknown): string {
  let r = String(ruta ?? '').split(/[?#]/)[0].slice(0, MAX_RUTA)
  for (let i = 0; i < 4; i++) {
    let d: string
    try { d = decodeURIComponent(r) } catch { d = r.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))) }
    if (d === r) break
    r = d
  }
  return r.replace(/[\\\u0000?#]/g, '/').replace(/\/{2,}/g, '/').toLowerCase()
}

const oculto = (s: string) => s.startsWith('.') && s !== '.' && s !== '.well-known'
const segmentosDe = (r: string) => r.split('/').map((s) => s.split(';')[0]).map((s) => s.replace(/[\s.]+$/, '') || s).filter(Boolean)

export function esRutaDeAtaque(ruta: unknown): boolean {
  if (String(ruta ?? '').split(/[?#]/)[0].length > MAX_RUTA) return true
  const r = normalizarRuta(ruta)
  const segmentos = segmentosDe(r)
  return segmentosDe(r.normalize('NFKC')).some((s) => SEGMENTOS_ATAQUE.has(s))
    || segmentos.some((s) => oculto(s) || COPIA_DE_SEGURIDAD.test(s))
    || SEGMENTOS_ATAQUE_EN_RAIZ.has(segmentos[0] ?? '')
    || r.includes('etc/passwd') || r.includes('vendor/phpunit')
}

function leerRitmo(n: unknown): 'alto' | 'normal' | 'invalido' {
  if (typeof n !== 'number' || Number.isNaN(n) || n < 0) return 'invalido'
  return n > UMBRAL_RITMO ? 'alto' : 'normal'
}

const asnDeCentroDeDatos = (asn: unknown) => typeof asn === 'string' && ASN_CENTRO_DE_DATOS.has(asn.trim().replace(/^as/i, ''))

const textoCorto = (v: unknown, max = 100): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : undefined)

// Un rastreador se presenta como tal en el nombre de su producto (AhrefsBot/7.0, ExaSearchBot-Images/1.0,
// ibou-search/2.0, DuckDuckBot/1.1). Solo se miran los tokens «Nombre/versión»: ni las URLs (ChatGPT-User lleva
// «openai.com/bot»), ni los modelos de móvil (CUBOT X30), ni el texto suelto.
const NOMBRE_DE_RASTREADOR = /bot$|bot[-_]|crawl|spider|slurp|search$/i
// Rastreadores que firman con Web Bot Auth y se presentan a veces como un Chrome normal (la auditoría de Ahrefs):
// por el dominio de la firma se sabe que no es un agente que lanza una persona.
const RASTREADORES_FIRMADOS: [string, string][] = [['ahrefs.com', 'Ahrefs']]
const rastreadorFirmado = (operador: string | undefined) => {
  const host = operador?.toLowerCase().replace(/^www\./, '')
  return host ? RASTREADORES_FIRMADOS.find(([d]) => host === d || host.endsWith(`.${d}`))?.[1] : undefined
}
const nombreDeRastreador = (ua: unknown) =>
  typeof ua === 'string' ? [...ua.slice(0, MAX_UA).matchAll(/(?:^|[\s;(])([a-z][\w.-]*)\/\d/gi)].map((m) => m[1]).find((n) => NOMBRE_DE_RASTREADOR.test(n)) : undefined

function porFirma(firma: Señales['firma'], ua: LecturaUA, uaTexto: unknown, señales: string[]): Clasificacion {
  const operador = textoCorto(firma?.operador)
  const keyid = textoCorto(firma?.keyid, 200)
  // La firma prueba quién es, no a qué viene. Firman también los rastreadores (Ahrefs, Exa, DuckDuckGo…):
  // solo es un agente si no se presenta como rastreador.
  const deRastreador = ua.tipo === 'agente' ? undefined : nombreDeRastreador(uaTexto)
  const deDominio = rastreadorFirmado(operador)
  const rastreador = ua.tipo === 'bot' || !!deRastreador || !!deDominio
  const suyo = 'operador' in ua && operador?.toLowerCase() === ua.operador.toLowerCase() ? ua.producto : undefined
  const nombre = textoCorto(deRastreador) ?? deDominio
  const producto = suyo ?? nombre ?? operador ?? 'desconocido'
  return {
    tipo: rastreador ? 'bot_conocido' : 'agente',
    confianza: operador ? 'alta' : 'media',
    agente: { operador: operador ?? 'desconocido', producto, ...(keyid ? { keyid } : {}) },
    como: 'firma',
    señales: rastreador ? [...señales, 'firma_de_rastreador'] : señales,
  }
}

function anotar(s: Señales, ua: LecturaUA, ataque: boolean, ritmo: string): string[] {
  const señales: string[] = []
  if (s?.firma) señales.push(s.firma.valida === true ? 'firma_valida' : 'firma_invalida')
  if (ataque) señales.push('ruta_de_ataque')
  if (ritmo === 'alto') señales.push('ritmo_alto')
  if (ritmo === 'invalido') señales.push('ritmo_invalido')
  const porUA = { agente: 'ua_agente', bot: 'ua_bot', herramienta: 'ua_herramienta', ausente: 'sin_user_agent', navegador: 'ua_navegador' }
  señales.push(porUA[ua.tipo])
  if (asnDeCentroDeDatos(s?.asn)) señales.push('asn_centro_de_datos')
  if (navegadorFalso(s, ua)) señales.push('navegador_falso')
  if (s?.redIp) señales.push('ip_publicada')
  if (suplantaPorIp(s)) señales.push('ip_no_es_del_operador')
  return señales
}

/** Dice ser un bot o agente que publica sus IPs, y la IP (conocida y mirada) no es de ese operador. */
function suplantaPorIp(s: Señales): boolean {
  if (s?.redIp === undefined || typeof s?.userAgent !== 'string' || esPropio(s.userAgent)) return false
  const quien = VERIFICABLES_POR_IP.find(([re]) => re.test(s.userAgent!.slice(0, MAX_UA)))?.[1]
  return !!quien && s.redIp?.operador !== quien
}

/** Dice ser un navegador, pero no manda ninguna de las cabeceras que manda cualquier navegador de verdad. */
const navegadorFalso = (s: Señales, ua: LecturaUA) =>
  ua.tipo === 'navegador' && !!s?.cabecerasNavegador && s.cabecerasNavegador.secFetch !== true && s.cabecerasNavegador.idioma !== true

export function clasificar(s: Señales): Clasificacion {
  try {
    return clasificarEnSerio(s)
  } catch {
    return { tipo: 'scraper', confianza: 'baja', como: 'comportamiento', señales: ['error_interno'] }
  }
}

function clasificarEnSerio(s: Señales): Clasificacion {
  const ua = leerUserAgent(s?.userAgent)
  const ataque = esRutaDeAtaque(s?.ruta)
  const ritmo = leerRitmo(s?.peticionesUltimoMinuto)
  const señales = anotar(s, ua, ataque, ritmo)

  if (ataque) {
    const firmado = s?.firma?.valida === true ? { agente: porFirma(s.firma, ua, s.userAgent, señales).agente } : {}
    return { tipo: 'scraper', confianza: 'alta', ...firmado, como: 'comportamiento', señales }
  }
  if (s?.firma?.valida === true) return porFirma(s.firma, ua, s.userAgent, señales)
  // La IP es de un operador que publica sus rangos: se sabe quién es aunque no lo diga (antes que el ritmo:
  // un agente que lee 25 páginas en un segundo para resumir una web sigue siendo ese agente).
  // Si el user-agent dice ser del mismo operador, manda su nombre: Anthropic publica una sola lista para ClaudeBot,
  // Claude-SearchBot y Claude-User, y Claude-User es un agente que lanza una persona.
  const red = s?.redIp
  if (red && typeof red.operador === 'string' && (red.clase === 'agente' || red.clase === 'bot')) {
    const suyo = 'operador' in ua && ua.operador === red.operador
    const agente = { operador: textoCorto(red.operador) ?? 'desconocido', producto: (suyo ? ua.producto : textoCorto(red.producto)) ?? 'desconocido' }
    const tipo = (suyo ? ua.tipo === 'agente' : red.clase === 'agente') ? 'agente' : 'bot_conocido'
    return { tipo, confianza: 'alta', agente, como: 'ip_publicada', señales }
  }
  // Dice ser Googlebot, GPTBot… y su IP no es de ellos: suplantador. Confianza baja: se ve, no se corta (si la
  // lista de rangos se quedara vieja, no se bloquea al de verdad).
  if (suplantaPorIp(s)) return { tipo: 'scraper', confianza: 'baja', como: 'comportamiento', señales }
  if (ritmo === 'alto') return { tipo: 'scraper', confianza: 'media', como: 'comportamiento', señales }
  if (ua.tipo === 'agente') return { tipo: 'agente', confianza: 'baja', agente: { operador: ua.operador, producto: ua.producto }, como: 'user_agent', señales }
  if (ua.tipo === 'bot') return { tipo: 'bot_conocido', confianza: 'baja', agente: { operador: ua.operador, producto: ua.producto }, como: 'user_agent', señales }
  if (ua.tipo === 'herramienta' || ua.tipo === 'ausente') return { tipo: 'scraper', confianza: 'baja', como: 'user_agent', señales }
  // Confianza baja: se apunta como automatización, pero no se corta (puede ser el asistente de alguien).
  if (navegadorFalso(s, ua)) return { tipo: 'scraper', confianza: 'baja', como: 'comportamiento', señales }
  return { tipo: 'humano', confianza: 'baja', como: 'nada', señales }
}
