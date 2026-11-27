# Integrar `@open2agents/core` en la API y el panel (para Álvaro)

`core` no puede arreglar estas cosas porque pasan fuera de él: en la API, en el panel o en la página de aprobación. Están ordenadas por lo que duele si fallan. Cada una sale de la ronda de pruebas (`REFUTACION.md`); el número entre corchetes es el abierto o el ataque de allí.

Antes de nada: `npm ci && npm test` en la raíz tiene que dar todo verde (`packages/core`: 242 tests, menos de un segundo).

## El checkout, de punta a punta

Así queda la ruta del checkout con todo lo de abajo aplicado. Es Hono sobre Node, pero lo que importa es el orden de las llamadas:

```ts
import { clasificar, visar, crearExpediente, emitirMandato, hashCarrito, POLITICA_POR_DEFECTO } from '@open2agents/core'
import type { Carrito, Expediente, Politica } from '@open2agents/core'
import { CLAVES_DEMO, EMISOR_DEMO, EMISORES_CONFIANZA_DEMO, TIENDA_DEMO } from '@open2agents/core/demo-mandatos'

const usados = new Set<string>()
const expedientes: Expediente[] = []
let cabeza: string | null = null

app.post('/api/checkout', async (c) => {
  const cuerpo = await c.req.json().catch(() => null)
  const carrito = await carritoDelCatalogo(cuerpo)
  const politica: Politica | undefined = await cargarPolitica().catch(() => undefined)
  const firma = await verificarFirma(c.req.raw)
  const peticiones = contarUltimoMinuto(firma?.valida ? `clave:${firma.keyid}` : `ip:${ipDe(c)}`)

  const clasificacion = clasificar({ userAgent: c.req.header('user-agent'), ruta: new URL(c.req.url).pathname, peticionesUltimoMinuto: peticiones, firma })
  const { mandato, decision } = visar({
    token: mandatoDe(c), ahora: Date.now(), emisoresConfianza: EMISORES_CONFIANZA_DEMO,
    usados, clasificacion, carrito, politica: politica ?? POLITICA_POR_DEFECTO,
  })

  const e = crearExpediente({ clasificacion, carrito, mandato: mandato?.ok ? mandato.mandato : mandato ? { motivo: mandato.motivo } : null, decision }, cabeza ?? undefined)
  expedientes.push(e)
  cabeza = e.hash

  if (decision.decision === 'humano' || decision.decision === 'aprobado') return c.json({ ok: true, expediente: e.hash })
  if (decision.decision === 'bloqueado') return c.json({ ok: false, decision }, 403)
  return c.json({ ok: false, decision, aprobar_en: await enlaceDeAprobacion(carrito) }, 402)
})
```

Lo que tienes que poner tú: `carritoDelCatalogo`, `cargarPolitica`, `verificarFirma`, `contarUltimoMinuto`, `ipDe`, `mandatoDe` y `enlaceDeAprobacion`. Abajo está qué tiene que hacer cada una.

## Lo que hay que hacer, por orden

### 1. Usa `visar`, no verificar y apuntar por separado [abierto 10]

**Por qué:** si entre `verificarMandato` y `usados.add` hay un `await` (leer la base de datos, llamar a otra API, lo que sea), el mismo mandato se aprueba varias veces. Con 300 peticiones a la vez salieron 5, 6 y 11 compras con un solo mandato.

**Qué hacer:**
- Usa `visar(...)`. Verifica, decide y apunta el `jti` en una llamada síncrona, y solo lo apunta si sale `aprobado`. Así un mandato rechazado por otra cosa no queda quemado.
- Todo lo asíncrono (leer el cuerpo, la política, la firma) va **antes** de `visar`.
- `usados` tiene que ser **uno solo** para todas las peticiones:
  - Node con un proceso: un `Set` del módulo vale.
  - Varios procesos o Workers: un Durable Object, o un `SET NX` en Redis. Ojo: en ese caso `has`/`add` dejan de ser síncronos y habría que reservar el `jti` antes de llamar a `visar`. Para la demo, un solo proceso.
- Si `usados.add` lanza, `visar` falla cerrado (`pide_permiso`, `mandato_usado`).
- Los `jti` se pueden borrar pasado su `exp` (`mandato.mandato.exp`), que como mucho queda a 30 días.

### 2. El carrito sale del catálogo, nunca del agente [abierto 3]

**Por qué:** `core` comprueba que el carrito cuadre (total = suma, cantidades enteras, moneda EUR), pero no ve el catálogo. Si el agente manda `precio: 1`, `core` se lo cree.

**Qué hacer:** `carritoDelCatalogo` coge del cuerpo **solo** `variante_id` y `cantidad`. Precio, título y atributos (sobre todo `devolvible`) salen del catálogo, y `total` se recalcula. Una variante que no está en el catálogo es un 400, no un ítem con precio 0.

```ts
async function carritoDelCatalogo(cuerpo: any): Promise<Carrito> {
  const items = (Array.isArray(cuerpo?.items) ? cuerpo.items : []).map((it: any) => {
    const v = CATALOGO.get(String(it?.variante_id))
    if (!v) throw new HTTPException(400, { message: 'variante desconocida' })
    return { variante_id: v.id, titulo: v.titulo, cantidad: Number(it?.cantidad), precio: v.precio, atributos: { devolvible: v.devolvible } }
  })
  return { id: String(cuerpo?.cart_id ?? crypto.randomUUID()), tienda: TIENDA_DEMO, moneda: 'EUR', items, total: items.reduce((s, it) => s + it.cantidad * it.precio, 0) }
}
```

Precios en **céntimos enteros** (5900, no 59.00): un decimal sale `carrito_invalido`.

### 3. `ahora` es `Date.now()` [Z03]

Milisegundos o segundos valen. `performance.now()`, `0` o una fecha de antes de 2020 fallan cerrado (`mandato_caducado`). En los tests, una fecha fija.

### 4. La firma solo cuenta si la has verificado tú [R02]

**Por qué:** `clasificar` se fía de `firma.valida`. Si viene de una cabecera que pone el cliente (`X-Firma-Valida: true`), cualquiera es "agente de confianza alta".

**Qué hacer:**
- `verificarFirma` comprueba la firma de verdad (Web Bot Auth en P1; en la demo, lo que tengáis) y devuelve `{ valida, operador, keyid }`, o `undefined` si no hay firma.
- El ritmo (`peticionesUltimoMinuto`) lo cuenta el servidor, por clave si hay firma válida y por IP si no. Nunca lo dice el cliente.

### 5. El mandato llega por una sola vía

`mandatoDe(c)` lee el token de un sitio fijo, por ejemplo `Authorization: Mandate <token>` o `cuerpo.mandato`, y si no hay devuelve `null`. Más de 16 KB es `sin_mandato` (`MAX_TOKEN`); se puede cortar antes, en el servidor.

### 6. La política: si no carga, `undefined`, nunca `{ reglas: [] }` [R05]

- `politica: undefined`, o sin `reglas`: se aplican las reglas por defecto ("no devolvible" sigue confirmando).
- `reglas: []`: las apaga **todas**. Solo debe salir de que la tienda lo haya elegido en el panel.

**En el panel:**
- **No actives `primera_compra` en la demo.** Como `core` no sabe quién es el dueño, una regla de primera compra activa confirma **siempre** (falla cerrado) [abierto 4].
- No dejes crear reglas con ids `scraper`, `scraper_reto`, `scraper_limitar`, `carrito_invalido`, `error_interno` u `observar:…`: `core` las ignora [abierto 7]. Mejor que el panel lo diga a que la regla no haga nada.
- Si el valor de una regla de atributo viene de un `<select>` como texto (`"false"`), vale igual que el booleano [Z06].

### 7. Escapa todo lo que pintes [revisor 12c]

**Por qué:** títulos del carrito, títulos de las líneas del mandato (los pone quien emite), `operador` y `producto` del agente, `version_reglas`, motivos… todo llega tal cual. Un título `<img src=x onerror=…>` en la página de aprobación o en el panel es XSS.

**Qué hacer:** con `hono/html`, interpola siempre con `` html`…${valor}…` ``, que escapa, y nunca con `raw()`. En JSX/React, nunca `dangerouslySetInnerHTML`.

### 8. La página de aprobación y el mandato cerrado

Cuando el humano aprueba (código de un solo uso en la demo):
- Enséñale el carrito **recalculado del catálogo** (punto 2), no el que mandó el agente.
- Emite el cerrado atado a **ese** carrito, con vida corta. Que no pase de 30 días (`MAX_VIDA_S`), o `verificarMandato` lo rechaza.
- El agente reintenta el checkout con el cerrado. Si el carrito cambia en una sola unidad o un céntimo, el hash ya no cuadra y sale `fuera_de_mandato:linea`. Es lo que se busca.

```ts
const cerrado = await emitirMandato({ tipo: 'cerrado', emisor: EMISOR_DEMO, tiendas: [TIENDA_DEMO], checkout_hash: hashCarrito(carrito), exp: Math.floor(Date.now() / 1000) + 15 * 60 }, CLAVES_DEMO.emisor)
```

Guarda la aprobación en el expediente: `aprobacion: { resultado: 'aprobado', en: Date.now(), metodo: 'codigo', mandato_cerrado: cerrado }`.

### 9. Expedientes: guarda la cabeza aparte [abierto 2]

**Por qué:** el encadenado detecta que se toque un expediente, pero no que se quiten los últimos.

**Qué hacer:**
- Guarda el hash del último (`cabeza`) en otro sitio que la lista. En la demo vale mostrarlo en el panel; en producción, publicarlo o sellarlo fuera.
- Para comprobar la cadena, `verificarCadena(expedientes, null, cabeza)`. Si faltan los últimos, devuelve `{ ok: false, indice: expedientes.length }`.
- Los expedientes se crean **en serie**, cada uno con el `hash` del anterior. Si dos peticiones a la vez leen la misma `cabeza`, la cadena se bifurca: sin `await` entre leer `cabeza`, `crearExpediente` y guardar (como en el ejemplo de arriba).
- `crearExpediente` quita el email. Si queréis buscar por email, guarda un HMAC con una clave de la API, nunca el email en claro dentro del expediente.

### 10. Modo `observar` en el panel

En `observar` todo lo que no es humano sale `aprobado`. Lo que habría pasado está en `habriaSido(decision)` (`bloqueado`, `pide_permiso` o `aprobado`), y es lo que el panel tiene que enseñar ("habríamos bloqueado 12 compras").

### 11. Qué hacer con cada decisión

| `decision` | API | Panel |
|---|---|---|
| `humano` | Sigue el checkout normal | No hace falta enseñarlo |
| `aprobado` | Sigue el checkout | Agente con mandato, verde |
| `pide_permiso` | 402 con el enlace o QR de aprobación | Ámbar, con los `motivos` |
| `bloqueado` | 403 | Rojo |

Si `motivos` trae `regla:error_interno`, algo de la entrada reventó dentro de `core`. Sale `pide_permiso` a propósito, pero conviene apuntarlo en el log.

## Qué no hay que hacer

- No mutes el carrito ni el mandato después de `crearExpediente` esperando que cambie el expediente: es una copia.
- No uses las claves de `demo-mandatos.ts` fuera de la demo. Son públicas.
- No llames a `decidir` con un mandato que no salga de `verificarMandato` o `visar`: `decidir` se fía de lo que le pasas.
