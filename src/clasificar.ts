import type { Clasificacion, Señales } from './tipos.ts'

export const UMBRAL_RITMO = 60

const AGENTES_UA: [RegExp, string, string][] = [
  [/chatgpt-user/i, 'OpenAI', 'ChatGPT-User'],
  [/chatgpt[ -]?agent/i, 'OpenAI', 'ChatGPT agent'],
  [/claude-user/i, 'Anthropic', 'Claude-User'],
  [/perplexity-user/i, 'Perplexity', 'Perplexity-User'],
  [/mistralai-user/i, 'Mistral', 'MistralAI-User'],
]
const BOTS_UA = /gptbot|oai-searchbot|claudebot|claude-searchbot|anthropic-ai|perplexitybot|googlebot|google-extended|bingbot|applebot|duckduckbot|yandexbot|baiduspider|ccbot|bytespider|amazonbot|facebookexternalhit|meta-externalagent/i
const HERRAMIENTAS_UA = /^\s*(curl|wget|python-requests|python-urllib|python-httpx|aiohttp|scrapy|go-http-client|java\/|okhttp|libwww-perl|httpie|node-fetch|axios|undici|node$)|headlesschrome|phantomjs/i

const SEGMENTOS_ATAQUE = new Set(['wp-login.php', 'wp-admin', 'xmlrpc.php', 'wp-config.php', 'phpmyadmin', 'debug.log', 'error_log'])
const SEGMENTOS_ATAQUE_EN_RAIZ = new Set(['pma', 'myadmin', 'server-status', 'cgi-bin', 'actuator', 'boaform', 'hnap1'])
const COPIA_DE_SEGURIDAD = /\.(sql|sqlite|db|dump)(\.(gz|zip|bz2|7z|xz|tar))?$|\.(php\d?|phtml|aspx?|jsp|conf|config|ini|ya?ml|env|json|xml|inc)(\.(bak|old|orig|save|swp|tmp)|~)$/
export const MAX_RUTA = 8192
const ASN_CENTRO_DE_DATOS = new Set(['16509', '14618', '15169', '396982', '8075', '14061', '16276', '24940', '63949', '20473', '31898', '45102', '13335'])
const MAX_UA = 512

type LecturaUA =
  | { tipo: 'agente'; operador: string; producto: string }
  | { tipo: 'bot' | 'herramienta' | 'ausente' | 'navegador' }

function leerUserAgent(ua: unknown): LecturaUA {
  if (typeof ua !== 'string' || ua.trim() === '') return { tipo: 'ausente' }
  const texto = ua.slice(0, MAX_UA)
  for (const [patron, operador, producto] of AGENTES_UA) if (patron.test(texto)) return { tipo: 'agente', operador, producto }
  if (BOTS_UA.test(texto)) return { tipo: 'bot' }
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

function porFirma(firma: Señales['firma'], ua: LecturaUA, señales: string[]): Clasificacion {
  const operador = textoCorto(firma?.operador)
  const keyid = textoCorto(firma?.keyid, 200)
  const producto = ua.tipo === 'agente' && operador?.toLowerCase() === ua.operador.toLowerCase() ? ua.producto : (operador ?? 'desconocido')
  return {
    tipo: 'agente',
    confianza: operador ? 'alta' : 'media',
    agente: { operador: operador ?? 'desconocido', producto, ...(keyid ? { keyid } : {}) },
    como: 'firma',
    señales,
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
  return señales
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
    const firmado = s?.firma?.valida === true ? { agente: porFirma(s.firma, ua, señales).agente } : {}
    return { tipo: 'scraper', confianza: 'alta', ...firmado, como: 'comportamiento', señales }
  }
  if (s?.firma?.valida === true) return porFirma(s.firma, ua, señales)
  if (ritmo === 'alto') return { tipo: 'scraper', confianza: 'media', como: 'comportamiento', señales }
  if (ua.tipo === 'agente') return { tipo: 'agente', confianza: 'baja', agente: { operador: ua.operador, producto: ua.producto }, como: 'user_agent', señales }
  if (ua.tipo === 'bot') return { tipo: 'bot_conocido', confianza: 'baja', como: 'user_agent', señales }
  if (ua.tipo === 'herramienta' || ua.tipo === 'ausente') return { tipo: 'scraper', confianza: 'baja', como: 'user_agent', señales }
  // Confianza baja: se apunta como automatización, pero no se corta (puede ser el asistente de alguien).
  if (navegadorFalso(s, ua)) return { tipo: 'scraper', confianza: 'baja', como: 'comportamiento', señales }
  return { tipo: 'humano', confianza: 'baja', como: 'nada', señales }
}
