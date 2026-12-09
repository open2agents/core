// Los casos de clasificar(): los usa clasificar.test.ts y los exporta scripts/vectores.ts a JSON para el plugin de
// WordPress (plugins/woocommerce), que tiene que dar exactamente la misma clasificación.
import { UMBRAL_RITMO } from '../src/index.ts'
import type { Clasificacion, Señales } from '../src/index.ts'

export const NAVEGADOR = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
export const CHATGPT_USER = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot'
export const base: Señales = { userAgent: NAVEGADOR, ruta: '/productos/sudadera', peticionesUltimoMinuto: 3 }

export type Esperado = Partial<Pick<Clasificacion, 'tipo' | 'confianza' | 'como'>> & { operador?: string; señal?: string }
export const casos: [string, Partial<Señales>, Esperado][] = [
  ['escena: humano navegando con el móvil', {}, { tipo: 'humano', confianza: 'baja', como: 'nada' }],
  ['escena: agente de demo con firma de un directorio de confianza', { userAgent: 'open2agents-demo-agent/1.0', firma: { valida: true, operador: 'open2agents', keyid: 'demo-ed25519' } }, { tipo: 'agente', confianza: 'alta', como: 'firma', operador: 'open2agents', señal: 'firma_valida' }],
  // Firman también los rastreadores (datos reales de alvarocarpintero.com, nov-dic 2026): no son agentes de compra.
  ['rastreador firmado (AhrefsBot): bot conocido, no agente', { userAgent: 'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)', firma: { valida: true, operador: 'ahrefs.com', keyid: 'k' } }, { tipo: 'bot_conocido', confianza: 'alta', como: 'firma', operador: 'ahrefs.com', señal: 'firma_de_rastreador' }],
  ['auditoría de Ahrefs firmada con un Chrome normal: bot conocido', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', firma: { valida: true, operador: 'ahrefs.com' } }, { tipo: 'bot_conocido', confianza: 'alta', como: 'firma', operador: 'ahrefs.com', señal: 'firma_de_rastreador' }],
  ['Claude-User desde la lista de IPs de Anthropic: agente confirmado', { userAgent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)', redIp: { operador: 'Anthropic', clase: 'bot', producto: 'ClaudeBot, Claude-SearchBot o Claude-User' } }, { tipo: 'agente', confianza: 'alta', como: 'ip_publicada', operador: 'Anthropic' }],
  ['ClaudeBot desde la lista de IPs de Anthropic: bot conocido', { userAgent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)', redIp: { operador: 'Anthropic', clase: 'bot', producto: 'ClaudeBot, Claude-SearchBot o Claude-User' } }, { tipo: 'bot_conocido', confianza: 'alta', como: 'ip_publicada', operador: 'Anthropic' }],
  ['rastreador firmado (ExaSearchBot-Images)', { userAgent: 'Mozilla/5.0 (compatible; ExaSearchBot-Images/1.0; +https://images.crawler.exa.ai)', firma: { valida: true, operador: 'images.crawler.exa.ai' } }, { tipo: 'bot_conocido', como: 'firma' }],
  ['rastreador firmado (ibou-search)', { userAgent: 'Mozilla/5.0 (compatible; ibou-search/2.0; +https://ibou.com/crawlers.html)', firma: { valida: true, operador: 'ibou.io' } }, { tipo: 'bot_conocido', como: 'firma' }],
  ['rastreador firmado sin Mozilla (AprycoBot)', { userAgent: 'AprycoBot/0.1 (+https://apryco.com/bot)', firma: { valida: true, operador: 'apryco.com' } }, { tipo: 'bot_conocido', como: 'firma' }],
  ['bot conocido firmado (DuckDuckBot)', { userAgent: 'DuckDuckBot/1.1; (+http://duckduckgo.com/duckduckbot.html)', firma: { valida: true, operador: 'bot.duckduckgo.com' } }, { tipo: 'bot_conocido', como: 'firma' }],
  ['ChatGPT-User firmado sigue siendo agente (su URL lleva /bot)', { userAgent: CHATGPT_USER, firma: { valida: true, operador: 'OpenAI' } }, { tipo: 'agente', confianza: 'alta', como: 'firma', operador: 'OpenAI' }],
  ['agente firmado con navegador (ChatGPT agent): agente', { firma: { valida: true, operador: 'OpenAI' } }, { tipo: 'agente', como: 'firma' }],
  ['agente firmado con user-agent propio: agente', { userAgent: 'o2a-e2e-agent/1.0', firma: { valida: true, operador: 'http-message-signatures-example.research.cloudflare.com' } }, { tipo: 'agente', como: 'firma' }],
  ['móvil CUBOT firmado no es rastreador', { userAgent: 'Mozilla/5.0 (Linux; Android 12; CUBOT X30 Build/SP1A.210812.016) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', firma: { valida: true, operador: 'agente.example' } }, { tipo: 'agente', como: 'firma' }],
  ['agente con «/bot» en una URL sin esquema sigue siendo agente', { userAgent: 'MyShopAgent/1.0 (+example.com/bot)', firma: { valida: true, operador: 'example.com' } }, { tipo: 'agente', como: 'firma' }],
  ['firma válida de un directorio desconocido', { firma: { valida: true } }, { tipo: 'agente', confianza: 'media', como: 'firma', señal: 'firma_valida' }],
  ['escena: agente que solo se declara (curl con ChatGPT-User)', { userAgent: CHATGPT_USER }, { tipo: 'agente', confianza: 'baja', como: 'user_agent', operador: 'OpenAI' }],
  ['escena: firma falsa con User-Agent de ChatGPT', { userAgent: CHATGPT_USER, firma: { valida: false, operador: 'OpenAI', keyid: 'k' } }, { tipo: 'agente', confianza: 'baja', como: 'user_agent', señal: 'firma_invalida' }],
  ['firma falsa con navegador: no cuenta y sale humano', { firma: { valida: false, operador: 'OpenAI' } }, { tipo: 'humano', como: 'nada', señal: 'firma_invalida' }],
  ['programa con user-agent propio, sin Mozilla/: herramienta', { userAgent: 'o2a-bench-agent/1.0' }, { tipo: 'scraper', confianza: 'baja', como: 'user_agent' }],
  ['navegador antiguo que empieza por Opera/: humano', { userAgent: 'Opera/9.80 (Windows NT 6.1) Presto/2.12.388 Version/12.18' }, { tipo: 'humano', como: 'nada' }],
  ['escena: scraper con ruta de ataque', { ruta: '/wp-login.php' }, { tipo: 'scraper', confianza: 'alta', como: 'comportamiento', señal: 'ruta_de_ataque' }],
  ['ruta .env', { ruta: '/.env' }, { tipo: 'scraper', confianza: 'alta' }],
  ['ruta phpmyadmin', { ruta: '/phpmyadmin/index.php' }, { tipo: 'scraper', confianza: 'alta' }],
  ['ruta .git/config', { ruta: '/.git/config' }, { tipo: 'scraper', confianza: 'alta' }],
  ['escena: scraper con 100 páginas en 10 s', { peticionesUltimoMinuto: 600 }, { tipo: 'scraper', confianza: 'media', como: 'comportamiento', señal: 'ritmo_alto' }],
  ['ritmo justo en el umbral no es scraper', { peticionesUltimoMinuto: UMBRAL_RITMO }, { tipo: 'humano' }],
  ['ritmo por encima del umbral es scraper', { peticionesUltimoMinuto: UMBRAL_RITMO + 1 }, { tipo: 'scraper', confianza: 'media' }],
  ['GPTBot es bot conocido', { userAgent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)' }, { tipo: 'bot_conocido', confianza: 'baja', como: 'user_agent' }],
  ['Googlebot es bot conocido', { userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }, { tipo: 'bot_conocido' }],
  ['ClaudeBot es bot conocido de Anthropic', { userAgent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)' }, { tipo: 'bot_conocido', operador: 'Anthropic' }],
  ['GPTBot es de OpenAI', { userAgent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)' }, { tipo: 'bot_conocido', operador: 'OpenAI' }],
  ['Meta-ExternalFetcher es agente (lo lanza una persona)', { userAgent: 'meta-externalfetcher/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)' }, { tipo: 'agente', operador: 'Meta' }],
  ['Claude-User es agente', { userAgent: 'Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)' }, { tipo: 'agente', confianza: 'baja', operador: 'Anthropic' }],
  ['Perplexity-User es agente', { userAgent: 'Mozilla/5.0 (compatible; Perplexity-User/1.0)' }, { tipo: 'agente', operador: 'Perplexity' }],
  ['curl sin más es una herramienta: scraper de confianza baja', { userAgent: 'curl/8.7.1' }, { tipo: 'scraper', confianza: 'baja', como: 'user_agent', señal: 'ua_herramienta' }],
  ['python-requests es herramienta', { userAgent: 'python-requests/2.32.3' }, { tipo: 'scraper', confianza: 'baja' }],
  ['sin User-Agent: scraper de confianza baja', { userAgent: undefined }, { tipo: 'scraper', confianza: 'baja', señal: 'sin_user_agent' }],
  ['IP de centro de datos sola solo anota la señal', { asn: '16509' }, { tipo: 'humano', señal: 'asn_centro_de_datos' }],
  ['IP de centro de datos con prefijo AS', { asn: 'AS14061' }, { tipo: 'humano', señal: 'asn_centro_de_datos' }],
  ['ruta de ataque gana al User-Agent de ChatGPT', { userAgent: CHATGPT_USER, ruta: '/wp-login.php' }, { tipo: 'scraper', confianza: 'alta' }],
  ['ritmo alto gana al User-Agent de ChatGPT', { userAgent: CHATGPT_USER, peticionesUltimoMinuto: 1000 }, { tipo: 'scraper', confianza: 'media' }],
  ['la firma válida gana al ritmo alto', { firma: { valida: true, operador: 'OpenAI' }, peticionesUltimoMinuto: 1000 }, { tipo: 'agente', confianza: 'alta', señal: 'ritmo_alto' }],
]
