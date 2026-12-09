import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clasificar, UMBRAL_RITMO } from '../src/index.ts'
import type { Señales } from '../src/index.ts'
import { base, casos, CHATGPT_USER } from './casos-clasificar.ts'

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

test('clasificar: Ahrefs firmado con un Chrome normal se llama Ahrefs y no es agente', () => {
  const c = clasificar({ ...base, firma: { valida: true, operador: 'site-audit.ahrefs.com' } })
  assert.equal(c.tipo, 'bot_conocido')
  assert.equal(c.agente?.producto, 'Ahrefs')
  assert.equal(clasificar({ ...base, firma: { valida: true, operador: 'noahrefs.com' } }).tipo, 'agente')
})

test('clasificar: con una lista de IPs compartida (Anthropic), el user-agent dice quién es', () => {
  const redIp = { operador: 'Anthropic', clase: 'bot' as const, producto: 'ClaudeBot, Claude-SearchBot o Claude-User' }
  const user = clasificar({ ...base, userAgent: 'Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)', redIp })
  assert.deepEqual([user.tipo, user.agente?.producto], ['agente', 'Claude-User'])
  const bot = clasificar({ ...base, userAgent: 'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)', redIp })
  assert.deepEqual([bot.tipo, bot.agente?.producto], ['bot_conocido', 'ClaudeBot'])
  const otro = clasificar({ ...base, redIp })
  assert.deepEqual([otro.tipo, otro.agente?.producto], ['bot_conocido', 'ClaudeBot, Claude-SearchBot o Claude-User'])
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
