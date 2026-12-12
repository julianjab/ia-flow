# apps/web — Design System v5 · mobile-first

**Rule zero:** antes de crear un componente nuevo o cambiar la UI de uno existente, **lee este archivo y `apps/web/src/styles/theme.css`**.

**El DS ia-flow en /eventos (T32).** La web de config pasa al DS ia-flow (jabsolutions: lima sobre casi negro, Montserrat y JetBrains Mono) empezando por el lienzo de eventos: `src/styles/iaf.css` define sus tokens bajo la clase `.iaf` y remapea los de v5 (`--panel`, `--fg`, `--primary`…) a ellos, así `.btn`, `form-fields.css`, `ui/Combobox.vue` y `ui/MoreMenu.vue` lo toman sin duplicarse. `ConfigApp.vue` pone `.iaf` sólo en las rutas `canvas*`. Ahí también valen sus clases `.iaf-card`, `.iaf-chip`, `.iaf-tag` e `.iaf-notice`. El resto de la app sigue en v5.

**Rule zero-bis — mobile first, sin dejar de lado el desktop.** El CSS base describe el teléfono y `@media (min-width: …)` **agrega** densidad para pantallas grandes. Un `max-width` es un parche, y por eso siempre falta uno. Los tres únicos anchos son `768` / `640` / `1100` (ver «Breakpoints»), y todo control presionable mide `--tap-h` en **cualquier** ancho, no sólo bajo un breakpoint. Las doce reglas transversales (R1–R12) están al final de este archivo y aplican a **toda** pantalla, incluida la que estés escribiendo ahora. `theme.css` es la fuente única: si algo de acá contradice al CSS, gana el CSS y este archivo está desactualizado — arréglalo en el mismo cambio.

v5 es la UI unificada con el menú de Mac (`docs/design/ui-unificada/`: `mockup.html` aprobado y `SPEC.md`): mismas vistas, nombres y acciones que `apps/menubar`. Los tokens cascadean solos; si encontrás un componente con el verde como foco o selección, IBM Plex escrito a mano, `border-radius: 0` o hex sueltos, está atrasado: la referencia es este archivo y la maqueta.

## v5 — la UI unificada con el menú de Mac

La web y el menú de Mac (`apps/menubar`) son UN producto: mismas vistas, mismos nombres, mismas
acciones. El diseño aprobado y su especificación están en `docs/design/ui-unificada/`
(`mockup.html` + `SPEC.md`); ante una duda de forma o de texto, manda el mockup.

- **Tokens:** los neutros del menú (`--bg` `#1c1c1e`, `--panel`, `--panel-alt`, `--panel-hi`,
  `--panel-top`), bordes translúcidos, `--fg` frío. **`--primary` (azul) es sólo para la acción
  principal**, con `--on-primary`; `--accent` (verde) queda para «corre / ok / éxito»; `--info` para
  links y refs; `--ai` (violeta) sigue siendo sólo del asistente (R16). Fondos de estado:
  `--green-bg`, `--yellow-bg`, `--red-bg`, `--blue-bg`.
- **Tipografía del sistema** (SF en Mac y iPhone) en los tres roles; mono sólo para lo copiable. Sin
  fuentes externas.
- **Radios:** `--radius` 8px (botón, chip), `--radius-sm` 6px, `--radius-lg` 12px (card, panel,
  sheet).
- **Control segmentado** (`.seg` + `.seg__btn`, `aria-pressed` o `aria-current`): una elección entre
  pocas —el orden de «Para mí», el nivel de los logs—; la elegida en `--panel-top`, nunca en color.
- **Navegación:** tres vistas de la bandeja —**Para mí** (`/`), **En curso** (`/en-curso`),
  **Próximo** (`/proximo`)—. En el teléfono, tab bar Para mí · En curso · Próximo · Asistente y el
  sheet «Más» desde el avatar (Mejoras, Webhooks, Config, Runners, la cuenta); desde 768px, menú
  lateral con las vistas arriba y lo que se consulta debajo. La barra de arriba es el runner y cómo
  está («2 corriendo · 1 en cola · 1 libre»).
- **Filas de decisión:** deslizar a la izquierda = la acción y Posponer; a la derecha = Fijar arriba
  (`ui/SwipeRow.vue`, `leading`). Tocar abre el detalle con todas. El gesto nunca es el único camino
  (R7): Posponer y Fijar también están dentro (`ArrangeActions.vue`).
- **El detalle** nombra la vista a la que vuelve y, si es una decisión, «Por qué te necesita» en su
  recuadro.

## Qué cambió respecto de v3

| | v3 (console) | v4 (actual) |
| --- | --- | --- |
| Paleta | ANSI-16 literal, verde ácido | teal-sage + neutros cálidos |
| Tipografía | una sola mono en todo | tres roles: Condensed / Sans / Mono |
| Radio | `0 !important` en todo | token `--radius` (4px) / `--radius-sm` (3px) |
| Inputs | mono forzada | Sans por default, mono como opt-in |

Si estás mirando un componente con `border-radius: 0`, hex hardcodeados o `'SF Mono'` escrito a mano, es v3 sin migrar.

### v4.1 — la voz y la capa táctil

Los tokens no cambian; cambia cómo se escribe y cómo se navega en el teléfono.

- **Sin caja alta sostenida.** Ni `text-transform: uppercase` ni tracking en títulos, labels o
  rótulos: `.uc-label`, `.sec-hd`, `.panel__header` y `.settings-section h2` se escriben como se
  dicen («Lo primero», «Ejecuciones · 3»). La jerarquía la da el tamaño y el peso; un dato con
  nombre ya no grita igual que un encabezado de sección. `.uc-label` conserva el nombre por
  historia, pero es Sans.
- **Mono sólo para lo copiable**, como dice «Tipografía», y ahora en serio: las razones, las
  antigüedades, los estados y los agentes van en Sans; refs, ids, rutas y códigos, en mono.
- **Tab bar al pie bajo 768px** (`ui/TabBar.vue`): Bandeja, Asistente, Webhooks, Config. El
  asistente es una pestaña (en desktop, la burbuja ✦); el runner se cambia desde el chip de la
  barra; la cuenta de GitHub es un avatar que abre un sheet. No hay ☰.
- **Filtros como píldoras** (`.filter-chip`, radio 999px); el elegido se marca con `--panel-hi`,
  no con el acento lleno.
- **Una barra fija por pantalla** (R4), y en un detalle es la de sus acciones, con UN primario: el
  detalle tapa la bandeja, así que no compite con «Lo primero».
- **Filas de lista cortas, acciones al deslizar** (`ui/SwipeRow.vue`): en una columna angosta una
  fila cerrada dice qué, de qué tarea y hace cuánto —el título en dos líneas, una razón— y su
  botón no se ve. Deslizarla a la izquierda muestra la acción (primario); tocarla abre la tarea
  en grande, con su barra de acciones. El gesto es un atajo: nunca es el único camino a una acción.
- **Un buscador bajo el título de la bandeja** (`InboxSearch.vue`, el mismo del menubar): un
  número, `repo#n`, un link o texto del título. Con algo escrito, los resultados reemplazan a la
  bandeja —cada card con dónde está— y al pie va la misma búsqueda en GitHub.

## Tokens (fuente única: `src/styles/theme.css`)

### Superficies

| Var | Uso |
| --- | --- |
| `--bg` (`#1c1c1e`) | Fondo raíz de la app, fondo de campos y del segmentado |
| `--panel` (`#262628`) | Superficie: barra, menú lateral, paneles |
| `--panel-alt` (`#2f2f32`) | Card (una decisión, una mejora, una lista), hover de botón |
| `--panel-hi` (`#3a3a3d`) | Botón neutro, chip, hover de fila |
| `--panel-top` (`#4a4a4e`) | El segmento elegido, la celda abierta, la pestaña actual del menú |
| `--border` | Bordes de card (translúcido) |
| `--border-hi` | Bordes de control y de énfasis |
| `--border-mute` | Separadores dentro de una lista |
| `--scrim` | El fondo detrás de un overlay modal (sheet, panel de detalle): oscurece y cierra al tocarlo. Un solo valor para todos (`BottomSheet`, `TaskDetailDrawer`) |

### Texto

| Var | Nivel |
| --- | --- |
| `--fg` | Primario: títulos, valores |
| `--fg-mute` | Body copy, descripciones |
| `--fg-dim` | Meta, labels secundarios, unidades |
| `--fg-dimmer` | Placeholders, ausencia ("sin PR"), glifos apagados |

Los neutros son los del menú de Mac (`--fg: #ececec`, `--fg-mute: #c7c7cc`, `--fg-dim: #a1a1a6`). Nada por debajo de 4.5:1 contra su fondo. Si necesitás destacar, subí un escalón; no bajes el fondo.

### Acentos

| Var | Rol |
| --- | --- |
| `--primary` (`#1f6feb`) | **Sólo la acción principal** (`.btn--primary`, con `--on-primary`) y el anillo de foco. `--primary-hi` es su hover. |
| `--accent` (`--green`, `#7ee787`) | Corre / ok / éxito / PR abierto. **No** es foco ni selección (eso es `--primary` o `--panel-top`). `--live` es el punto «en vivo». |
| `--danger` (`--red`) | Errores, destructivo, PR cerrado |
| `--warn` (`--yellow`) | Te pregunta, espera, bloqueos, fijada |
| `--info` (`--cyan`/`--blue`, `#6cb6ff`) | Links, refs, la ruta de vuelta, el hover de un título que navega |
| `--teal` | PRD |
| `--ai` (`--magenta`) | **Sólo salida de modelo y el asistente** — ver R16. Nada calculado usa magenta. |
| `--green-bg` / `--red-bg` / `--yellow-bg` / `--blue-bg` | Fondos de estado («Por qué te necesita» va en `--blue-bg`) |

Regla: cada estado usa **una** ranura. No hay dos "ok". El color dice estado; nunca decora.

### Tipografía — tres roles, no uno

| Var | Cuándo |
| --- | --- |
| `--font-display` (sistema: SF Pro Display) | Headings. Ya aplicado a `h1`–`h6` por `theme.css` |
| `--font-body` (sistema: SF Pro Text) | Texto de UI, botones, inputs, descripciones. **Default del `body`** |
| `--font-mono` (SF Mono) | Código, valores literales, ids, paths, ramas, refs (`subs#1203`) |

Sin fuentes externas: la del sistema (SF en Mac y iPhone, Segoe/Roboto en otros).

La regla práctica: **mono es para lo que el usuario podría copiar y pegar**. Un título de tarea es prosa → Sans. `#1240`, `fix/sms-add-sid`, `PVTI_lADO…` → Mono.

Escala: `--fs-micro` · `--fs-chrome` · `--fs-body-sm` · `--fs-body`, más dos de display: `--fs-num` (un número que es el dato, el verbo grande en el teléfono) y `--fs-display` (el titular de una pantalla, el verbo de la decisión que la encabeza). Siempre el token, nunca `0.85rem` escrito a mano — la raíz vive en `html { font-size: 18px }` y esa es la única perilla para agrandar la interfaz entera.

### Grilla vs. blanco táctil — dos números, no uno

`--row-h` (`1.375rem` ≈ 25px) es la **grilla**: el ritmo vertical de una fila de tabla, el
`line-height` de un chip, el alto de una celda. Es lo que se **mira**.

Lo que se **toca** mide otra cosa. Cinco controles presionables habían tomado `--row-h` como su
alto y dejaban un blanco de 25px en un teléfono —y un input bajo 16px dispara el zoom automático
de iOS al enfocarlo—, así que el blanco táctil tiene tokens propios:

| Var | Valor | Cuándo |
| --- | --- | --- |
| `--tap-h` | `2.45rem` ≈ 44px | **Default de todo control presionable.** No es una excepción para mobile: es el mínimo en cualquier ancho. |
| `--tap-h-lg` | `2.67rem` ≈ 48px | Botón principal de pantalla, filas de una barra de acciones fija. |
| `--tap-h-sm` | `2.22rem` ≈ 40px | Chip de filtro: van muchos en fila y el destino es ancho. Un chip que **no** navega no es presionable y se queda en `--row-h`. |
| `--fs-input` | `16px` | Piso del texto de `input`/`textarea`. **px absolutos a propósito**: es lo único que evita el zoom de iOS, y un `rem` se escala con la raíz. |

Los que ya los usan: `.ec-btn` (`EditableCard`), `.ff-add` / `.ff-drop` / `.ff-field`
(`form-fields.css`), `.cs-header` (el header de sección plegable; el componente
`CollapsibleSection` que lo usaba ya no está en `src/` —el plegable vivo es `Disclosure`, ver
«Primitivas»—), `.dz__sum` (`Disclosure`), `.select-row` (`theme.css`, y con él
`Combobox` y todo popover). **Un control nuevo arranca en `--tap-h`; si querés menos, justificá
por qué no se toca.**

Un ✕ dentro de una fila no crece a 44px de caja —agregaría una fila entera a la lista—: mide
24px visibles y expande su área con `::before { content: ''; position: absolute; inset: 0 -8px }`
sobre un `position: relative`. Blanco táctil sin costo de layout.

### Breakpoints — tres, y ninguno más

Un cuarto ancho hace que un formulario cambie de forma en un punto donde su pantalla contenedora
no cambia. Los tokens viven en `theme.css` como documentación; en la media query va el número
literal (CSS no acepta `var()` en la condición de un `@media`).

| Token | Ancho | Qué cambia al cruzarlo |
| --- | --- | --- |
| `--bp-shell` | **768px** | El chrome. Abajo: tab bar, sin sidebar, modales a pantalla completa, popovers como sheets. **Es el único breakpoint que decide si la app es táctil.** |
| `--bp-stack` | **640px** | Las grillas `etiqueta · valor` se apilan, `ff-row-split` se vuelve columna, la tabla pasa a filas de dos líneas. |
| `--bp-split` | **1100px** | Aparece la segunda columna: detalle al lado de la lista, índice del editor al costado del formulario. |

Escribir el número suelto está bien. Inventar un cuarto ancho, no.


### Radio y sombra

- Radio por token: `--radius-lg` (12px) para cards, paneles y sheets; `--radius` (8px) para botones y controles; `--radius-sm` (6px) para chips y elementos chicos. No inventes `10px`.
- Sin `box-shadow` de color. Máximo el pulso de `.live-dot`.

## Primitivas listas para reutilizar

Antes de escribir CSS nuevo, buscá acá — todas viven en `theme.css` y son globales:

- `.panel` / `.panel__header` (`--dim`) — card con header en display (v4.1: sin caja alta).
- `.link` — **el link de texto dentro de una fila, card o panel**: `--info`, al hover `--fg` subrayado sin fondo, foco con contorno. El `<a>` sin clase (texto corrido) usa el video inverso global; ver «Trampas conocidas».
- `.settings-section` + `.section-header` / `.section-head-text` / `.section-head-actions` / `.section-desc` — **la caja de una pantalla de configuración.** Es la que usan Tareas, Board, Agentes, Pipeline, Acciones, Tools, System Prompts y Repos, y por eso las ocho tienen el mismo alto de caja, el mismo `h2` y el mismo espacio hasta la primera fila. Vivía copiada `scoped` en nueve componentes hasta que las copias derivaron (radios de 8/10px que el reset pisa, dos tamaños de `h2`, tres márgenes de descripción distintos): **no la vuelvas a declarar en un componente.**
- `ui/ScopeGroup.vue` — el grupo por ámbito dentro de una de esas secciones (ver abajo).
- `ui/EditableCard.vue` — **la caja de una fila editable**, para toda lista que se puede abrir a un
  detalle (repos, agentes, statuses, reglas, acciones, tools, catálogo MCP). Borde, hover, ✕ y área
  de click en un solo lugar — ver "Botones" más abajo. `padding: 0.65rem 1rem` (subido desde el
  `0.15rem 0.6rem` original en dos pasadas: primero a `0.4rem 0.75rem` en el ajuste de Pipeline
  —con contenido de varias líneas el padding vertical mínimo dejaba el texto pegado al borde de
  la caja—, después a este valor porque el paso anterior seguía leyéndose apretado. Es el
  primitivo de TODAS las listas editables, así que un valor más denso en una lista larga (Tools,
  catálogo MCP) es un costo real: menos filas por pantalla sin scrollear. Si una lista puntual
  necesita más densidad que esto, la respuesta es un override local en esa sección, no bajar el
  default compartido.
  El `gap` entre filas de una lista (`.rs-list`, `.repos-list`, etc.) es aparte y lo declara cada
  sección: **Pipeline usa `0.5rem`**, más separación que la densidad por defecto porque agrupa por
  evento (ver `groupByEvent` en `RulesSection.vue`) y una fila apretada contra la siguiente hacía
  difícil ver dónde terminaba un grupo y empezaba el otro.
- `.btn` + `.btn--primary` / `.btn--danger` / `.btn--destructive` / `.btn--ghost` — **usá esto en vez de reinventar `.btn-save`/`.btn-cancel` por componente.** Ver "Botones" más abajo para cuál va en cada caso.
- `.uc-label` — **el label de un campo**, y de cualquier dato con nombre (celda de tile, fila de
  meta). Sans, `--fs-chrome`, 500, en `--fg-dim`, escrito como se dice (v4.1; antes, caja alta
  mono con tracking). Ocho componentes se declaraban su propia
  copia idéntica (`.af-lbl`, `.cre-lbl`, `.wce-lbl`, `.na-lbl`, `.rse-lbl`, `.ts-lbl`…) porque la
  global estaba un escalón más apagada (`--fg-dimmer`, la ranura de los placeholders); se corrigió
  el token y se borraron las copias. **No la vuelvas a declarar.**
- `ui/form-fields.css` — **el kit de campo denso**: la caja (`.ff-field`), el hint (`.ff-hint`), el
  error (`.ff-error`), la fila de par clave/valor (`.ff-list-*`) y los botones de alta y baja de una
  lista (`.ff-add` / `.ff-drop`). Se importa con `<style scoped src="@/ui/form-fields.css">`, así el
  scope sigue siendo por componente. Es lo que usan los forms de acción, el editor de condiciones y
  el ámbito de una regla y los settings de provider; los forms de source todavía tienen su propia
  copia con otro prefijo (deuda, ver abajo). **Un formulario nuevo lo importa en vez de reinventar
  el input.**
- `ui/ConditionRows.vue` (+ `ui/conditionRows.ts`) — la fila `campo · operador · valor` de una
  condición, y los grupos «todas / alguna» anidados (la forma de `ConditionRow` de `@ia-flow/rules`,
  la del `when` del engine). Los campos llegan por prop (`ConditionField`: el tipo elige los
  operadores, `values` vuelve el valor una lista, `off` + `offHint` lo apagan con su motivo). Lo
  usan las tarjetas de flujo (campos de `TASK_EVENTS`, vía `conditionFields` de
  `features/flows/fields.ts`) y el lienzo de eventos (campos del esquema del tipo elegido).
- `ui/SchemaForm.vue` (+ `ui/schemaForm.ts`) — **un formulario armado de un JSON Schema de
  objeto**: texto, número, sí/no, `enum` y lista de textos, con el kit de `form-fields.css`. Los
  textos son `ui/TemplateInput.vue`: aceptan `{{campo}}` y, al escribir `{{`, ofrecen debajo (en el
  flujo, R6) los campos que llegan por `paths`.
- `.mono` — opt-in de la familia mono en un nodo suelto.
- `.kbd` / `.kbd--primary` — pill de tecla para la barra de hints.
- `.hairline` — separador de 1px.
- `.select-row` / `.select-row--active` — fila de menú con video inverso.
- `.filter-chip` — **el chip de filtro presionable** (proyecto en la toolbar de la bandeja y en
  Config, tipo de decisión en «Después»): `--tap-h-sm`, `--radius-sm`, borde `--border` y, con
  `aria-pressed="true"`, video inverso (el contador de adentro hereda el color). Había tres copias
  (`.tb__chip`, `.dq__chip`, `.cfg__chip`) con radios distintos: **no la vuelvas a declarar.**
- `.skeleton` / `.reveal` / `.sr-only` — **cargando, y lo que llega.** Mientras una sección espera
  SU dato se dibuja su esqueleto: bloques `.skeleton` (en `--panel-hi`, con un brillo sutil que
  cruza; quietos con `prefers-reduced-motion`; nunca `--ai`) con la forma y el alto aproximado de lo
  que va a pintar, para que el layout no salte. Los bloques son `aria-hidden`; la sección que los
  contiene lleva `aria-busy="true"` y un «cargando …» en `.sr-only` (una sola vez por dato: si dos
  esqueletos esperan lo mismo, se anuncia uno). Al llegar, `.reveal` (fade + 4px, 180 ms,
  escalonado con `--reveal-i`, sin animación con `prefers-reduced-motion`) y **sólo en la primera
  carga**: un refresco mantiene lo pintado, sin volver al esqueleto. El orden en que aparecen es el
  orden real en que llegan los datos; no se finge progreso. En la bandeja,
  `features/inbox/loading/SectionSkeleton.vue` arma las formas (titular, «Lo primero», filas de
  «Después», celdas del pipeline, épicas, feed). Reemplaza al texto «· cargando…».
- **El kit de la bandeja** (`features/inbox/`, de dominio: no vive en `ui/`). Cada pieza se usa en
  tres lugares o más; antes de escribir otra forma de lo mismo, usá esta:
  - `Disclosure.vue` — **el plegable**: un `<details>` con su línea de resumen a `--tap-h`
    (chevron `▸` que gira, el título y, al lado, lo que se ve plegado), foco visible. `tag` dice si
    el título es encabezado (`h2`/`h3`) o no (`span`); el encabezado va **fuera** del `<summary>`
    (para lectores de pantalla) porque adentro VoiceOver lo aplana. Lo usan el feed, el pipeline
    en una línea, el board de GitHub y sus columnas, la leyenda y el «Detalle técnico».
  - `decisions/InlineConfirm.vue` — **la confirmación en línea**: reemplaza al botón en la misma
    card, dice qué se firma, dónde y con tu usuario de GitHub, y ofrece Cancelar / «<Verbo>
    ahora». Nunca `window.confirm` ni un modal. El botón que la abre lleva `…`.
  - `decisions/ActionError.vue` + `queue/advice.ts` (`actionFailure`, `loadFailure`) — **el error
    pegado al botón que falló** (o a lo que no cargó): `role="alert"`, `✕ qué pasó` en `--danger`,
    `→ qué hacer` en `--info` y Reintentar. Es la forma de «Errores» (abajo) para la bandeja.
  - `decisions/RefLink.vue` + `queue/shortRef.ts` — **el link corto a GitHub** `seller#4302 ↗`
    (`shortRef`, `prShortOf`), a `--tap-h`, `target="_blank" rel="noopener"`.
  - `decisions/AgeStamp.vue` + `queue/age.ts` — **la antigüedad**: mono, cifras tabulares, en
    `--warn` desde las 24 h. Toda card o fila con fecha la usa.
  - `section.css` (`.sec-hd`) — el encabezado de sección de la bandeja, importado `scoped`.
- `ui/TabBar.vue` — **los destinos bajo `--bp-shell`**: una ruta (`to`) o una acción (`press`,
  el asistente), badge que en cero no se dibuja (R10) y punto de novedad. El ícono va por slot.
  Es LA barra fija de la pantalla (R4): un detalle con su barra de acciones la tapa.
- `ui/SwipeRow.vue` — **acciones al deslizar una fila** (el dedo, no el mouse): las acciones
  quedan debajo, a 5.5rem cada una; se suelta pasada la mitad y queda abierta, abrir una cierra
  la otra y tocar una abierta la cierra. Cerrada, sus botones salen del foco y del lector: quien
  la usa deja las mismas acciones a un toque dentro de la fila.
- `ui/BottomSheet.vue` — **el overlay de la capa táctil.** Bajo `--bp-shell` un popover anclado a su
  disparador queda fuera de pantalla en cuanto sube el teclado virtual (R6), así que todo overlay
  es este sheet: `translateY` en 150ms, backdrop al 60% que cierra al tocar, radio superior de
  12px. Sobre el breakpoint se dibuja centrado. Es un contenedor y nada más — el contenido va por
  el slot, y por eso puede vivir en `ui/`.
- `ui/StickyActionBar.vue` — **dónde vive `Guardar`** cuando el formulario mide diez pantallas
  (R3). **Reemplaza a la tab bar, no se suma a ella** (R4): dos barras fijas son 108px de una
  pantalla de 800 y compiten por el mismo pulgar. Lleva al lado qué hay sin guardar, porque un
  `Guardar` deshabilitado no dice por qué.
- `ui/FormFooter.vue` — **el pie de un formulario, y el único.** Eliminar a la izquierda separado,
  qué hay sin guardar en el medio, Cancelar y Guardar a la derecha. Bajo `--bp-shell` delega en
  `StickyActionBar` (R3, R4); arriba es un pie de diálogo que no scrollea (R26). Existe porque
  había cuatro formas de guardar en siete pantallas de configuración, y unificarlo se ve más que
  cualquier cambio de campo. En un ámbito heredado no se dibuja: ahí hay `Cerrar` (ver
  `ScopeGroup`).
- `components/ListControlsBar.vue` — **la segunda fila del chrome de una lista** (R12): vista ·
  filtro activo · `filtros ⌄`. Bajo `--bp-shell` los filtros van al sheet y en la fila queda el
  filtro activo; arriba, el panel va inline y no hay botón — el input de filtros ES el flujo de
  esa pantalla.
- `components/BucketHeader.vue` — **el encabezado de un bucket de disposición**: 26px, pegajoso,
  con la disposición, su cuenta y el desempate que gobierna abajo. Es lo que hace que Tareas, Qué
  sigue, Runs y Board se lean como recortes del MISMO orden y no como cuatro listas.
- `ui/FullScreen.vue` — **un detalle o un formulario que ocupa la pantalla.** Bajo `--bp-shell` un
  detalle es una pantalla con `←`, nunca un modal centrado (A3, A5); arriba, el diálogo centrado
  que un mouse espera. Trae el backdrop, el `Escape`, el bloqueo del scroll de fondo y el pie que
  no scrollea (R3), y su barra reemplaza a la tab bar (R4).
- `ui/JsonConfigField.vue` — **el `Record<string, unknown>` editado como JSON crudo**, para el
  source o el provider que todavía no tiene formulario propio. Era la misma pieza escrita dos
  veces con dos prefijos.
- `ui/FollowTail.vue` — **un stream que crece sin robarte el renglón que estás leyendo** (T7).
  Corrige el `scrollTop` por lo que creció arriba y ofrece `↑ N nuevos`. Necesita que la lista
  tenga scroll propio.
- `ui/LogLine.vue` — **una línea de log, y una sola** (T7): hora · nivel · origen · mensaje, que
  se trunca y se abre. El nivel es el color de un glifo, no un badge.
- `composables/useDispositionOrder.ts` — **el orden congelado + el agrupado por bucket.** Lo
  comparten las vistas que son recortes del mismo orden (O6).
- `components/DataRow.vue` — **la fila de datos que entra en 390px** (T6, A4): columnas en `ch`
  sobre `--bp-stack`, dos líneas apiladas debajo, con el glifo fijo a la izquierda. Las columnas
  llegan por variable, así que cada tabla trae las suyas. Es para una tabla **genérica**: tiene
  tres zonas (glifo · identidad · estado) y las celdas extra se auto-ubican. Una fila de dominio
  con más zonas y una línea de verbo propia se escribe como pieza suya con la misma idea —
  `components/TaskRow.vue` (la tarea, para sus tres pantallas) y
  `features/executions/RunRow.vue` (la ejecución) son las dos que hay. Dos
  cosas que cuestan caro y no se ven en un test: las medidas en `ch` se
  resuelven contra la fuente del CONTENEDOR de la grilla, así que la fila y su
  encabezado tienen que compartir base —y declarar las columnas una sola vez,
  en una variable que las dos hereden—; y el corte entre apilada y columnas
  sale del ancho de la LISTA, no del de la ventana. El sidebar y la columna de
  detalle son dos anchos que el `@media` no ve: a 1600px de ventana, con el
  detalle abierto, la lista mide 794. Por eso `RunRow` pregunta por su
  contenedor (`@container`, con `container: <nombre> / inline-size` en el
  wrapper) — es la excepción a los tres breakpoints (ver «Patrones de vista»).
- `components/KbdBar.vue` — **la barra de atajos** al pie de una lista navegable. Anuncia sólo lo
  que `useKeyboardNav` bindea; no se renderiza bajo `--bp-shell` (`v-if`, no `display: none`).
- `components/FinishedTodayPanel.vue` — lo que terminó hoy, con lo que falló primero.
- `components/RunningRunsPanel.vue` — los runs en vuelo, con su duración corriendo y el botón de
  abortar. Lo comparten Ejecuciones y Qué sigue.
- `composables/useIsMobile.ts` — `useIsMobile()` (bajo `--bp-shell`) y `useIsSplit()` (sobre
  `--bp-split`). Un listener por query para toda la app.
- **Reordenar** — el handle `⠿` es un `button` al costado de la fila (`features/flows/BoardCard.vue`,
  el orden de las tarjetas de una columna): se arrastra con Pointer Events desde el handle
  (`touch-action: none` sólo ahí, así no compite con el scroll; la API de drag de HTML5 **no
  dispara en táctil**) y se mueve con **Alt+↑/↓** cuando tiene el foco — ↑/↓ solas quedan para
  moverse entre filas. **No hay botones `↑`/`↓`**: serían dos blancos más haciendo el trabajo del
  handle. Que sea un `button` no es cosmético: arrastrar no existe sin mouse, y el orden decide
  qué corre primero. (`composables/useDragReorder.ts` y la clase `.drag-handle` salieron en #256;
  la próxima lista que se reordene extrae el gesto de `FlowBoard.vue` a `composables/`.)
- `.live-dot` — 7px con blink, para un run en vuelo. `.cursor-block` para el cursor de terminal.
- `[data-kbd-item]` — marcá la fila navegable y el foco lo pinta `theme.css`; no escribas tu propio `:focus-visible`.

## Botones

Una sola caja (`.btn`) y cuatro variantes. Lo que cambia entre ellas **no es el tamaño ni la forma: es el peso visual**, y el peso codifica cuánto cuesta deshacer la acción.

| Clase | Se ve | Cuándo |
| --- | --- | --- |
| `.btn` | contorno `--border-hi` sobre `--panel-hi`, texto `--fg-mute` | Lo neutro: `Cancelar`, `Cerrar`, un filtro, un toggle. **Es el default** — si dudás, es éste. |
| `.btn .btn--primary` | relleno `--accent`, texto `--panel` | **Uno por pantalla.** La acción que la pantalla existe para hacer: `Guardar`, `+ Agregar agente`, `Crear`. Dos primarios en la misma fila es que ninguno lo es. |
| `.btn .btn--danger` | contorno `--danger`, texto `--danger`, fondo `--red-bg` en hover | Peligroso pero **reversible**: `Archivar proyecto`, `Quitar de la lista`, `Revertir`. |
| `.btn .btn--destructive` | relleno `--danger`, texto `--panel` | Destructivo y **sin vuelta atrás**: `Eliminar permanentemente…`. Es el único botón que pesa más que el primario de su pantalla, y tiene que costar apuntarle. Va siempre detrás de una confirmación. |
| `.btn .btn--ghost` | sin borde ni fondo, texto `--fg-dim` | Acción terciaria dentro de una fila o un header, donde un borde más sería ruido. |

Reglas que no se ven en la tabla:

- **Orden en una fila de acciones: neutro → primario → peligroso.** El destructivo va último y separado; nunca pegado al primario, porque el gesto para uno queda a un pixel del otro.
- **El sufijo `…` significa "abre una confirmación"**, no "esto borra". `Eliminar permanentemente…` pregunta; `Eliminar permanentemente` (dentro del diálogo) ejecuta.
- **Deshabilitado, no escondido**, cuando la acción existe pero todavía no aplica (`Guardar` sin cambios): `.btn:disabled` ya lo atenúa. Se esconde sólo lo que en ese ámbito **no existe** (ver `ScopeGroup`: en un detalle heredado no hay `Guardar`, y por eso no se dibuja apagado).
- **El texto nombra la acción, no el widget.** `Archivar proyecto`, no `OK`.
- **Un ✕ o un ↺ dentro de una fila no es un `.btn`** — lo dibuja `EditableCard` (slot `actions`), que ya les da la caja de `--row-h`.

**Deuda conocida:** hay ~30 clases de botón por componente (`ts-btn`, `na-btn`, `rem-btn`, `pspt-btn`, `btn-save-sm`…) que reinventan esta caja con otros paddings y radios. No agregues una más; cuando toques un componente que tenga la suya, migrala.

## Anatomía de un formulario de configuración

Siete dominios se configuran en esta app —agente, regla, acción, system prompt, tool, provider,
entorno— y hasta acá cada uno decidía por su cuenta con qué kit de campo se escribía, cómo
agrupaba sus bloques y en qué orden los ponía. El mismo dominio cambiaba de forma según desde qué
pantalla se abriera. Esta sección es la definición que faltaba: **no pide una pieza nueva del
design system** — el kit de campo, `CollapsibleSection`, `FormFooter`, `StickyActionBar`,
`FullScreen`, `ScopeGroup` y `JsonConfigField` ya existen.

### Las cinco franjas, en este orden

Todo editor de configuración tiene las mismas franjas, con o sin contenido. El orden no es
estético: va de lo que **identifica** al ítem a lo que **ajusta cómo corre**, que es también el
orden en que se llena por primera vez y el inverso de la frecuencia con que se vuelve a tocar.
Una franja vacía no se dibuja; **una franja no cambia de lugar entre dominios** (R19).

| # | Franja | Qué lleva | Cómo se dibuja |
| --- | --- | --- | --- |
| 1 | **Qué es** · identidad | Nombre, id, tipo, activo. Uno a cuatro campos, todos obligatorios, ninguno con default. | campos sueltos, siempre visible |
| 2 | **Qué hace** · definición | El cuerpo del dominio: el texto del prompt, el comando, los params, los pasos, el contrato de salida. Es la razón por la que se abrió el formulario. | campos sueltos o una lista, **nunca detrás de un chevron** — aunque sea largo |
| 3 | **Cuándo aplica** · ámbito y disparo | Proyecto, repo, condiciones, evento, cron, orden de evaluación. | sección abierta cuando el ítem existe por su disparo (una regla, un agente); cerrada cuando es un filtro opcional sobre algo que ya funciona |
| 4 | **Cómo corre** · ejecución | Provider, modelo, tools, límites, timeouts, reintentos. Todo con un default que ya funciona. | secciones cerradas, máx. 4 |
| 5 | **Crudo** · escape hatch | El JSON que todavía no tiene formulario (`JsonConfigField`), overrides, campos que el server acepta y la UI no modela. | siempre última, siempre cerrada, un `ff-more` o una sección |
| — | **Pie** | Eliminar a la izquierda separado, qué hay sin guardar, Cancelar y Guardar a la derecha. | `ui/FormFooter.vue`. En un detalle heredado no hay pie: hay `Cerrar`. |

### Tres formas, no dos

Primero se decide la **forma** del dominio. Recién si es un formulario largo aparece la pregunta
de las secciones.

| Forma | Cuándo | Qué es | Dominios |
| --- | --- | --- | --- |
| **Form libre** | Hasta 6 campos, todos necesarios | Franjas 1 y 2 y nada más. Sin encabezados internos: un chevron sobre tres campos es un clic para llegar a lo único que hay. | system prompt · tool · registro de provider · repo |
| **Lista** | El contenido son N pares clave/valor o N filas iguales | No hay formulario: hay `ff-list`, se lee densa y se edita a `--tap-h`, y `+ agregar` es su última fila (R11). | entorno · headers · args · params · condiciones |
| **Formulario con secciones** | 7 campos o más, con bloques ignorables | Bajo `--bp-split`, **cada franja es un `CollapsibleSection`** con el título y el resumen que el rail muestra arriba de ese ancho — el chevron y el rail son dos presentaciones del mismo índice, así que ofrecen la misma lista (R24). Arrancan abiertas las que tienen campos obligatorios y cerradas las que no (R20). | agente · regla · acción |

### El test de las tres condiciones

Un bloque se pliega **sólo si cumple las tres**. Si falla una, sus campos van sueltos en el flujo,
en la franja que les toca.

1. Tiene **tres campos o más**. Dos campos detrás de un chevron es esconder para no ordenar.
2. Se puede **guardar sin abrirlo**: todo campo adentro es opcional o tiene default. Lo
   obligatorio nunca está detrás de un chevron.
3. Su estado cerrado se **resume en una línea** de valores. Si no se puede resumir, es porque
   adentro hay dos cosas distintas: son dos secciones.

Y dos topes: **máximo cinco secciones** por formulario —la sexta quiere decir que el ítem son dos
ítems— y **nunca una sección dentro de otra**: el segundo nivel de chevron esconde campos que ya
nadie encuentra.

### Las cinco ranuras de texto de un campo

Cada una contesta una pregunta distinta. La confusión que esto corrige es que la misma frase
aparecía a veces como label largo, a veces como hint y a veces como descripción de sección — y
cuando aparecían dos a la vez, se repetían.

| Ranura | Clase | Qué dice |
| --- | --- | --- |
| **label** | `.uc-label` | Nombra el valor en una a tres palabras, sin verbo y sin artículo. **No repite el dominio**: dentro del editor de un agente es `Nombre`, no «Nombre del agente». Siempre arriba del control (R5). |
| **placeholder** | — | El **default efectivo** o la forma esperada, entre guiones cuando es una ausencia: `— sin límite —`, `todos`, `fix/sms-add-sid`. Un default se dice acá, **nunca** en el hint. |
| **hint** | `.ff-hint` | Sólo si el valor tiene una **consecuencia que no se adivina**, y arranca por esa consecuencia. Una línea, dos a 390px. Si lo único que diría es lo que ya dice el label, no hay hint. |
| **error** | `.ff-error` | **Reemplaza al hint** en el mismo lugar — nunca se apilan, o el campo cambia de alto al validar. Mensaje literal y qué hacer, en una línea. |
| **`ⓘ`** | `ui/HintIcon.vue` | El **porqué**, no el cómo: el párrafo que explica el mecanismo. Va pegado al label. Nunca guarda la única información necesaria para llenar el campo — eso sería hover como único camino (R7). |

### El ancho no reordena: revela

Las franjas son las mismas y en el mismo orden en los tres regímenes. Lo único que el ancho
decide es **dónde vive el índice**.

| Ancho | El índice | El formulario | El pie |
| --- | --- | --- | --- |
| `< 768` | plegado en el flujo: **una entrada por franja**, el encabezado de su `CollapsibleSection`, con el mismo resumen que el rail | una columna, campos apilados, texto de input a `--fs-input` | `StickyActionBar` — reemplaza a la tab bar (R3, R4) |
| `768 – 1100` | igual que arriba: no hay ancho para una columna de índice sin comerse el formulario | una columna de `46rem` como máximo (`.ff-col`); los pares vuelven a compartir fila (`ff-row-split`) | pie del diálogo, alineado a la derecha, sin scrollear |
| `1100 +` | **rail al costado**: las franjas como ítems de `--tap-h`, con punto de estado y resumen. Una visible a la vez | la misma columna de `46rem`, centrada en el espacio que queda | pie del diálogo + tercera columna con lo que falta y el efecto |

Un chevron y un rail son **dos presentaciones del mismo índice**, no dos diseños — y por eso
listan lo mismo: las mismas franjas, con el mismo título y el mismo resumen. Lo único que el
ancho decide es si ese índice está plegado en el flujo o al costado. El rail de
`AgentEditorModal` es la implementación de referencia del régimen de 1100+.

Sobre `--bp-split` una franja NO lleva encabezado propio: el rail ya la nombra y sólo se dibuja
la activa, así que repetirlo sería la identidad dos veces (R9).

## Campos — deuda conocida

Los labels, la caja del campo, la fila de condiciones y el pie ya están unificados (ver las
primitivas de arriba). **Esta tabla se mide, no se recuerda**: cada fila trae el `grep` que la
cuenta, así que la siguiente persona sabe si sigue siendo cierta sin releer diez archivos.

| Familia | Estado | Cómo se mide |
| --- | --- | --- |
| Input de texto plano | tres archivos con `padding: 0.5rem 0.65rem; border: 1px solid var(--border-hi)` copiado — `--border-hi` es el borde de **foco**, no el de reposo: `DaemonModeField`, `ProjectOverviewTab`, `PromptEditor` | `grep -rl 'padding: 0.5rem 0.65rem' apps/web/src` |
| Listas `+ agregar` / `✕` | cinco vocabularios (`.ff-*`, `.oe-*`, `.tp-*`, `.btn-add-mcp`, `.srs-*`); el de `ToolParamsEditor` (`.btn` densificado) es el correcto | `grep -rl 'oe-\|tp-\|btn-add-mcp\|srs-' apps/web/src` |
| Grilla de **provider por agente** | la caja del campo ya está migrada en los tres; queda `.pc-grid` —el layout de dos columnas— copiado entre dos | `grep -rn 'pc-grid' apps/web/src` |
| Familia mono escrita a mano | cuatro archivos con `ui-monospace, SFMono-Regular` en vez de `--font-mono` | `grep -rl 'SFMono-Regular' apps/web/src` |

Cuando toques uno de esos archivos, migralo al kit — no le agregues un campo más con el prefijo
viejo.

**Lo que salió de esta tabla, y por qué no vuelve.** El rediseño de los siete formularios de
configuración cerró seis familias enteras: el kit local de campo (`class="label"` / `.input` /
`.field-hint`, que vivía en los seis formularios más largos), `.ts-field` de Tools (la última caja
de `--row-h` donde se escribía), las clases sin declarar de `AnthropicApiSettingsForm`, las cuatro
formas de guardar (hoy `ui/FormFooter.vue`), las dos copias de la textarea de JSON y los cinco
prefijos de los forms de source. Los `grep` de arriba son la forma de saber si alguna volvió.

`EntornoSection.vue` también salió: está migrado al kit, con modo lectura/edición por grupo,
títulos pegajosos y barra fija. **Es el arquetipo «lista» funcionando** —leer densa, editar a
`--tap-h`, agregar en la última fila— y los otros seis dominios copian de ahí, no al revés.

## Ámbito: lo propio y lo heredado

Cinco dominios se configuran en dos niveles —agentes, reglas (Pipeline), acciones, tools y system prompts— con la misma convención: `projectId: null` es **global** y lo ve todo el mundo; `projectId: 'X'` es de X. Un proyecto ve la **unión**: lo suyo más lo global.

La primera pregunta de esas pantallas no es "¿qué hay acá?" sino **"¿qué puedo tocar acá?"**, así que la respuesta es estructural y no un cartel:

- **Dos grupos, siempre en el mismo orden:** lo propio arriba, lo heredado abajo. Los dibuja `ScopeGroup` (`variant="own" | "inherited"`), con el contador al lado del título y, en el heredado, el badge `solo lectura aquí` más una línea que dice **dónde sí se edita** (`edit-hint="General → Pipeline"`). Sin esa línea, "no se puede" es un callejón sin salida.
- **Los encabezados aparecen sólo si hay dos ámbitos que distinguir.** En General —donde las globales *son* las propias— serían chrome que no informa nada.
- **Lo heredado se lista completo y se abre.** No es una nota al pie: son reglas y agentes que están corriendo sobre este proyecto. La fila es clickeable y lleva al **mismo** detalle que la de una propia.
- **El detalle heredado se lee entero, no se toca.** El cuerpo del formulario va dentro de un `<fieldset :disabled>` —el navegador desactiva todo control anidado sin que cada sub-editor reciba un prop— y el pie ofrece `Cerrar` en vez de `Cancelar`/`Guardar`. Un formulario editable que descarta lo escrito es una promesa falsa; esconder sólo el botón Guardar no alcanza.
- **Nunca deshabilites la fila para "avisar" que es heredada.** Se atenúa (`muted`) y se marca con el tag `global`; el camino a leerla queda abierto.

Al escribir el `<fieldset>` hay que neutralizarle el chrome que trae por default: `border: 0; margin: 0; padding: 0; min-inline-size: 0` — sin lo último no se encoge dentro de un contenedor flex.

## Trampas conocidas

- **Links.** El video inverso de `a:hover` (`theme.css`: `a:not([class]):hover`) sólo aplica a un `<a>` sin clase (texto corrido). Un link dentro de una fila, card o panel lleva `.link` (`--info`; al hover `--fg` subrayado, sin fondo; foco con contorno `--accent`). Un `<a>` con otra clase (`.btn`, una fila clickeable, un chip) define su propio `:hover` completo (background y color). Nunca pises sólo color: con el `a:hover` viejo eso dejaba un bloque verde sin texto.
- **Los inputs traen `color: … !important`.** Es para que el CSS legacy con `background: #fff` siga legible. No pelees contra eso; sacá el `#fff`.
- **`h1`–`h6` ya son `--font-display` y `font-weight: 700`.** No los vuelvas a declarar.

## Patrones de vista

- **Header de sección:** título en `--font-display`, en minúscula normal; la jerarquía la da el tamaño (`--fs-num` en una pantalla de configuración, el del cuerpo con 600 dentro de la bandeja), no la caja alta. Sub-copy en `--fg-dim`. Usá `.section-header` con `.section-head-text` (el texto, que se encoge) y `.section-head-actions` (los botones, que no): sin eso un título largo empuja el botón primario fuera de la caja.
- **Sub-navegación:** dos o tres listas hermanas de UNA pantalla (corridas y eventos de una tarea; pipelines y catálogo en Config) son pestañas subrayadas arriba del contenido, una a la vez, con su cuenta al lado. Más destinos que eso son pantallas, no pestañas.
- **Tabla:** grid con `grid-template-columns` en `ch`, filas de `--row-h`, hairline `--border-mute` entre filas.
- **Card de lista:** borde `--border`, hover que cambia superficie a `--panel-hi` y marca el borde izquierdo con la ranura del dominio (`--info` para algo navegable). El foco lo pone `[data-kbd-item]`.
- **Chip / tag:** una sola caja para todos los tipos — `line-height: var(--row-h)`, mono, `--radius-sm`, borde hairline. Lo que varía entre tipos es **el color del glifo**, no la caja: así una fila de tags heterogéneos se lee como una unidad.
  **Excepción — el chip de razón de la bandeja** (`decisions/ReasonChips.vue`): el porqué de una
  decisión («desbloquea 2», «espera seller#12», «falló 2 veces») no es un tag de tipo sino un
  estado, y el mockup lo pinta con **fondo de estado sin borde**: neutro en `--panel-hi`, `hot`
  en `--green-bg`/`--accent`, `warn` en `--yellow-bg`/`--warn`, `bad` en `--red-bg`/`--danger`.
  Misma altura (`--row-h`), mono y `--radius-sm` que el chip; no es presionable. Se usa sólo para
  razones (máx. 3 en «Lo primero», 2 por fila); un tag de tipo sigue siendo la caja única.
  La única razón que navega es la de la **épica** («épica #2012 … 3/19»): abre la épica con sus
  sub-issues (`EpicDetailDrawer`). La pastilla se ve igual, con el texto en `--info`, y el blanco
  táctil es el botón que la envuelve (`--tap-h-sm`).
- **Truncado:** truncá lo mínimo. Dentro de un chip, sólo el texto variable (el glifo y el estado quedan siempre visibles). Un título de lista **envuelve**, no trunca: esconder el final de un título esconde justo lo que distingue una fila de otra.
- **Ausencia:** decila, no la calles — `sin rama`, `sin PR` en `--fg-dimmer`. Pero sólo cuando *sabés* que no hay; si el dato no llegó, no muestres nada (un "no sé" dibujado como "no hay" es peor que el silencio).
- **Ancho del contenedor, no de la ventana.** Un componente que vive en una columna (la bandeja con el aside o el menú lateral) cambia de forma según el ancho de su contenedor (`@container`, con `container: <nombre> / inline-size` en el wrapper), no del viewport: a 1100–1280 la ventana pasa 640 pero la columna de «Después» no tiene ancho para la fila en una línea. Los tres breakpoints (640/768/1100) siguen siendo los únicos anchos de **ventana**; el corte de un `@container` es el ancho que la pieza necesita, y se justifica en un comentario junto a la regla. Hoy: `DecisionRow` (contenedor `decisions`, en `DecisionQueue`) y `FirstDecision` (contenedor `first`) a **36rem** — edad, toggle y botón ocupan hasta ~13rem y al título le quedan ≥ ~17rem en la misma línea; debajo, apilada.
- **Selección:** video inverso (`background: var(--accent); color: var(--panel)`); nunca outlines de color.

## Glifos

`●` proceso vivo / abierto · `○` detenido / draft · `◐` en curso (en la bandeja, también trabada / para relanzar) · `↻` volver a correr (re-review, rerun) · `✓` completado / mergeado · `✕` fallo / cerrado · `⛔` bloqueado · `⎇` rama · `▸` cursor de fila · `→` acción sugerida · `↗` abre afuera · `➜` prompt · `✦` salida de IA · `◆` bot / integración (Slack, agentes) · `·` detalle secundario.
Preferí Unicode sobre íconos SVG.

### Tono por tipo (bandeja)

En la cola de decisiones el color lo da el **tipo** de la decisión, no el grupo del runner: glifo
y verbo van en el tono; el título y el resto de la fila, en neutros. La tabla vive en código en
`features/inbox/queue/kinds.ts` (`TYPE_META`).

| Tipo | Glifo | Tono |
| --- | --- | --- |
| merge | `✓` | `--accent` |
| prd (aprobar) | `○` | `--info` |
| review / rerun | `↻` | `--accent` |
| answer (responder, destrabar) | `⛔` | `--warn` |
| relaunch (trabada) | `◐` | `--warn` |
| fail (crash, falla) | `✕` | `--danger` |
| otra | `→` | `--fg-mute` |

`◐` en la bandeja también quiere decir «trabada / para relanzar»: es una corrida que estaba en
curso y dejó de avanzar.

`✦` y `◆` estaban mezclados: el tag de Slack, el botón de review, el bot del selector de miembros
y la fila «Agentes» de `Más` usaban `✦`, que esta tabla ya reservaba para salida de IA. Se
separaron al construir la card de foco (R16) — el tag de Slack se dibuja en la MISMA lista, a
cuatro líneas de la card, que es justo la confusión que la regla existe para evitar.

## Errores

Un error no es un toast rojo. Es una línea `✕` en `--danger` con el mensaje literal del proceso y, debajo, una línea `→` en `--info` con la acción que lo resuelve. Copiable entera.

## Cuando falta un control — se pide, no se inventa

Un control que no está en este archivo **no se resuelve en el componente**. Un `<div>` con
`@click` que hace de botón, un `⠿` decorativo que sólo funciona con mouse o un chip que en
realidad navega son la forma en la que un sistema se desarma: cada uno se ve distinto, ninguno
tiene estado de foco, y la deuda de treinta clases de botón de la que habla este archivo empezó
exactamente así.

**El procedimiento, en tres pasos:**

1. **Buscá si ya existe con otro nombre.** Es el caso más frecuente. `.btn` y sus variantes,
   `.select-row`, el handle `⠿` de reordenar, `EditableCard`, `ScopeGroup`, `Disclosure` (el
   plegable), `ConditionRows`, `Combobox` (en vez del select nativo: filtra al escribir, filas de dos líneas), `BottomSheet`, `form-fields.css`. Si estás por escribir un
   `border: 1px solid var(--border-hi)` sobre un `height`, casi seguro estás reescribiendo uno.
2. **Si no existe, pedilo — y decí dónde MÁS sirve.** Un control que sólo sirve en una pantalla
   es una decisión local; uno que aparece en tres es una pieza del sistema, y la diferencia
   cambia cómo se diseña. En el pedido va: **qué decide** el control (no cómo se ve), **dónde
   más aparece** el mismo problema hoy, y **qué se rompe** sin él —si el trabajo puede seguir con
   una solución provisoria, o si queda bloqueado.
3. **Mientras tanto, degradá a algo que ya exista** y anotalo. Un `.btn` de más es reversible;
   un control nuevo a medio hacer se copia a otras tres pantallas antes de que nadie lo revise.

**Un pedido bien escrito tiene esta forma:**

> **Reordenar con el dedo.** Decide el orden de una lista donde el orden significa algo (qué
> regla gana, qué provider corre). Hoy sólo hay `.drag-handle`, que usa el drag nativo de HTML5
> y **no dispara en táctil**: bajo `--bp-shell` la lista es de sólo lectura sin que nada lo diga.
> Aparece en `RulesSection`, `ActionsEditor` y `ProviderChoicesEditor`. Bloqueante para
> reordenar en un teléfono; el teclado sigue funcionando en desktop.

### Controles pedidos al design system

Lo que hoy falta, con dónde más serviría. Un control que aparece en la columna «también sirve
en» con dos o más entradas es del sistema, no de la pantalla que lo pidió.

| Control | Qué decide | También sirve en | Estado |
| --- | --- | --- | --- |
| ~~Reordenar táctil~~ | — | — | **Hecho** — el handle de `features/flows/BoardCard.vue`: se arrastra con Pointer Events (mouse, dedo y lápiz por el mismo camino) y Alt+↑/↓ |
| ~~`StickyActionBar`~~ | — | — | **Hecho** — `ui/StickyActionBar.vue` |
| ~~`FullScreen`~~ | — | — | **Hecho** — `ui/FullScreen.vue` |
| ~~`LogLine` + `FollowTail`~~ | — | — | **Hechos y cableados** — `ui/`; en uso en los logs del daemon |
| ~~`DataRow`~~ | — | — | **Hecho** — `components/DataRow.vue`; las tablas se migran al tocarlas (Ejecuciones ya lo hizo, con `RunRow`) |
| ~~Barra de controles de lista~~ | — | — | **Hecho** — `components/ListControlsBar.vue` |
| ~~Encabezado de bucket~~ | — | — | **Hecho** — `components/BucketHeader.vue` |
| ~~Segmentado de vista~~ | — | — | Cubierto por `components/ListBoardToggle.vue` |
| `FilterByIds` | Filtrar una lista por un conjunto **explícito** de ids, sin tocar el orden. Se dibuja en la barra de controles como cualquier filtro y se saca con ✕. Los filtros de `TaskFiltersBar` son todos por campo: un conjunto de ids no se puede expresar hoy. | Runs y Board (mismo recorte, O6) · el detalle de un bloqueante, para ver las tareas que traba · el resumen de agentes, para ver los runs de una causa | **Pedido · sin aprobar.** Lo pide la card de foco (turno 9) para que un cluster se pueda tocar. Mientras tanto el cluster es texto en la línea del pick, y no se pierde nada más. |

Cuando uno de estos llegue diseñado, se agrega arriba con su primitiva y se borra de esta tabla.

## Reglas transversales — R1 a R26

Aplican a **cualquier** pantalla, incluidas las que ningún rediseño nombra. Son el criterio con el
que se revisa un cambio de UI: si una no se cumple, o se arregla o se dice por qué en el PR.

- **R1 · Blanco táctil.** Todo lo presionable mide `--tap-h` o más, **siempre** — no sólo bajo un
  breakpoint. `--row-h` es grilla, no blanco.
- **R2 · Nada de scroll horizontal.** Excepto una tabla de comparación explícita, y ahí con la
  primera columna pegajosa. **No es cosmético:** con la página más ancha que la ventana, la tab
  bar fija queda anclada a un ancho que ya no es el de la pantalla — el síntoma que se reporta no
  es "scrollea de lado" sino "se pierde el menú de abajo". Las dos formas de producirlo: una fila
  de controles donde todo es `flex: 0 0 auto` (nada puede achicarse, así que el último empuja), y
  un panel fijo con `min-width` mayor que el teléfono. Un `min-width` en `rem` sobre una tabla es la señal de que faltó
  decidir qué columnas importan.
- **R3 · La acción principal no scrollea.** Bajo 768px el `.btn--primary` del header baja a una
  barra fija al pie.
- **R4 · Una barra fija por vez.** Tab bar **o** barra de acciones, nunca las dos: 108px en una
  pantalla de 800 es el 13% gastado en chrome.
- **R5 · La etiqueta va arriba.** Bajo 640px, toda grilla `etiqueta · valor` se apila. Una
  etiqueta de `5rem` se lleva un cuarto del ancho de un teléfono.
- **R6 · Overlay anclado, no.** Y adentro de un sheet tampoco: un popover absoluto no cuenta para
  el alto del sheet, así que éste se dibuja del tamaño del input y la lista cae fuera de la parte
  visible (medido: sheet de 178px, doce opciones invisibles). Adentro, la lista va **en flujo** y
  el que scrollea es el cuerpo del sheet. Bajo 768px, popovers y dropdowns son bottom sheets. Un popover
  anclado a un input queda fuera de pantalla en cuanto sube el teclado virtual.
- **R7 · Sin hover como único camino.** Lo que sólo aparece en `:hover` es inalcanzable en
  táctil. Si es importante, se ve siempre; si no, va en el detalle.
- **R8 · Mobile primero en el CSS.** Reglas base para el teléfono y `min-width` para agregar
  densidad. Un `max-width` nuevo necesita justificarse.
- **R9 · Una sola barra de identidad.** El chrome y el encabezado de página no repiten el mismo
  nombre. Si el nombre está en la barra pegajosa, la página arranca en su contenido — y la barra
  mide `--tap-h`, no más, porque lo que hay ahí se toca.
- **R10 · Un resumen nombra excepciones, no filas.** Un panel de métricas arriba de una lista
  muestra lo que está **fuera de banda** y cuenta el resto. La tabla completa no se recorta para
  caber: se muda a la pantalla donde se audita. Y **un contador en cero no se dibuja**.
- **R11 · El blanco táctil es área, no alto — y editar es un modo.** R1 exige 44px de área de
  toque; no autoriza a duplicar el alto de una lista. Una lista larga se **lee** densa
  (`--row-h` por fila) y se **edita** a `--tap-h`, y el control de agregar es la última fila de la
  propia lista.
- **R12 · El chrome de una pantalla de lista son dos filas.** Identidad y controles, `--tap-h`
  cada una, en cualquier ancho. Nada de un header de página que repita lo que ya dice la barra.

Las cinco siguientes salieron de los turnos 6, 8 y 9 del handoff y estaban sólo ahí. Se migran
acá porque el código ya las cumple y un archivo que dice «doce» mientras el repo sigue quince es
la forma en que una regla se pierde.

- **R13 · Un dato que el server no tiene no se dibuja.** Sin pasos persistidos no hay timeline ni
  `3/5`; sin `p50` no hay aviso de lentitud; sin `prUrl` no se afirma «sin PR». La banda se omite
  entera, no se rellena con un placeholder.
- **R14 · Un tab es un lugar donde se trabaja, no un índice.** Tareas, Runs y Más son los tres
  modos de uso: decidir, vigilar, configurar. Todo lo demás —Agentes, Pipeline, Repos, Board— se
  alcanza desde la fila o el encabezado que lo menciona, que es donde el usuario ya está mirando.
- **R15 · Cuando todo está mal, el aviso se acorta.** Una alerta que crece con la cantidad de
  problemas tapa exactamente lo que hay que arreglar. Un problema y muchos ocupan lo mismo; lo
  que cambia es el texto, de un nombre propio a una causa compartida.
- **R16 · Lo inferido no usa la voz de lo calculado.** Magenta (`--ai`) y `✦` **sólo** para salida
  de modelo; ningún texto inferido va en `--danger`, `--warn` o `--accent` (el color de estado es
  de lo calculado, y un `why` del modelo va siempre en `--fg-mute`); y toda inferencia lleva la
  hora en que se pensó — un cálculo se recalcula al abrir, una inferencia puede estar hablando de
  una lista que ya cambió. Si a tres líneas de distancia las dos se pueden confundir, la que cede
  es la inferida.
- **R17 · Un resumen señala; no actúa.** Lo que se puede hacer se hace en la fila, en un solo
  lugar. Un resumen que también ejecuta obliga a mantener dos caminos para cada acción y le da al
  modelo un botón.

Las nueve siguientes salieron de leer los siete formularios de configuración contra `main` (turno
10). Su desarrollo está arriba, en «Anatomía de un formulario de configuración»; acá está la
forma corta con la que se revisa un PR.

- **R18 · Un kit de campo por app.** Label arriba (`.uc-label`), caja `.ff-field` de `--tap-h`, y
  debajo una sola línea: hint **o** error, nunca los dos. Un formulario nuevo no declara su propio
  `.input`; uno viejo se migra al tocarlo.
- **R19 · El orden de las franjas es fijo.** Qué es → qué hace → cuándo aplica → cómo corre →
  crudo. Una franja vacía no se dibuja, pero ninguna cambia de lugar entre dominios: es lo que
  hace que siete formularios se lean como el mismo.
- **R20 · Se pliega lo que se puede ignorar.** Tres campos o más, todos con default, y un resumen
  de una línea. Lo obligatorio nunca **arranca** detrás de un chevron: una franja con campos
  requeridos se dibuja abierta. Máximo cinco secciones, y ninguna dentro de otra.
- **R21 · Un texto de ayuda dice la consecuencia, no el nombre.** Si lo único que diría el hint es
  lo que ya dice el label, no hay hint. El default va en el placeholder; el mecanismo, en `ⓘ` — y
  nunca sólo ahí (R7).
- **R22 · Una sección cerrada muestra su valor, no su descripción.** El `summary` del encabezado
  existe para no tener que abrirla: `anthropic-api · opus`, no «configuración del provider». Y una
  descripción de sección (`.section-desc`) es de la pantalla de lista, no del formulario: una por
  pantalla.
- **R23 · Un dominio, un formulario, en todos sus ámbitos.** Global, de proyecto o por agente es
  el mismo componente; lo que cambia es el `fieldset disabled` y el pie. Un system prompt con tres
  anatomías según de dónde se abra es un dominio que el usuario tiene que aprender tres veces.
- **R24 · El ancho no reordena: revela.** Las mismas franjas, en el mismo orden, en los tres
  regímenes. Lo único que el ancho decide es si el índice está plegado en el flujo (bajo 1100px) o
  al costado (sobre 1100px). Ningún campo cambia de franja al cambiar de pantalla.
- **R25 · La columna de formulario tiene tope: `46rem`** (`.ff-col`). El ancho que sobra va al
  índice y al resumen, no a estirar campos. Un input de 1500px separa el label de su valor por
  media pantalla.
- **R26 · Desktop suma, no sustituye.** Pares en una fila, resumen visible, tooltips, atajos, drag
  con mouse. Nada existe *sólo* con ancho o con hover (R7), y sobre 768px la acción principal
  vuelve al pie del diálogo —que no scrollea— en vez de una barra fija.

## Checklist antes de tocar UI

- [ ] Leí `theme.css` y este archivo.
- [ ] Uso tokens, no hex ni tamaños sueltos (`grep -n '#[0-9a-fA-F]\{3,6\}' <file>` sale vacío).
- [ ] Reutilicé una primitiva (`.btn`, `.panel`, `.uc-label`, `.kbd`) en vez de reinventarla.
- [ ] Los botones usan `.btn` + variante; hay como mucho un `--primary` en la pantalla, y el destructivo va último y detrás de una confirmación.
- [ ] Radios por token; ningún `0` ni `6px` a mano.
- [ ] Las filas y chips miden `--row-h` o un múltiplo — y **todo lo que se toca** mide `--tap-h`
      (R1). Los inputs bajan a `--fs-input` bajo 768px.
- [ ] El CSS arranca en mobile y agrega con `min-width` (R8); no inventé un cuarto breakpoint.
- [ ] Sin scroll horizontal (R2) y sin hover como único camino (R7).
- [ ] Bajo 768px: la acción principal está en barra fija al pie (R3), hay **una** sola barra fija
      (R4), y los popovers son sheets (R6). Bajo 640px, `etiqueta · valor` se apila (R5).
- [ ] No repetí la identidad de la pantalla en un header propio (R9, R12): el chrome de una lista
      son dos filas de `--tap-h`.
- [ ] Un resumen nombra excepciones y no dibuja los ceros (R10).
- [ ] Una lista de más de 8 ítems arranca en lectura y el `+ <ítem>` es su última fila (R11).
- [ ] Si la lista se reordena, usa el handle `⠿` (arrastre + Alt+↑/↓) — no escribí `↑`/`↓` ni un `⠿` decorativo.
- [ ] Si me faltó un control, lo pedí (ver «Cuando falta un control») en vez de inventarlo en el
      componente, y degradé a una primitiva existente mientras tanto.
- [ ] No redeclaré `.settings-section` / `.section-header` / `.section-desc` en el componente.
- [ ] Los campos usan `ui/form-fields.css` y los labels son `.uc-label` — no declaré mi propio
      `.xx-lbl` ni mi propio `.xx-field` (R18).
- [ ] Las franjas van en orden y ninguna cambió de lugar respecto de los otros dominios (R19), y
      la columna del formulario es `.ff-col` (R25).
- [ ] Todo lo que plegué pasa el test de las tres condiciones, y su encabezado muestra el **valor**
      efectivo, no una descripción (R20, R22).
- [ ] Cada campo tiene una sola línea debajo —hint o error— y el default está en el placeholder,
      no en el hint (R21).
- [ ] El pie es `ui/FormFooter.vue`, no un `.save-button` propio ni un botón al final del
      documento.
- [ ] Si la pantalla se configura en dos ámbitos: lo propio y lo heredado están en dos `ScopeGroup`, lo heredado abre el mismo detalle, y ese detalle no ofrece guardar.
- [ ] Mono sólo en lo copiable; prosa en Sans.
- [ ] Si hay `<a>` que no es link de texto, su `:hover` redefine `background`.
- [ ] Contraste ≥ 4.5:1 en la paleta oscura.
- [ ] Los atajos de teclado están expuestos con `.kbd`.

Si estás por meter una excepción (un hex, un radio a mano, un azul), es señal de que el patrón que buscás ya existe con otro nombre. Volvé arriba.
