import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clasificar, UMBRAL_RITMO } from '../src/index.ts'
import type { Clasificacion, Señales } from '../src/index.ts'

const NAVEGADOR = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const CHATGPT_USER = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot'
const base: Señales = { userAgent: NAVEGADOR, ruta: '/productos/sudadera', peticionesUltimoMinuto: 3 }

type Esperado = Partial<Pick<Clasificacion, 'tipo' | 'confianza' | 'como'>> & { operador?: string; señal?: string }
const casos: [string, Partial<Señales>, Esperado][] = [
  ['escena: humano navegando con el móvil', {}, { tipo: 'humano', confianza: 'baja', como: 'nada' }],
  ['escena: agente de demo con firma de un directorio de confianza', { userAgent: 'open2agents-demo-agent/1.0', firma: { valida: true, operador: 'open2agents', keyid: 'demo-ed25519' } }, { tipo: 'agente', confianza: 'alta', como: 'firma', operador: 'open2agents', señal: 'firma_valida' }],
  // Firman también los rastreadores (datos reales de alvarocarpintero.com, nov-dic 2026): no son agentes de compra.
  ['rastreador firmado (AhrefsBot): bot conocido, no agente', { userAgent: 'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)', firma: { valida: true, operador: 'ahrefs.com', keyid: 'k' } }, { tipo: 'bot_conocido', confianza: 'alta', como: 'firma', operador: 'ahrefs.com', señal: 'firma_de_rastreador' }],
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

for (const [nombre, cambios, esperado] of casos) {
  test(`clasificar: ${nombre}`, () => {
    const c = clasificar({ ...base, ...cambios })
    if (esperado.tipo) assert.equal(c.tipo, esperado.tipo)
    if (esperado.confianza) assert.equal(c.confianza, esperado.confianza)
    if (esperado.como) assert.equal(c.como, esperado.como)
    if (esperado.operador) assert.equal(c.agente?.operador, esperado.operador)
    if (esperado.señal) assert.ok(c.señales.includes(esperado.señal), `faltaba la señal ${esperado.señal} en ${c.señales.join(',')}`)
  })
}

test('clasificar: un rastreador firmado se llama por su nombre del user-agent', () => {
  const c = clasificar({ ...base, userAgent: 'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)', firma: { valida: true, operador: 'ahrefs.com', keyid: 'k' } })
  assert.deepEqual(c.agente, { operador: 'ahrefs.com', producto: 'AhrefsBot', keyid: 'k' })
})

test('clasificar: la firma válida pone operador y keyid en agente', () => {
  const c = clasificar({ ...base, firma: { valida: true, operador: 'OpenAI', keyid: 'k1' }, userAgent: CHATGPT_USER })
  assert.deepEqual(c.agente, { operador: 'OpenAI', producto: 'ChatGPT-User', keyid: 'k1' })
})

test('clasificar: un humano no lleva agente', () => {
  assert.equal(clasificar(base).agente, undefined)
})

test('clasificar: no guarda la IP en las señales', () => {
  const c = clasificar({ ...base, ip: '203.0.113.7' })
  assert.ok(!c.señales.some((s) => s.includes('203.0.113.7')))
})

test('clasificar: es determinista', () => {
  const s: Señales = { ...base, userAgent: CHATGPT_USER, asn: '16509', peticionesUltimoMinuto: 70 }
  assert.deepEqual(clasificar(s), clasificar(s))
})

// Un programa que dice ser Chrome pero no manda las cabeceras de un navegador: así llegó el fetcher de Gemini
// a alvarocarpintero.com (Chrome/124, accept */*, sin sec-fetch ni idioma; 25 páginas en un segundo).
test('navegador falso: dice ser Chrome y no manda cabeceras de navegador → automatización, sin cortar', () => {
  const c = clasificar({ ruta: '/', peticionesUltimoMinuto: 1, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36', cabecerasNavegador: { secFetch: false, idioma: false } })
  assert.equal(c.tipo, 'scraper')
  assert.equal(c.confianza, 'baja', 'baja: se apunta, pero no se bloquea')
  assert.ok(c.señales.includes('navegador_falso'))
})

test('navegadores de verdad no son navegador falso: Safari y Firefox (sin sec-ch-ua), y Safari antiguo (sin sec-fetch)', () => {
  const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
  for (const cab of [{ secFetch: true, idioma: true }, { secFetch: false, idioma: true }, { secFetch: true, idioma: false }]) {
    const c = clasificar({ ruta: '/', peticionesUltimoMinuto: 1, userAgent: ua, cabecerasNavegador: cab })
    assert.equal(c.tipo, 'humano', JSON.stringify(cab))
    assert.ok(!c.señales.includes('navegador_falso'))
  }
  // Sin el dato (quien usa core sin mirar cabeceras), como antes.
  assert.equal(clasificar({ ruta: '/', peticionesUltimoMinuto: 1, userAgent: ua }).tipo, 'humano')
})

test('navegador falso no tapa lo que ya se sabía: un bot o un agente declarado siguen siéndolo', () => {
  const sin = { secFetch: false, idioma: false }
  assert.equal(clasificar({ ruta: '/', peticionesUltimoMinuto: 1, userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', cabecerasNavegador: sin }).tipo, 'bot_conocido')
  assert.equal(clasificar({ ruta: '/', peticionesUltimoMinuto: 1, userAgent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot', cabecerasNavegador: sin }).tipo, 'agente')
})

// #111: las comprobaciones de Open2Agents no cuentan como visitantes de la tienda
const UA_COMPROBACION_GPTBOT = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot) Open2Agents-Comprobacion/1.0'
test('#111: el instalador y el diagnóstico salen como «Open2Agents (comprobación)», no como scraper', () => {
  for (const ua of ['Mozilla/5.0 (open2agents-instalador)', 'Mozilla/5.0 (compatible; Open2Agents-Revision/1.0; +https://open2agents.com)', UA_COMPROBACION_GPTBOT]) {
    const c = clasificar({ userAgent: ua, ruta: '/', peticionesUltimoMinuto: 1, redIp: null } as Señales)
    assert.equal(c.tipo, 'bot_conocido', ua)
    assert.equal(c.agente?.operador, 'Open2Agents', ua)
  }
})
test('#111: la comprobación con el nombre de GPTBot desde una IP que no es de OpenAI no es un suplantador', () => {
  const c = clasificar({ userAgent: UA_COMPROBACION_GPTBOT, ruta: '/', peticionesUltimoMinuto: 1, redIp: null } as Señales)
  assert.ok(!c.señales.includes('ip_no_es_del_operador'))
})
test('#111: una herramienta con «open2agents» en el user-agent sigue siendo scraper (y se le aplica su límite)', () => {
  for (const ua of ['python-requests/2.31 open2agents', 'curl/8 Open2Agents-Comprobacion/1.0'])
    assert.equal(clasificar({ userAgent: ua, ruta: '/', peticionesUltimoMinuto: 50 } as Señales).tipo, 'scraper', ua)
})
test('#111: llevar «open2agents» en el user-agent no salta el ritmo ni las rutas de ataque', () => {
  assert.equal(clasificar({ userAgent: 'open2agents', ruta: '/', peticionesUltimoMinuto: UMBRAL_RITMO + 1 } as Señales).tipo, 'scraper')
  assert.equal(clasificar({ userAgent: 'open2agents', ruta: '/wp-login.php', peticionesUltimoMinuto: 1 } as Señales).tipo, 'scraper')
})
