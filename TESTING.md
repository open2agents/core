# Cómo se prueba `@open2agents/core`

`npm test` desde la raíz (o `node --test "packages/core/test/**/*.test.ts"`; `node --test packages/core/test/` con una carpeta solo funciona en Node 26). La CI (`.github/workflows/ci.yml`) lo pasa en Node 24 y 26 en cada PR y en `main`. Sin dependencias de test: `node:test` y `node:assert`. Todo corre en menos de un segundo.

## Qué hay que demostrar

1. **Que hace lo que dice el diseño**: cada escena de la demo y cada fila de las tablas de `diseno-producto.md` y del PRD §15.
2. **Que no se le engaña**: ni con tokens fabricados, ni con carritos manipulados, ni con señales raras.
3. **Que es una función**: la misma entrada da la misma salida, no lanza, no muta lo que recibe y la salida siempre tiene la forma del tipo.

## Capas

| Capa | Fichero | Qué cubre |
|---|---|---|
| Contrato | `contrato.test.ts` | Las cinco funciones existen con las firmas del issue #13 y devuelven valores con la forma de sus tipos |
| Tabla de `clasificar()` | `clasificar.test.ts` | Una fila por señal (firma válida de directorio conocido y desconocido, firma inválida, rutas de ataque, ritmo en el umbral y por encima, User-Agent de agente, de bot, de herramienta, sin User-Agent, ASN de centro de datos) y por escena de la demo (humano, agente firmado, agente que solo se declara, firma falsa, scraper). Prioridades entre señales. No guarda la IP. Determinista |
| `verificarMandato()` y `emitirMandato()` | `mandato.test.ts` | Ida y vuelta (lo emitido se verifica y devuelve los mismos datos); `jti` distinto cada vez; cerrado con `checkout_hash`; `ahora` en ms y en s; firma; emisor (clave fuera de la lista, `iss` de confianza con otra clave, clave de confianza con otro `iss`, lista vacía, payload cambiado); caducidad y su borde exacto; `jti` usado; no muta `usados`; `vct` de pago; basura; los seis mandatos de demo |
| Tabla de `decidir()` | `decidir.test.ts` | Una fila por escena del PRD §15 (1 a 5, y la 3 con su aprobación), **una por cada `Motivo`** (los ocho fijos y los `regla:*` que produce `core`: `no_devolvible`, regla con id propio que confirma y que bloquea, `scraper`, `scraper_reto`, `scraper_limitar`, `carrito_invalido`, `observar:*`) y los casos de borde del diseño (identificarse compensa, reglas aunque el mandato cubra, scraper dudoso nunca bloqueado, observar). `version_reglas` estable. Política por defecto |
| `crearExpediente()` | `expediente.test.ts` | Encadenado por hash, determinista, independiente del orden de las claves, `checkout_hash` y versión, sin email en claro; `verificarCadena` detecta manipular, borrar y rehacer uno sin rehacer los siguientes |
| De punta a punta | `escenas.test.ts` | Las escenas de la demo pasando por `clasificar` → `verificarMandato` → `decidir` → `crearExpediente` con los mandatos de `demo-mandatos.ts`, apuntando el `jti` como lo hará la API, y la cadena de expedientes verificada al final |
| Propiedades | `propiedades.test.ts` | Fuzz con generador propio (mulberry32) y **semilla fija** (`0x0a2a`), 3000 casos por propiedad, sin dependencias |
| Metamórficos | `metamorficos.test.ts` | 15 propiedades: invariancias (barajar, partir y juntar ítems, mayúsculas en la tienda), monotonías (subir o bajar `max_total`, ensanchar o estrechar el mandato, comprar más o menos, encender reglas), observar = proteger + marca, condición de Hall en cada aprobado, disfraces de rutas de ataque y rutas reales de tienda con Unicode |
| Matamutantes | `mutantes.test.ts` | M01–M26: un test por cada mutante superviviente que era un hueco real (bordes, reglas de texto, expediente completo, rendimiento, JSON canónico = `JSON.stringify` ordenado) |
| Refutación | `refutacion.test.ts` | Un test por ataque. Ver `REFUTACION.md` |
| Cierre de abiertos | `cierre.test.ts` | K01–K06: `visar` (un solo aprobado con 300 a la vez, no quema el mandato si la compra no pasa, falla cerrado sin `add`), vida máxima del mandato, primera compra que falla cerrado, ids de regla reservados, `debug.log`, cabeza de la cadena. Ver `REFUTACION.md` §9 |

## Para probar mañana

1. `npm ci && npm test` en la raíz: todo verde, `packages/core` con 242 tests en menos de un segundo.
2. `node --test packages/core/test/escenas.test.ts`: las escenas de la demo de punta a punta.
3. Con la API de Álvaro montada, la lista de `INTEGRACION.md` hace de guion de prueba manual. Lo mínimo:
   - el mismo mandato dos veces da `mandato_usado`;
   - un precio cambiado por el agente no llega a `core`;
   - un título con `<img onerror>` sale escapado en el panel;
   - en `observar`, el panel enseña `habriaSido`.

## Para darle caña

- Más vueltas o con otra semilla: `O2A_SEMILLA=123 O2A_VUELTAS=60000 node --test packages/core/test/propiedades.test.ts packages/core/test/metamorficos.test.ts`.
- Mutación, diferencial contra `jose` y servidor HTTP de prueba: se ejecutaron fuera del repo; su resultado está en `REFUTACION.md` §8. La mutación dejó un 89,9 % de mutantes detectados.

## Propiedades que se comprueban con datos aleatorios

Los generadores mezclan valores normales con raros (`0`, `-1`, `1.5`, `NaN`, `±Infinity`, `1e21`, `-0`), ids con mayúsculas, espacios, Unicode de ancho completo y combinado, tiendas con mayúsculas y barra final, mandatos con y sin cada restricción, reglas activas y apagadas con cada condición.

- `decidir` **nunca lanza**, la decisión es una de las cuatro, cada motivo es un `Motivo` válido y no se repite, y `version_reglas` es texto.
- `decidir` es **determinista**: con una copia profunda de la entrada da exactamente lo mismo.
- `decidir` **no muta** lo que recibe.
- Un `humano` sale siempre `humano` sin motivos.
- En `observar` nunca sale `bloqueado` ni `pide_permiso`.
- En `proteger`, `aprobado` implica cero motivos y `pide_permiso` al menos uno.
- Un `scraper` de confianza media o baja **nunca** sale `bloqueado`.
- Sin mandato, en `proteger`, nadie que no sea humano sale `aprobado`.
- Un carrito incoherente (total que no cuadra, cantidades o precios raros, moneda distinta, vacío) nunca sale `aprobado`.
- `clasificar` con textos aleatorios (trozos de rutas de ataque, `%`, `\0`, `\\`, Unicode) nunca lanza y devuelve siempre una clasificación válida con señales cortas.
- `verificarMandato` con tokens aleatorios nunca lanza y nunca acepta.
- 300 expedientes aleatorios encadenados siempre verifican.

El fuzz encontró un fallo real durante la implementación (una regla `bloquear` bloqueaba a un scraper de confianza media con `scrapers: 'dejar'`); quedó arreglado y con su fila en `decidir.test.ts`.

## Reglas para añadir tests

- Cada fallo que se arregla deja su test como regresión, en la capa que le toca (o en `refutacion.test.ts` si es un ataque).
- Las fechas son fijas (`AHORA_MS` en `test/ayuda.ts`); nada depende del reloj salvo los `jti` aleatorios de `emitirMandato`.
- Los tokens raros se fabrican con `firmarCrudo` (`node:crypto`), que deja poner cualquier cabecera; los normales, con `emitirMandato`.
- Las claves de `demo-mandatos.ts` son de demo y están publicadas: nunca se usan claves reales.
