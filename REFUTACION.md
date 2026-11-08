# Ronda de refutación de `@open2agents/core`

8 nov 2026. Hecha después de tener todo en verde. Dos partes: mis propios ataques (cada uno es un test de `test/refutacion.test.ts`, con el mismo código) y un revisor independiente que solo recibió la ruta del paquete, el contrato público de las funciones y una revisión de expertos del diseño. Cada fallo que se encontró se reprodujo primero con un test en rojo, luego se arregló sin cambiar el contrato, y el test queda como regresión.

Leyenda: **Rompía** = el test falló contra el código de entonces. **Aguanta** = pasó a la primera.

## 1. Mandato (JWS)

| # | Ataque | Resultado | Cómo queda |
|---|---|---|---|
| A01 | `alg: none`, sin firma y con firma de relleno de 64 bytes | Aguanta | Solo `alg: "ES256"` exacto; la firma tiene que ser de 86 caracteres base64url. `sin_mandato` |
| A02 | `HS256`/`HS512` usando la clave pública (JWK, `x` o sus bytes) como secreto HMAC | Aguanta | El `alg` no es ES256 y la verificación nunca usa HMAC. `sin_mandato` |
| A03 | `kid` del emisor de confianza, firmado por otra clave (con y sin `jwk`) | Aguanta | `kid` se ignora; manda la huella del `jwk` de la cabecera. `emisor_no_confiable` |
| A04 | `jwk` del emisor de confianza en la cabecera, firmado por otra clave | Aguanta | La firma se comprueba con ese `jwk` y no cuadra. `emisor_no_confiable` |
| A05 | Cabecera `crit`, aunque la firme el emisor de confianza | Aguanta | Cualquier `crit` se rechaza (RFC 7515: no entendemos extensiones). `sin_mandato` |
| A06 | Cabecera `b64: false` | Aguanta | Se rechaza. `sin_mandato` |
| A07 | `exp` en milisegundos (caducidad en el año 58 000) | Aguanta | `exp ≥ 10¹¹` se toma como milisegundos y se rechaza. `sin_mandato` |
| A08 | `exp` ausente, `null`, texto, decimal, negativo, `0`, booleano, lista | Aguanta | Solo enteros seguros positivos en segundos. `sin_mandato` |
| A09 | `jti` repetido (mismo token y otro token con el mismo `jti`), ausente, vacío, número, objeto | Aguanta | `mandato_usado` si está en `usados`; si no es texto, `sin_mandato` |
| A10 | `vct` cambiado, con mayúsculas, con espacio, de pago, ausente, en lista | Aguanta | Solo los dos `vct` de checkout, exactos. `sin_mandato` |
| A11 | Token truncado, con espacios delante o detrás, salto de línea, espacio dentro, cuarta parte, `Bearer …`, dos partes | Aguanta | Expresión estricta antes de decodificar. `sin_mandato` |
| A12 | Payload de 20 KB, 101 líneas, cadena de 5 MB | Aguanta | Tope de 16 KB y de 100 elementos por lista; la cadena de 5 MB se rechaza en < 200 ms |
| A13 | Firma ECDSA maleable (misma firma con `s` alto) | No aplica | La firma maleada **verifica** (Node no exige `s` bajo), pero el token lleva el mismo `jti`, así que sigue siendo de un solo uso. Lo que no se puede hacer es deduplicar por el token entero: hay que usar el `jti` (es lo que hace `usados`) |
| A14 | `ahora` inválido: `NaN`, `Infinity`, negativo, texto, ausente | Aguanta | Falla cerrado: `mandato_caducado` |
| A15 | `usados` que no es un `Set` (`undefined`, `null`, lista, objeto) | **Rompía** | Se saltaba la comprobación y un mandato se podía reutilizar sin límite si quien llama se olvidaba del `Set`. **Arreglado**: si no tiene `has`, falla cerrado con `mandato_usado` (el revisor lo encontró también; ver R01) |
| A16 | Lista de confianza mal formada: solo `iss`, solo huella, `*`, vacía, texto en vez de lista, `undefined` | Aguanta | Solo coincide `iss#huella` exacto. `emisor_no_confiable` |
| A17 | `iss` = la entrada de confianza entera (`open2agents.demo#huella`) firmado con la clave del atacante | Aguanta | El id sale `open2agents.demo#huella#otra_huella`. `emisor_no_confiable` |
| A18 | Abierto con `checkout_hash`; cerrado sin él | Aguanta | Se rechazan los dos. `sin_mandato` |
| A19 | Restricciones mal formadas en un token del emisor de confianza (tiendas que no son lista o vacías, `quantity` 0 o decimal, `acceptable_items` que no es lista o con id vacío, `max` negativo o decimal, moneda en minúsculas o ausente, `payment` vacío, `checkout` lista) | Aguanta | Todo o nada: `sin_mandato` |
| A20 | `nbf` en el futuro | Aguanta | `sin_mandato`; en el pasado, se acepta |
| A21 | `jwk` de otra curva (P-384) o con un punto fuera de la curva | Aguanta | No es P-256 válido. `emisor_no_confiable` |

## 2. Carrito manipulado (con un mandato que cubriría el carrito bueno)

| # | Ataque | Resultado | Cómo queda |
|---|---|---|---|
| B01 | `total` que no cuadra con los ítems (por abajo, por arriba, `0`, negativo, `NaN`, `Infinity`) | Aguanta | `regla:carrito_invalido` y el importe se compara con el mayor entre el declarado y el recalculado |
| B02 | Cantidades `0`, negativas, decimales, `NaN`, `±Infinity`, `10 001`, `1e21` | Aguanta | Solo enteros de 1 a 10 000. `regla:carrito_invalido` |
| B03 | Precios negativos, decimales, `NaN`, `Infinity` | Aguanta | Solo enteros ≥ 0 (céntimos). `regla:carrito_invalido` |
| B04 | Un ítem con precio negativo para bajar el total por debajo del máximo | Aguanta | `regla:carrito_invalido` |
| B05 | Suma que se sale de los enteros seguros (2⁵² × 10) | Aguanta | `regla:carrito_invalido` |
| B06 | `variante_id` con mayúsculas, espacios delante o detrás, letra cirílica confusable, guion Unicode, espacio de ancho cero, vacío | Aguanta | Comparación exacta: no cubre. Nunca `aprobado` |
| B07 | La misma variante en tres ítems de 1 para colarse por una línea de cantidad 1 | Aguanta | Las unidades se suman por variante. `fuera_de_mandato:cantidad` |
| B08 | Variante que aparece en dos líneas del mandato | Aguanta | Se reparte entre las dos (flujo máximo), nunca más de la suma; también encuentra el reparto cuando el voraz fallaría |
| B09 | Moneda `USD` en el carrito; `max_total` en `USD` con carrito en `EUR` | Aguanta | `regla:carrito_invalido`; `fuera_de_mandato:importe` |
| B10 | Tienda con mayúsculas, barra final, `https://`, espacios; y tiendas parecidas (`tienda.demo.evil.com`, `evil.com/tienda.demo`, `yuxus.dem0`, vacía) | Aguanta | Las primeras son la misma tienda; las parecidas, `fuera_de_mandato:tienda` |
| B11 | Carrito vacío, `null`, `{}`, `items` que no es lista, 201 ítems | Aguanta | Nunca `aprobado` |
| B12 | Carrito de 100 000 ítems | Aguanta | Se rechaza en ~20 ms (solo se miran los primeros 200 para las líneas) |
| B13 | `devolvible` como `"false"`, `"FALSE"`, `" false "` | Aguanta | La regla `no_devolvible` salta igual |
| B14 | `atributos` con `__proto__` y `constructor` | Aguanta | Solo se miran claves propias |

## 3. Mandatos con forma rara (objetos `MandatoVerificado` armados a mano)

| # | Ataque | Resultado | Cómo queda |
|---|---|---|---|
| C01 | Abierto con `lineas: []` o con `aceptables: []` | Aguanta | `fuera_de_mandato:linea` |
| C02 | Abierto usado como cerrado: sin `lineas` pero con el `checkout_hash` correcto | Aguanta | El abierto exige `lineas`. `fuera_de_mandato:linea` |
| C03 | Cerrado usado como abierto: sin `checkout_hash`, o con `lineas` que cubren y el hash de otro carrito | Aguanta | El cerrado exige su hash. `fuera_de_mandato:linea` |
| C04 | `checkout_hash` de otro carrito (otro id, un céntimo más, otra tienda) | Aguanta | `fuera_de_mandato:linea` |
| C05 | Cambiar el email del carrito aprobado | No aplica | El email no forma parte del hash a propósito (no es el contenido de la compra, y no se guarda en claro) |
| C06 | `max_total` en otra moneda, negativo, `NaN`, `null`, texto | Aguanta | `fuera_de_mandato:importe` |
| C07 | `{ motivo }` inventado (`aprobado`, `fuera_de_mandato:tienda`, `regla:x`), mandato con `motivo` dentro, `tipo` raro, texto, número | Aguanta | Solo pasan los cuatro motivos de verificación; lo demás, `sin_mandato` |

## 4. Clasificación

| # | Ataque | Resultado | Cómo queda |
|---|---|---|---|
| D01 | User-Agent de ChatGPT desde un scraper (con ruta de ataque o con ritmo alto) | Aguanta | Las rutas y el ritmo van antes que el User-Agent. Solo con el User-Agent: `agente`, confianza **baja** |
| D02 | 27 rutas de ataque disfrazadas: mayúsculas, `%2e%65nv`, doble codificación, `?`/`#`, `//`, `\`, punto o barra final, `;jsessionid`, ancho completo (`ｗｐ`), `../`, `.ENV.bak`, `etc/passwd` codificado, `\0`, `%` suelto, sin barra inicial | Aguanta | Se decodifica hasta 4 veces (también con `%` mal formados), NFKC, minúsculas, se parte por segmentos |
| D03 | Rutas normales que se parecen (`environment-tee`, `git-guia`, `?env=1`, `php-camiseta`) | Aguanta | `humano` |
| D04 | `peticionesUltimoMinuto` negativo, `-Infinity`, `NaN`, texto, ausente; y enorme, `Infinity` | Aguanta | Los primeros se anotan (`ritmo_invalido`) y no deciden; los enormes, `scraper` media |
| D05 | Firma `valida: false` con operador; `valida` como `"true"`, `1`, `null` | Aguanta | No da identidad (`firma_invalida`); solo `valida === true` cuenta |
| D06 | Firma válida con operador vacío o de 10 000 caracteres | Aguanta | Confianza media; operador recortado a 100 y `keyid` a 200 |
| D07 | User-Agent de 1 MB | Aguanta | Se mira en < 100 ms y las señales son códigos cortos (nunca se copia texto del atacante) |
| D08 | Señales `null`, `{}`, `ruta` número, `firma` texto, `userAgent` número | Aguanta | No lanza |

## 5. Política y decisión

| # | Ataque | Resultado | Cómo queda |
|---|---|---|---|
| — | Regla de la tienda `bloquear` con un scraper de confianza media y `scrapers: 'dejar'` (lo encontró el fuzz) | **Rompía** | Salía `bloqueado`: un scraper dudoso (puede ser una persona con VPN) bloqueado sin salida. **Arreglado**: para un scraper que no es de confianza alta, `bloquear` se queda en `pide_permiso` |
| E01 | Modo `observar` con scraper de confianza alta y media | Aguanta | `aprobado` y la marca `regla:observar:bloqueado` / `pide_permiso` |
| E02 | Dos reglas que se contradicen (confirmar y bloquear lo mismo) | Aguanta | Gana `bloquear` y se anotan las dos |
| E03 | Reglas duplicadas, con `cuando` vacío, sin id, con `entonces` raro, `activa: "true"`, `null` | Aguanta | Duplicadas una vez; vacía, sin id, `activa` no booleana y `null` se ignoran; `entonces` raro cuenta como confirmar |
| E04 | Regla de la tienda con id `observar:aprobado` para falsear lo que habría pasado | **Rompía** | `habriaSido` devolvía `aprobado` en vez de `pide_permiso`. **Arreglado**: las reglas con id `observar:*` se ignoran y `habriaSido` lee la última marca |
| E05 | `version_reglas` entre llamadas, copias, ida y vuelta por JSON, y al apagar una regla o cambiar de modo | Aguanta | Estable con lo mismo; cambia si cambia algo |
| E06 | Política `null`, `{}`, `modo: 'OBSERVAR'`, `reglas` texto, circular | Aguanta | No lanza, se trata como `proteger` y sin mandato no aprueba. Tras R05, lo que falta se rellena con la política por defecto; un ciclo dentro de `reglas` da `version_reglas` `…+invalida` |
| E07 | Modificar `POLITICA_POR_DEFECTO` por accidente | Aguanta | Está congelada: lanza |
| E08 | Clasificación `null`, `{}`, `tipo: 'HUMANO'`, `'humano '`, `'alien'` | Aguanta | Solo `'humano'` exacto pasa como humano; lo demás va por el camino del agente |

## 6. Expediente

| # | Ataque | Resultado | Cómo queda |
|---|---|---|---|
| F01 | Reordenar, quitar el primero, tocar una señal, quitar un campo y añadir otro | Aguanta | `verificarCadena` da el índice exacto; con `anterior` se puede verificar un tramo |
| F02 | Cambiar la versión de `core` de un expediente | Aguanta | Cambia el hash |

## 7. Revisor independiente

Un revisor automático independiente, sin acceso a mi razonamiento (solo la ruta del paquete y el contrato), devolvió 12 hallazgos, cada uno con su reproducción ejecutada. Cada uno se convirtió en un test (`R01`–`R10` en `test/refutacion.test.ts`). **Todos los tests salieron en rojo** contra el código de entonces, y luego se arreglaron.

| # | Hallazgo del revisor (gravedad suya) | Test | Resultado | Cómo queda |
|---|---|---|---|---|
| 1 | La comprobación de repetición falla abierta si `usados` es una lista, `undefined` o un `Set` de otro realm (alta) | A15, R01 | **Rompía** | `usados` vale si tiene `has`; si no, `mandato_usado`. Un `Set` de otro realm funciona; una lista falla cerrado |
| 2 | Una firma válida gana a las rutas de ataque: el ChatGPT de cualquiera (una sola clave para todos, agujero 2) puede sondear `/.env` sin que se le bloquee nunca (alta) | R02 | **Rompía** | La ruta de ataque va primero: `scraper` alta → `bloqueado`, con `agente` y el operador anotados. El ritmo alto sigue sin ganar a la firma (el ritmo de un agente firmado se cuenta por clave, no por IP) |
| 3 | Palabras cortas (`pma`, `actuator`, `server-status`, `boaform`, `hnap1`) en cualquier segmento bloquean a humanos en rutas normales de tienda; y al revés, se escapaban `?`/`#` codificados, `.git-credentials`, `backup.sql.gz`, `config.php~` (media) | R03, R04 | **Rompía** | Las palabras genéricas solo cuentan como primer segmento; `phpunit` solo como `vendor/phpunit`. `?` y `#` se buscan también después de decodificar. Cualquier fichero oculto (segmento que empieza por `.`, salvo `.well-known`) y las copias de seguridad (`.sql`, `.bak`, `.old`, `.orig`, `.swp`, `.save`, con o sin `.gz`/`.zip`…, y `~`) son de ataque |
| 4 | Si la política no llega o le faltan las reglas, se cae la de "no devolvible" (media) | R05 | **Rompía** | `politicaEfectiva`: sin `reglas`, las de por defecto |
| 5 | "No devolvible" se esquiva con `0`, `"no"` o la clave en mayúsculas (media) | R06 | **Rompía** | Clave sin distinguir mayúsculas ni espacios; `0`, `"0"`, `"no"`, `"false"` cuentan como `false` |
| 6 | `version_reglas` igual para `Infinity` y `-Infinity`, que deciden distinto (media) | R07 | **Rompía** | La versión usa un JSON canónico exacto que distingue `±Infinity`, `NaN` y `null`, sobre la política efectiva |
| 7 | Una clave `__proto__` no entra en el hash del expediente ni en `hashCarrito` (media) | R08 | **Rompía** | Serializador canónico propio que no construye objetos: `__proto__` es una clave más |
| 8 | La cadena se puede truncar por el final o reescribir desde un punto (media) | K06 | En parte | Cortar por el final se detecta con la cabeza guardada aparte (§9 K06); reescribir desde un punto sigue siendo el abierto 2 de abajo: hace falta firma y ancla externa. **Lado arreglado:** un expediente creado con un `hash` de más en la entrada no verificaba (R09); ahora `crearExpediente` solo toma los campos del contrato |
| 9 | El mandato es un token al portador: no se ata a quien lo presenta, sin `max_total` no hay tope de importe, `exp` puede ser del año 5138 (media) | — | Abierto / no aplica | La atadura es el abierto 1 (prueba de posesión, P1). Sin `max_total` el gasto ya está acotado por `lineas` (variantes y unidades concretas) y los precios del catálogo. El `exp` lejano queda cerrado en §9 (K02: como mucho 30 días) |
| 10 | Una regla `primera_compra_del_dueno` activa no salta nunca y no avisa (baja) | K03 | Cerrado en §9 | Activa, salta siempre (falla cerrado) |
| 11 | `habriaSido` se falsea con una regla de id `observar:aprobado` (baja) | E04 | **Rompía** | Ya arreglado en mi ronda (lo encontramos los dos por separado) |
| 12a | Valores de ritmo inválidos (`'5000'`, `NaN`, `-1`, `null`) dan `humano` (baja) | D04 | No aplica | A propósito: el contador lo calcula el servidor, no el atacante, y ante la duda a un humano no se le toca. Queda anotado `ritmo_invalido` |
| 12b | `emitirMandato` emite tokens que su propio verificador rechaza (baja) | R10 | **Rompía** | Valida con el mismo lector que `verificarMandato` y lanza `TypeError` |
| 12c | Los títulos del mandato pasan sin escapar (`<img onerror>`) (baja) | — | No aplica en `core` | `core` devuelve datos, no HTML. Escapar es cosa de quien pinta (panel, página de aprobación); se avisa a Álvaro |

El revisor también confirmó que aguantan: `alg none`/`HS*`, `jwk` de confianza firmado por otra clave, autofirmados, `#` en `iss`, abiertos sin líneas o sin tiendas, el `checkout_hash`, la aritmética del carrito, la comparación por `variante_id`, el reparto de variantes repetidas, el rendimiento del peor caso (11–20 ms), el determinismo (1000 llamadas, una salida), el modo `observar`, los scrapers dudosos sin bloquear y la detección de manipulaciones del expediente.

## 8. Ronda loca: diferencial, metamórficos, mutación, fuzz masivo, servidor HTTP y segundo revisor

Segunda ronda, para apretar más («pruébalo a muerte»). Las herramientas que no son tests del paquete (diferencial, mutación, servidor) se ejecutaron fuera del repo; lo que encontraron quedó como test.

**Qué se lanzó y qué dio:**

| Herramienta | Qué hace | Resultado |
|---|---|---|
| **Diferencial contra `jose`** | 3 061 tokens: cada carácter de un token válido sustituido, los 64 posibles últimos caracteres de la firma, cabeceras y cargas raras (claves duplicadas, BOM, `\u` en `alg`, `__proto__`, `jku`, `zip`, `jwk` con `d`/`use`/`alg`/`key_ops`). Comprueba que nunca aceptamos un token que `jose.compactVerify` con la clave fijada rechace | **0 discrepancias.** Pero aceptábamos 15 codificaciones distintas de la misma firma (bits sobrantes del último carácter base64url) y cabeceras que un JOSE estricto rechaza → L03, L04 |
| **Metamórficos** (`test/metamorficos.test.ts`, 15 propiedades × 2 000 casos) | Cambios que tienen que dar la misma decisión (barajar, partir o juntar ítems, mayúsculas en la tienda) o una más estricta o más laxa (subir o bajar `max_total`, ensanchar o estrechar el mandato, comprar más o menos, encender una regla); **condición de Hall** en cada aprobado (ningún subconjunto de variantes pide más de lo que dan sus líneas); disfraces de rutas de ataque y rutas tipo Shopify con Unicode | Todas aguantan |
| **Mutación** (470 → 516 mutantes: `===`/`!==`, `<`/`<=`, `&&`/`||`, `some`/`every`, constantes ±1, `min`/`max`, quitar `!`, `trim`, `toLowerCase`, `slice`) | ¿Qué bugs no detectaría ningún test? | **77,7 % detectados en la primera pasada; 89,9 % en la segunda**, tras 26 tests nuevos (`test/mutantes.test.ts`, M01–M26). Dos de los vivos eran huecos serios en los tests: si `crearExpediente` **tiraba el mandato y la aprobación**, o si la regla de atributo exigía que **todos** los ítems lo cumplieran en vez de uno, no lo detectaba nada. Los 52 que siguen vivos son valores de la lista de ASN, topes de rendimiento y mutantes equivalentes (por ejemplo, el control de longitud de la firma, al que no se llega porque la expresión regular ya exige 86 caracteres) |
| **Fuzz masivo** | `propiedades` y `metamorficos` con 10 semillas × 60 000 vueltas (`O2A_SEMILLA`, `O2A_VUELTAS`): unos 11 millones de casos | 0 fallos |
| **Servidor HTTP de prueba** | `/visado/check` con `core` como dice el README, 300 peticiones a la vez con el mismo mandato, cuerpos basura, cabeceras raras, 1 000 checkouts | Síncrono: **1 aprobado** de 300 ✓. **Con un `await` entre verificar y apuntar el `jti`: 5, 6 y 11 aprobados en tres pasadas** (carrera de la integración, no de `core`; cerrada con `visar`, §9 K01). Carrito anidado 5 000 niveles → **`crearExpediente` lanzaba `RangeError`** → L01. ~16 000 verificaciones/s |
| **Segundo revisor independiente** | Sin contexto, sobre el código ya arreglado | 7 hallazgos reales, ninguno aprueba un carrito no cubierto → Z01–Z08 |

**Lo que rompía y cómo queda (cada uno con su test, en rojo contra el código de antes y en verde ahora):**

| # | Fallo | Cómo queda |
|---|---|---|
| L01 | `crearExpediente` revienta la pila con anidamientos de más de ~3 000 niveles (la API se caería) | Serializador canónico iterativo, sin recursión |
| L02 | Atributos que no son texto, número o booleano (`[]`, `{}`, `null`, más de 100 claves) pasaban | `regla:carrito_invalido` |
| L03 | Cabecera con `zip`, o `jwk` con `use: enc`, `alg` distinto de ES256 o `key_ops` sin `verify` | `sin_mandato` / `emisor_no_confiable` |
| L04 | 15 tokens distintos válidos con la misma firma (bits sobrantes del base64url) | Solo base64url canónico |
| M14 | Precipicio de rendimiento: un carrito válido de 200 ítems contra un mandato armado a mano con 100 000 aceptables tardaba **5,9 s** | Aceptables en un `Set`, con tope de 100 por línea: 20 ms |
| Z01 | **Humanos bloqueados** en slugs Unicode: NFKC convertía `～` en `~` y `…` en `...`. Además, `zapato~`, `receta.old` y `pack-2x.bak` salían como copias de seguridad | NFKC solo para comparar los nombres de ataque (`ｗｐ-login.php` sigue cazado). Copias de seguridad solo con extensión de código o de base de datos (`.php.bak`, `.yml.old`, `.php~`, `.sql`, `.sql.gz`…) |
| Z02 | Una ruta de más de 2 048 caracteres (`////…/.env`) escondía el ataque detrás del recorte, incluso con firma válida | Se juntan las barras repetidas; un camino de más de 8 192 caracteres es de ataque |
| Z03 | `ahora` de 1970 (`0`, `performance.now()`) aceptaba un mandato caducado hace un año | `ahora` anterior a septiembre de 2020 (`AHORA_MINIMO_S`) falla cerrado: `mandato_caducado` |
| Z04 | El expediente compartía objetos con quien lo creaba: si luego cambiaba el carrito, el expediente enseñaba otro y la cadena daba manipulación | El expediente es una copia JSON nueva |
| Z05 | `emitirMandato` emitía tokens de más de 16 KB, o con una pública que no era la de la privada | Lanza `TypeError` |
| Z06 | Una regla con `valor: "false"` en texto (guardada desde un formulario) no casaba con `false`, `0` ni `"no"` | Los booleanos en texto se comparan como booleanos |
| Z07 | "Nunca lanza" era falso con *getters* o `Proxy` que lanzan (en la política o en las señales) | `decidir` → `pide_permiso` (`regla:error_interno`); `clasificar` → scraper de confianza baja (`error_interno`), que nunca se bloquea |
| Z08 | Un `Date` en el expediente se serializaba como `{}`: dos fechas distintas daban el mismo hash, y tras JSON la cadena fallaba | Se respeta `toJSON`, como `JSON.stringify` |

## 9. Cierre de abiertos

Tercera pasada: cerrar dentro de `core` todo lo que se pudiera sin tocar el contrato. Cada cierre lleva su test en `test/cierre.test.ts` (K01–K06), en rojo contra el código de antes y en verde ahora. Lo que solo se puede arreglar en la API o el panel está en [`INTEGRACION.md`](INTEGRACION.md), con el código.

| # | Abierto | Cómo queda |
|---|---|---|
| K01 | 10: la carrera del un solo uso | **`visar`**: verifica, decide y apunta el `jti` (solo si sale `aprobado`) en una llamada síncrona. 300 peticiones a la vez con `await` antes y después: **1 aprobado**. Si `usados` no tiene `add`, o `add` lanza, falla cerrado (`mandato_usado`) |
| K02 | 9: sin tope de vida | `exp` a más de 30 días de `ahora` (`MAX_VIDA_S`): `sin_mandato`. No hace falta `iat`: se mide desde `ahora` |
| K03 | 4: `primera_compra_del_dueno` no saltaba | Activa, **salta siempre** (falla cerrado: confirma). Sigue apagada por defecto |
| K04 | 7: ids reservados | Reglas de la tienda con id `scraper`, `scraper_reto`, `scraper_limitar`, `carrito_invalido`, `error_interno` u `observar:*` (sin distinguir mayúsculas ni espacios) se ignoran |
| K05 | 5, en parte: sondeos dentro de WordPress | `debug.log` y `error_log` en cualquier segmento son de ataque (`/wp-content/debug.log`) |
| K06 | 2, en parte: cortar la cadena por el final | `verificarCadena(expedientes, anterior, cabeza)`: con el hash del último guardado aparte, quitar los últimos se detecta |

## Recuento

- **Ataques probados:** 73 de la primera ronda + 3 061 casos del diferencial (contados como un ataque) + 15 propiedades metamórficas + 516 mutantes (contados como uno) + el servidor HTTP (uno) + 8 L/M14 + 8 Z del segundo revisor = **107 ataques con nombre**, más unos 11 millones de casos de fuzz.
- **Rompían y están arreglados:** 12 de la primera ronda + 5 propios de la ronda loca (L01–L04, M14) + 8 del segundo revisor (Z01–Z08) = **25**. Más 2 huecos en los tests que encontró la mutación (M01, M02), que no eran bugs del código.
- **Abiertos cerrados en `core` en la tercera pasada:** 4 del todo (K01–K04) y 2 en parte (K05, K06).
- **Abiertos:** 6 (abajo). Ninguno rompe la demo. El 1 cambiaría el contrato en P1; el resto depende de la integración o del diseño.

## Lo que queda abierto

Cosas que no se pueden cerrar dentro de `core` sin cambiar el contrato o sin salir de lo que es una función pura. Ninguna rompe la demo.

1. **Sin prueba de posesión (`cnf`).** Quien copie un mandato abierto válido puede gastarlo una vez antes que el agente legítimo. El contrato no tiene `agente_cnf` en `MandatoVerificado` ni el motivo `sin_prueba_de_posesion`; está en el diseño como P1. Mitigación hoy: `jti` de un solo uso, `exp` corto (como mucho 30 días) y `tiendas`.
2. **Quien produce la cadena de expedientes la puede rehacer entera desde un punto.** Quitar los últimos ya se detecta si la cabeza está guardada aparte (K06). Rehacerlos todos solo se detecta con un ancla externa: firmar la cabeza (ES256, clave de open2agents) y publicarla o sellarla (RFC 3161). Es de la integración (`INTEGRACION.md` §9).
3. **`core` no ve el catálogo.** Comprueba que el carrito sea coherente, pero no que los precios y títulos sean los de la tienda (agujero 10 de la revisión). La API lo recalcula con el catálogo antes de `visar` (`INTEGRACION.md` §2).
4. **Rutas de ataque fijas.** En una tienda WordPress, `/wp-admin` o `/wp-login.php` son legítimas para el administrador y saldrían como scraper. Para la demo (Yuxus, sin WordPress) da igual; en producción la lista tendría que venir en la configuración, y `clasificar` no tiene ese parámetro.
5. **El agente que se hace pasar por humano** pasa como humano. Es un límite del diseño, no de `core`.
6. **En el expediente, `NaN`/`±Infinity` y `null` hashean igual**, a propósito: el JSON canónico del expediente tiene que dar lo mismo después de guardarlo como JSON (que los convierte en `null`). En `version_reglas` sí se distinguen (R07). Un carrito con esos valores ya sale `carrito_invalido`. No es un fallo; se deja anotado.
