<a href="https://open2agents.com"><img src=".github/assets/banner.png" alt="@open2agents/core: el núcleo, abierto. Clasifica, verifica, decide." width="100%"></a>

<p align="center">
  <a href="https://github.com/open2agents/core/actions/workflows/ci.yml"><img src="https://github.com/open2agents/core/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/tests-242-1F7A4D?style=flat-square" alt="242 tests">
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2024-0A0B0C?style=flat-square" alt="Node ≥ 24">
  <img src="https://img.shields.io/badge/firma-ES256-0A0B0C?style=flat-square" alt="ES256">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licencia-Apache--2.0-41484D?style=flat-square" alt="Apache-2.0"></a>
</p>

<p align="center"><a href="https://open2agents.com"><b>open2agents.com</b></a> · <a href="REFUTACION.md">Ronda de ataques</a> · <a href="TESTING.md">Cómo se prueba</a> · <a href="INTEGRACION.md">Integrarlo</a></p>

# @open2agents/core

El núcleo de [open2agents](https://open2agents.com): funciones puras (sin red, sin base de datos, sin LLM) que deciden qué hacer cuando alguien compra en una tienda online. Distinguen a una persona, a un agente que viene a comprar y a un scraper; verifican el permiso firmado del agente (mandatos con los nombres de [AP2](https://github.com/google-agentic-commerce/AP2), firma ES256); deciden si la compra pasa, se pregunta a la persona o se bloquea, y dejan un expediente encadenado por hash de cada decisión.

> **Estado: prototipo.** Nació en el Start Camp 2026 (Mad Tech Campus, noviembre de 2026). Tiene 242 tests, incluida una ronda de ataques documentada en [`REFUTACION.md`](REFUTACION.md), pero **no ha pasado una auditoría**: no lo uses todavía para dinero de verdad. El código y la documentación están en español.

<img src=".github/assets/cifras.png" alt="242 tests, 107 ataques con nombre, unos 11 millones de casos de fuzz, una dependencia, Apache-2.0" width="100%">

## Cómo decide

<img src=".github/assets/flujo.png" alt="Clasificar, verificar el mandato, decidir y dejar expediente" width="100%">

Lo mismo, en llamadas:

```mermaid
sequenceDiagram
    autonumber
    participant A as Agente
    participant T as Tienda con aduana
    participant C as core
    A->>T: checkout con mandato firmado, JWS ES256
    T->>C: clasificar(userAgent, ruta, ritmo, firma)
    C-->>T: humano, agente, bot_conocido o scraper
    T->>C: visar(token, carrito, usados, politica)
    Note over C: verifica el mandato, decide y gasta el jti en una sola llamada síncrona
    C-->>T: aprobado, pide_permiso o bloqueado, con motivos
    T->>C: crearExpediente(decision, hash anterior)
    T-->>A: la compra pasa, se pregunta al dueño o se bloquea
```

## Probarlo

Node 24 o superior, que ejecuta TypeScript sin compilar.

```sh
npm install
npm test
```

## Uso

```ts
import { clasificar, visar, crearExpediente, POLITICA_POR_DEFECTO } from '@open2agents/core'
import { CARRITO_DEMO, EMISORES_CONFIANZA_DEMO, crearMandatosDemo } from '@open2agents/core/demo-mandatos'

const c = clasificar({ userAgent, ruta, peticionesUltimoMinuto, firma })        // firma: lo que diga verificarFirma()
const { mandato: v, decision: d } = visar({ token, ahora: Date.now(), emisoresConfianza: EMISORES_CONFIANZA_DEMO, usados, clasificacion: c, carrito, politica: POLITICA_POR_DEFECTO })
const e = crearExpediente({ clasificacion: c, carrito, mandato: v?.ok ? v.mandato : undefined, decision: d }, ultimo?.hash)
```

`visar` es `verificarMandato` + `decidir` + `usados.add(jti)` (solo si sale `aprobado`) en **una llamada síncrona**, para que no quepa un `await` entre verificar y apuntar. Las cinco funciones del contrato siguen ahí para quien las quiera por separado; `test/escenas.test.ts` las usa una a una con todas las escenas de la demo. Más detalle para la API y el panel en [`INTEGRACION.md`](INTEGRACION.md).

> **Ojo con el un solo uso: nada de `await` entre verificar y apuntar el `jti`.** Con `visar` no puede pasar. Si se usan `verificarMandato`, `decidir` y `usados.add` por separado tienen que ir seguidos, sin `await` en medio: con un servidor de prueba y 300 peticiones a la vez con el mismo mandato, así sale **1** aprobado; con un `await` de pocos milisegundos entre verificar y apuntar salieron **5, 6 y 11**. En Workers, `usados` tiene que vivir en **un** Durable Object (que serializa las peticiones) y el `fetch` o la lectura que haga falta va **antes** de `visar`, nunca entre medias. `usados` crece sin límite: se pueden borrar los `jti` cuyo `exp` ya pasó (como mucho 30 días).

## Decisiones

### `verificarMandato` es síncrona, como dice el contrato

`jose` verifica con promesas, así que **`jose` solo se usa para emitir** (`emitirMandato`, que ya es `async` en el contrato). Para verificar se usa `node:crypto` (`createPublicKey` + `verify` con `dsaEncoding: 'ieee-p1363'`), que es síncrono y está en Node ≥ 24 y en Cloudflare Workers con `nodejs_compat`. La firma del contrato no cambia.

Solo se acepta `alg: "ES256"` exacto. Se rechazan `none`, `HS*`, cualquier otro `alg`, la cabecera `crit` y `b64`.

### Cómo se identifica un emisor

Cada entrada de `emisoresConfianza` es **`<iss>#<huella>`**, donde la huella es el thumbprint RFC 7638 (SHA-256, base64url) de su clave pública EC P-256. `idEmisor(iss, jwk)` la calcula.

- El mandato lleva su clave pública en la cabecera (`jwk`) y su emisor en `iss`. `kid` se ignora.
- Se calcula `iss#huella(jwk)` y tiene que estar en la lista. Si no está: **`emisor_no_confiable`, aunque la firma sea válida**. Así un agente no puede emitirse su propio mandato ni usar el `iss` de otro.
- Luego se comprueba la firma con esa clave. Si no cuadra, también `emisor_no_confiable`.
- `EMISORES_CONFIANZA_DEMO` trae la entrada del emisor de demo (`open2agents.demo`).

### `ahora`, `exp` y el un solo uso

- `ahora` vale en milisegundos (`Date.now()`) o en segundos: por encima de 10¹¹ se toma como milisegundos. Un `ahora` anterior a septiembre de 2020 (`AHORA_MINIMO_S`, por ejemplo `0` o `performance.now()`) falla cerrado.
- `exp` va siempre en segundos (JWT). Un `exp` en milisegundos, ausente, decimal o que no es número: `sin_mandato`. `exp <= ahora`: `mandato_caducado`. Un `exp` a más de 30 días de `ahora` (`MAX_VIDA_S`): `sin_mandato`, para que un emisor de confianza no pueda emitir mandatos eternos. Si `ahora` no es un número válido, falla cerrado (`mandato_caducado`).
- `verificarMandato` **no toca** `usados`: lo apunta quien llama cuando la compra pasa (si no, un mandato rechazado por otra cosa quedaría quemado). Si `usados` no tiene un método `has` (por ejemplo una lista), falla cerrado (`mandato_usado`). Vale un `Set` de otro realm.
- `emitirMandato` lanza un `TypeError` si le pasas algo que `verificarMandato` rechazaría (`exp` en milisegundos, un abierto con `checkout_hash`, importes decimales…).

### El mandato en el token (nombres de AP2)

```json
{ "iss": "open2agents.demo", "vct": "mandate.checkout.open.1", "jti": "…", "exp": 1794164400,
  "checkout": { "allowed_merchants": ["tienda.demo"],
                "line_items": [{ "id": "linea-1", "acceptable_items": [{ "id": "<variante_id>", "title": "…" }], "quantity": 1 }] },
  "payment": { "amount_range": { "max": 13400, "currency": "EUR" } } }
```

El cerrado (`mandate.checkout.1`) lleva además `checkout_hash` = `hashCarrito(carrito)`. Un abierto con `checkout_hash` o un cerrado sin él se rechazan (`sin_mandato`). Listas de más de 100 elementos o tokens de más de 16 KB, también.

Este es el formato JWS (con `jwk` en la cabecera). El de los emisores de carteras y bancos es el de AP2 v0.2, abajo. Los dos dan `nivel: 'mandato_emisor'` en `probarMandatoEmisor`.

### Mandatos de AP2 v0.2 (SD-JWT)

`verificarMandato(token, ahora, emisores, usados, contexto)` distingue el formato por la forma del token: si lleva `~` es una cadena SD-JWT de [AP2 v0.2](https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/agent_authorization.md) (Delegate SD-JWT); si no, el JWS propio. Para AP2 hace falta `contexto: { tienda, carrito, pago?, claveCheckout?, checkoutJwt?, nonce? }`: el mandato se comprueba contra la tienda y el carrito que calcula la tienda, no contra lo que diga el agente. Sin contexto: `sin_mandato` (`detalle: 'sin_contexto'`).

La cadena tiene dos saltos, `raíz~d1~…~~cierre~d1~…~`:

1. **Raíz** (`typ` ausente, `dc+sd-jwt` o `vc+sd-jwt`), firmada por el emisor (ES256, `kid` en la cabecera). Su `delegate_payload` es el mandato abierto `mandate.checkout.open.1`, con `constraints`, `exp` y la clave del agente en `cnf`.
2. **Cierre** (`typ: kb+sd-jwt`), firmado con la clave `cnf`. Lleva `aud`, `nonce`, `iat` y `sd_hash` (el hash de la raíz con sus divulgaciones). Su `delegate_payload` es el mandato cerrado `mandate.checkout.1` con el `checkout_hash`.

Qué se comprueba, en orden (y el `motivo` si falla; `detalle` dice el paso exacto):

| Paso | Si falla |
|---|---|
| El `kid` de la raíz está en la lista de emisores y su firma ES256 cuadra | `emisor_no_confiable` |
| La raíz no lleva `typ` (así la emite el SDK de AP2, `header_parameters` con `typ=None`), o lleva `dc+sd-jwt` / `vc+sd-jwt`. Un `typ` de cierre (`kb+…`) o cualquier otro (también el `example+sd-jwt` de los ejemplos del spec) no vale | `sin_mandato` (`raiz_es_cierre`, `typ_raiz`) |
| Exactamente dos saltos: no se admiten saltos intermedios (`kb+sd-jwt+kb`) | `sin_mandato` (`cadena_larga`) |
| Divulgaciones (RFC 9901): cada una casa con un digest firmado (`_sd` o `{"...": d}`, algoritmo `_sd_alg`), ninguna repetida ni suelta, y ningún digest sale dos veces en la carga aunque no se divulgue | `sin_mandato` |
| Hay cierre, firmado con la clave `cnf`, con `sd_hash` de esta raíz | `sin_mandato` (`sin_kb`, `firma_kb`, `sd_hash`) |
| `aud` es esta tienda (con o sin `https://` y `www.`) | `fuera_de_mandato:tienda` |
| Si la tienda dio un nonce (`contexto.nonce`), el `nonce` del cierre es ese | `sin_mandato` (`nonce_esperado`) |
| `exp` del abierto en el futuro (y a menos de 30 días); `iat` del cierre de hace menos de 5 minutos | `mandato_caducado` |
| Los reclamos preestablecidos del abierto llegan iguales al cerrado | `sin_mandato` |
| `checkout.allowed_merchants`: el `website` de algún comercio divulgado es esta tienda | `fuera_de_mandato:tienda` |
| `checkout.line_items`: flujo máximo exacto (cada línea con su cantidad, cada unidad del carrito en una línea) | `fuera_de_mandato:linea` / `:cantidad` |
| Una restricción de tipo desconocido (lo pide AP2) | `sin_mandato` |
| El mandato no se ha usado (`usados` tiene `ap2:<hash de la raíz>`) | `mandato_usado` |
| `checkout_hash` = hash del `checkout_jwt`; si la tienda firma checkouts, que sea suyo, de este carrito y no caducado | `fuera_de_mandato:linea` |
| Si viene `pago` (Payment Mandate): misma cadena, `transaction_id` = `checkout_hash`, `payment_amount` = total del carrito, `payment.amount_range` y `payment.allowed_payees` | `fuera_de_mandato:importe` / `:tienda` |

**Importes en céntimos.** `payment_amount.amount` y `amount_range.max/min` van en unidades menores de ISO 4217, como `Carrito.total` (AP2 v0.2, `code/sdk/schemas/ap2/types/amount.json`: «Amount in minor units, according to the ISO-4217 spec»; `payment_mandate.json`: «integer minor units per ISO 4217, e.g., 27999 = $279.99»). **Sin Payment Mandate no hay límite de importe**: el resultado lo dice con `ap2.sin_limite_importe: true` (y `prueba.limites.sin_limite_importe` en `probarMandatoEmisor`). El mandato de checkout fija productos y cantidades, no precios; quien integre decide si eso le basta o pone un tope.

**Rechazo estricto:** sin `allowed_merchants` (`fuera_de_mandato:tienda`, `detalle: 'sin_allowed_merchants'`) o sin `line_items` (`fuera_de_mandato:linea`, `detalle: 'sin_line_items'`) el mandato se rechaza, aunque AP2 los permita opcionales: un mandato que no dice dónde ni qué no autoriza una compra sin preguntar a la persona. Un mandato abierto vale para **una** compra (AP2 no permite repartirlo entre varios checkouts): el `jti` que devuelve es el hash de la raíz, así que otro cierre con otro `nonce` sobre la misma raíz también sale `mandato_usado`. Pero `usados` es de cada tienda: **un mandato abierto con varias tiendas en `allowed_merchants` se puede gastar una vez en cada una** (cada cierre lleva el `aud` de su tienda). Para una sola compra en total, el emisor tiene que poner una sola tienda. Como en el formato propio, `verificarMandato` no apunta el `jti`: lo hace quien deja pasar la compra.

El resultado es un `MandatoVerificado` de `tipo: 'abierto'` (con `tiendas`, `lineas` y, si hubo Payment Mandate, `max_total`), así que `decidir` lo trata igual que uno propio, más `ap2: { kid, checkout_hash, checkout_firmado, aud, nonce, iat, pago? | sin_limite_importe }`.

**Emisores de confianza.** AP2 no define un JWKS: cada verificador tiene su lista. `leerEmisoresMandato(texto)` lee la variable `O2A_EMISORES_MANDATO`: idEmisor del formato JWS separados por comas (como hasta ahora), o JSON `{ "<kid>": { "nombre": "…", "jwk": { EC P-256 } } }` para emisores de AP2 (o una lista que mezcle las dos cosas). La lista por defecto de AP2 está vacía (`EMISORES_AP2_POR_DEFECTO`).

**El checkout firmado por la tienda.** AP2 ata el mandato cerrado a un `checkout_jwt` que firma el comercio. Flujo:

1. La instalación tiene un par de claves P-256 (`crearClaveCheckout()`; la privada se guarda como secreto).
2. Cuando el agente va a pagar, la tienda calcula el carrito y le da `firmarCheckout(carrito, privada, { ahora })`: un JWT ES256 con la forma de checkout de UCP, `o2a_carrito = hashCarrito(carrito)` y 15 minutos de vida.
3. El agente pone ese JWT en el mandato cerrado (`checkout_jwt`, divulgado) y su `checkout_hash` (`hashCheckout(jwt)`), y lo cierra con su clave `cnf`.
4. Al pagar, la tienda verifica con `contexto.claveCheckout` (la pública): firma suya, hash igual, mismo carrito, no caducado. Entonces `ap2.checkout_firmado` es `true`. Sin `claveCheckout`, el mandato puede valer igual por sus restricciones, pero `checkout_firmado` queda en `false`.

**Para la puerta de compra**, `probarMandatoEmisor(token, { ahora, emisores, usados, tienda, carrito, … })` hace todo lo anterior más la cobertura de `decidir` y devuelve el tipo común de la aprobación: `{ ok: true, prueba: { nivel: 'mandato_emisor', via: 'mandato', emisor, formato: 'ap2' | 'jws', limites, jti, checkout_firmado, mandato } }` o `{ ok: false, motivo, detalle }`. `nivel` y `via` usan los tipos `NivelAprobacion` y `ViaAprobacion` de `Aprobacion`. El JWS antiguo (con `jwk` en la cabecera, de un idEmisor de la lista) se sigue verificando y sale igual, con `formato: 'jws'`. La confianza de «confía en esta tienda» (`passkey` / `confianza`) no sale de aquí: la da el servicio central de aprobaciones.

**Por qué `node:crypto` y no WebCrypto.** `verificarMandato` es síncrona por contrato (`visar` también) y WebCrypto solo da promesas. El SD-JWT (`src/sd-jwt.ts`) va con `node:crypto` (`createHash`, `verify` con `ieee-p1363`), como el resto de core, sin `Buffer` y sin dependencias nuevas: está en Node ≥ 24 y en Workers con `nodejs_compat`.

**Vectores.** `test/vectores-ap2.json` trae los tres ejemplos codificados de `docs/ap2/checkout_mandate.md` (commit `e1ea56d`): se parten y sus divulgaciones casan con los digests del spec, pero su clave de emisor no se publica, así que no sirven para comprobar la firma. Los vectores firmados son los de `demo-mandatos` (`crearMandatoAp2Demo`, `crearPagoAp2Demo`, claves `CLAVES_AP2_DEMO`, emisor `KID_AP2_DEMO`). Todavía no hay mandatos de AP2 de producción con los que probar.

### Qué hace `decidir`

| Quién | Qué sale |
|---|---|
| `humano` | `humano`, sin motivos. Nunca se le aplica nada |
| `scraper` de confianza **alta** (rutas de ataque, aunque traiga firma válida: entonces lleva `agente` con el operador) | `scrapers: 'bloquear'` → `bloqueado` (`regla:scraper`); `'limitar'` → `pide_permiso` (`regla:scraper_limitar`); `'dejar'` → como un agente |
| `scraper` de confianza **media o baja** | Nunca `bloqueado`. Sin mandato válido → `pide_permiso` (`regla:scraper_reto`, o `regla:scraper_limitar`). Con mandato válido, o con `'dejar'` → como un agente, y una regla `bloquear` se queda en `pide_permiso` |
| `agente`, `bot_conocido` o cualquier otra cosa | Motivos del mandato + carrito + reglas. Sin motivos → `aprobado`; con alguno → `pide_permiso`; si salta una regla `bloquear` → `bloqueado` |

- **Mandato:** `null` → `sin_mandato`; `{ motivo }` → ese motivo (solo los cuatro de verificación; cualquier otra cosa cuenta como `sin_mandato`).
- **Tienda:** el abierto tiene que traer `tiendas` y la del carrito tiene que estar (se comparan sin mayúsculas, sin `https://` y sin barra final).
- **Líneas:** por `variante_id`, **exacto** (sin pasar a minúsculas ni normalizar Unicode). El abierto tiene que traer `lineas`. Las unidades de la misma variante se suman aunque vengan en varios ítems, y una variante que aparece en varias líneas puede repartirse entre ellas (flujo máximo), nunca pasar de la suma.
- **Importe:** si hay `max_total`, misma moneda y total ≤ importe. El total que cuenta es el mayor entre el declarado y el recalculado.
- **Cerrado:** su `checkout_hash` tiene que ser el del carrito; si no, `fuera_de_mandato:linea`. `tiendas` y `lineas` solo se miran si vienen.
- **Carrito:** si el total no cuadra con los ítems, hay cantidades que no son enteros de 1 a 10 000, precios negativos o decimales, la moneda no es `EUR`, está vacío o tiene más de 200 ítems → `regla:carrito_invalido` (nunca `aprobado`). El carrito tiene que llegar recalculado con el catálogo; `core` no ve el catálogo.
- **Política incompleta:** `politicaEfectiva(p)` es lo que se usa de verdad: `modo` que no sea `'observar'` es `proteger`, `scrapers` desconocido es `bloquear` y **si falta `reglas` (o la política entera) se usan las de `POLITICA_POR_DEFECTO`**, para que "no devolvible" no desaparezca si la configuración no carga. `reglas: []` sí las apaga todas.
- **Reglas:** se aplican aunque el mandato cubra el carrito, en orden; todas las condiciones de `cuando` tienen que cumplirse y un `cuando` vacío no salta nunca. `primera_compra_del_dueno: true` **salta siempre** si la regla está activa: `core` no recibe quién es el dueño, así que ante la duda confirma (falla cerrado; viene apagada). Las reglas de la tienda con un id reservado por `core` (`scraper`, `scraper_reto`, `scraper_limitar`, `carrito_invalido`, `error_interno`, `observar:*`, sin distinguir mayúsculas ni espacios) se ignoran, para que no se confundan con los motivos de `core`. En atributos la clave no distingue mayúsculas ni espacios, y `valor: false` también casa con `"false"`, `"no"`, `"0"` y `0` (y `true` con `"true"`, `"sí"`, `"si"`, `"yes"`, `"1"` y `1`); un `valor` booleano escrito como texto (`"false"`) cuenta igual. Un atributo que no es texto, número finito o booleano, o más de 100 atributos, hacen el carrito inválido.
- **Rutas de ataque:** WordPress y phpMyAdmin en cualquier segmento (también en ancho completo, `ｗｐ-login.php`); `pma`, `server-status`, `cgi-bin`, `actuator`… solo como primer segmento; cualquier fichero oculto (segmento que empieza por `.`, salvo `.well-known`); copias de código o de bases de datos (`.php.bak`, `.yml.old`, `.php~`, `.sql`, `.sql.gz`…); `etc/passwd` y `vendor/phpunit`; `debug.log` y `error_log` en cualquier segmento (`/wp-content/debug.log`); y un camino de más de 8 192 caracteres. Se decodifica hasta cuatro veces y se juntan las barras repetidas. Una ruta de ataque gana a una firma válida. Si dos reglas se contradicen gana `bloquear`. Ids repetidos salen una vez.
- **`POLITICA_POR_DEFECTO`:** `proteger`, scrapers `bloquear`, y solo `no_devolvible` activa (las demás están, apagadas). Está congelada.
- **`version_reglas`:** `core@<versión>+<12 hex del SHA-256 de la política efectiva en forma canónica>`. No depende del orden de las claves, y distingue `Infinity`, `-Infinity`, `NaN` y `null` (que en JSON saldrían iguales).
- **Nunca lanza:** si algo revienta por dentro (también un *getter* o un `Proxy` que lanza) sale `pide_permiso` con `regla:error_interno`. `clasificar` en ese caso devuelve un scraper de confianza baja con la señal `error_interno`.

### Modo `observar` sin romper el tipo `Decision`

En `observar` la decisión es `humano` para los humanos y **`aprobado` para todo lo demás** (deja pasar), y `motivos` lleva los motivos reales más una marca **`regla:observar:<lo que habría salido>`**. `habriaSido(decision)` devuelve lo que habría pasado (`bloqueado`, `pide_permiso` o `aprobado`). Una regla de la tienda cuyo id empiece por `observar:` se ignora, para que no pueda falsear la marca.

### Expediente

`crearExpediente` se queda solo con los campos del contrato (`clasificacion`, `carrito`, `mandato`, `decision`, `aprobacion`, `pedido_id`, `firma`, `cotejo`) y añade `version_core`, `checkout_hash`, `anterior_hash` (o `null`) y `hash` = SHA-256 de todo lo demás en JSON canónico (claves ordenadas; `__proto__` cuenta como una clave más). El JSON canónico sobrevive a guardarlo y leerlo como JSON, respeta `toJSON` (un `Date` cuenta como su texto ISO) y no tiene límite de profundidad. El expediente devuelto es una copia nueva: cambiar luego el carrito de entrada no lo toca. Es determinista (no mira el reloj: la hora va en `aprobacion.en` si la hay). **Quita el email del carrito** (no hay clave para el HMAC en `core`). `verificarCadena(expedientes, anterior?, cabeza?)` dice el primer índice que no cuadra. Con `cabeza` (el hash del último expediente, guardado aparte), también detecta que se hayan quitado los últimos: devuelve `indice: expedientes.length`.

`cotejo` (opcional; sin él, el hash es el de siempre): el pedido real que avisó la tienda comparado con lo aprobado en la compra. `{ resultado: 'cuadra' | 'no_cuadra' | 'sin_aprobacion', diferencias, compra, via }`: `compra` es el hash del expediente de la compra aprobada y `via` cómo se asoció el pedido a ella (`ref`, la referencia firmada que devuelve la tienda; `ventana`, misma hora e importe, que el webhook solo usa como «posible» y no llega a expediente). Lo rellena el webhook de pedidos de `packages/panel` (`pedidos.ts`); en ese expediente `carrito` es el pedido real.

Valores para lo que se ve en los pedidos, no en las peticiones (la app de Shopify, `apps/shopify`, y el webhook de pedidos):

- `clasificacion.como: 'atribucion'`: el agente sale de lo que la tienda apunta en el pedido. En Shopify, `Order.attribution`, la app o el canal que lo creó, `customerJourneySummary` o el atributo `_o2a_agente`; en el webhook de pedidos, la compra aprobada a la que se asocia el pedido. `señales` dice cuál (`shopify:attribution`, `shopify:utm_source`, `pedido:ref`…).
- `aprobacion.metodo: 'checkout'`: alguien marcó la confirmación en el checkout de la tienda (extensión de checkout de Shopify) y la confirmación llegó **firmada** por el backend de la app, ligada a la tienda y al `checkoutToken` del pedido. Significa «confirmada desde un checkout real de esta tienda», **no** «por una persona»: un agente que maneja un navegador puede marcar la casilla él mismo. Un atributo `_o2a_confirmacion` sin esa firma (lo puede poner cualquiera en el carrito) va como `'declarado_por_agente'`.

### Al pintar

Los textos que salen de `core` (títulos de las líneas del mandato, `operador`, `producto`, `keyid`, títulos del carrito) son datos que pueden venir del agente: **escápalos** en el panel y en la página de aprobación (nada de `innerHTML` con ellos).

### Otras cosas exportadas

`visar`, `MAX_VIDA_S`, `idEmisor`, `hashCarrito`, `habriaSido`, `politicaEfectiva`, `verificarCadena`, `normalizarRuta`, `esRutaDeAtaque`, `normalizarTienda`, `UMBRAL_RITMO` (60 peticiones por minuto), `POLITICA_POR_DEFECTO`, `REGLA_NO_DEVOLVIBLE`, `VCT_ABIERTO`, `VCT_CERRADO`, `VERSION_CORE`. De AP2: `verificarMandatoAp2`, `probarMandatoEmisor`, `emitirMandatoAp2` (y `sd()` para marcar lo divulgable), `leerEmisoresMandato`, `firmarCheckout`, `hashCheckout`, `crearClaveCheckout`, `cuadranLineas`, `dominioDe`, `EMISORES_AP2_POR_DEFECTO`, `VCT_PAGO_ABIERTO`, `VCT_PAGO`, `MAX_TOKEN_AP2`, `MAX_EDAD_CIERRE_S`; tipos `EmisoresMandato`, `EmisorAp2`, `ContextoMandato`, `DatosAp2`, `PruebaMandatoEmisor`, `ResultadoMandatoEmisor`, `NivelAprobacion`, `ViaAprobacion`, `LimitesMandato`. El expediente admite `agente_verificado_por: 'visa' | 'mastercard'` (lo pone la aduana con una firma TAP válida). Tipos de más: `Señales`, `Regla`, `LineaMandato`, `JwkEc`, `ClaveEmisor` (`{ privada, publica }` en JWK EC P-256), `Aprobacion`, `DatosExpediente`, `Expediente`, `ResultadoVerificacion`.

### `demo-mandatos`

`CLAVES_DEMO` son **claves de demo generadas para esto, publicadas en el repo: no sirven para nada real.** `crearMandatosDemo(ahora?, carrito?)` da los seis tokens de la demo: `valido`, `autofirmado`, `caducado`, `fuera_de_importe`, `fuera_de_linea` y `cerrado` (con el `checkout_hash` del carrito). También `CARRITO_DEMO`, `TIENDA_DEMO`, `EMISOR_DEMO`, `EMISORES_CONFIANZA_DEMO` y `lineasPara(carrito)`.

Para AP2: `CLAVES_AP2_DEMO` (emisor, agente y la clave de checkout de la tienda, igual de públicas e inútiles), `KID_AP2_DEMO`, `EMISORES_AP2_DEMO` (los dos formatos), `abiertoAp2Para(carrito, exp, tienda?)`, `crearMandatoAp2Demo(opciones)` y `crearPagoAp2Demo(opciones)`.

## Licencia

[Apache-2.0](LICENSE).
