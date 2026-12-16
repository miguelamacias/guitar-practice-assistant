# Nota del ejercicio en el asistente — Documento de diseño

> **Estado: cerrado e integrado en `main` (v1.8.2, 2026-12-16).** La nota por
> ejercicio está en el asistente (caja de 3 líneas con editor en línea, botón de
> expandir, hover en el panel `.ex-tip` y estado vacío de solo icono) y en la
> ficha del Manager; el usuario ha revisado la UI en la app. Rama
> `feature/exercise-note`.
> **Fecha:** 2026-12-16. **Base:** `main` en `f9ddd9c` (v1.8.1).
> **Ámbito:** `db.py` (una columna), `server.py` (sin endpoints nuevos),
> `js/icons.js`, `js/practiceAssistant.js`, `index.html`, `css/styles.css`,
> `js/managerExercises.js`, `js/manager.js`. No toca el reproductor ni el
> Songbook.
> **Origen:** práctica del 2026-12-16: un ejercicio agrupa varias figuras de un
> libro y hay que apuntar bpm/sensaciones de cada una; hoy obliga a ir al widget
> de notas generales (un único texto global en settings) y perder el foco.
> Sale del §3 de `docs/pending-NEXT_IDEAS.md`.

Convención de idioma: UI, código y commits en inglés; este documento en español.

## 1. Decisiones

- **Dónde vive la nota**: columna nueva `catalog_exercises.note TEXT NOT NULL
  DEFAULT ''`, aditiva, por `_migrate`. Distinta de `description` (que explica
  el ejercicio); la nota dice «dónde estoy con él» y puede tener varias líneas
  (una por figura: «Fig. 1 — 72 bpm, cómodo · Fig. 2 — 60 bpm, se va el
  pulgar…»). Límite: 1 000 caracteres.
- **Dónde se escribe**: en el **asistente** (sin salir del ejercicio) y en el
  **Manager** (textarea en la ficha del ejercicio). Autosave con debounce
  (~600 ms) y guardado al cerrar, vía `PUT /api/catalog/<id>` con `{"note": …}`
  — `update_catalog_exercise` ya hace actualizaciones parciales (es el mismo
  endpoint que el asistente usa para guardar BPM y recursos), así que no hay
  endpoint nuevo.
- **Texto vivo**: no se snapshotea en `routine_session_items`; el historial ya
  guarda el nombre.
- **Solo ejercicios de catálogo**: la nota pertenece al ejercicio, no al slot;
  en free practice (sin catálogo) no hay nota ni icono.
- **Icono**: una **nota** (hoja con esquina doblada y dos líneas de texto), no un
  lápiz. Estilo de `js/icons.js`: viewBox 24, trazo 1.8, `round` caps/joins, sin
  relleno. En reposo va en `--muted`; con nota, en `--accent`.

## 2. Ajustes de espacio (parte central de la tarjeta)

La tarjeta es un marco de `min-height: 380px`. Dentro, `.exercise-content` es
columna con `gap: 18px` y **dos** `margin-top: auto` (`#exTimer` y
`.ex-controls`): el sobrante (~72 px) se reparte a partes iguales, y de ahí los
~54 px entre bloque de info y timer y los ~54 px entre la barra y los botones.
Esos huecos se recortan así:

1. `.ex-title { margin-top: 12px }` → **0**. El `gap: 12px` de `.exercise-main`
   sigue separando el título del toolbar. Gana 12 px.
2. `.ex-resource-tag { margin: 12px 0 0 }` → **`2px 0 0`**. El `gap: 4px` de
   `.ex-info` ya separa la línea de descripción del recurso. Se mantiene
   `min-height: 18px` (evita que la tarjeta salte al cambiar entre ejercicios
   con y sin recurso). Gana 10 px.
3. **Fuera `.ex-controls { margin-top: auto }`**: el sobrante se va entero
   arriba de `#exTimer` (que conserva su `margin-top: auto`), y el grupo
   timer + barra baja pegado a los botones, manteniendo sus 18 px entre ellos.
   Gana ~36 px de hueco central.

Resultado: el hueco entre `.ex-info` y el timer pasa de ~54 px a **~114 px**, y
el bloque info + timer + barra + botones queda más compacto. La vista de reposo
no cambia de tamaño de tarjeta.


## 3. Integración visual de la nota

- **Sin nota**: la tarjeta queda igual que hoy, salvo un icono diminuto de nota
  en la línea «área · ejercicio ▾» (junto al caret del selector), solo cuando
  el slot apunta a un ejercicio de catálogo.
- **Con nota**: dentro de `.ex-info` (aprovechando su `gap: 4px`, no un gap de
  18) aparece **una sola línea** en `--muted` con el texto y puntos suspensivos
  (`#exNotePreview`); clicable, `title` con el texto completo. Ocupa ~20 px, que
  caben en el hueco central sin mover el timer.
- **Editando**: al pulsar la vista previa o el icono, la vista previa se
  convierte en un `<textarea>` en ese mismo sitio (`#exNoteEdit`), que crece
  hasta ~120 px (~5–6 líneas) y luego hace scroll interno; `Esc` o `blur`
  guarda y colapsa. Con 4 líneas aún cabe sin mover el timer; con 5–6 el
  sobrante se agota y el timer baja lo justo (o la tarjeta crece, que es
  `min-height`) — solo mientras se edita.
- **Modo plegado** (`is-folded`): la nota no asoma en la tira de una línea.
- El textarea reutiliza el aire de `.free-note` (`#freeNoteWrap`) como
  referencia de estilo (fondo, borde, radio), pero vive en `.ex-info`.

### Icono `note` (propuesta para `js/icons.js`)

Hoja redondeada con la esquina inferior derecha doblada y dos líneas de texto
(la de arriba más larga), como una nota de papel:

```
note: '<path d="M6.4 4.6h11.3a1.8 1.8 0 0 1 1.8 1.8v7.4l-5.2 5.6H6.4a1.8 1.8 0 0 1-1.8-1.8V6.4a1.8 1.8 0 0 1 1.8-1.8z"/>' +
      '<path d="M19.5 13.8h-3.3a1.9 1.9 0 0 0-1.9 1.9v3.7"/>' +
      '<path d="M8.3 9.3h6.9"/><path d="M8.3 12.7h4.2"/>',
```

- Mismo `viewBox` y trazo (`1.8`, `round`) que el resto de `PATHS`; se pinta con
  `GPH.icons.get('note')` y hereda color/tamaño.
- No usar lápiz (ya existe `apCoverEdit`/`file` con otra semántica) ni
  `clipboard` (es «lista de tareas»). La nota es hoja con pliegue y líneas.

## 4. Datos y API

- `db.py`:
  - `SCHEMA`: `catalog_exercises` gana `note TEXT NOT NULL DEFAULT ''`.
  - `_migrate`: `add_cols('catalog_exercises', [('note', "TEXT NOT NULL DEFAULT ''")])`.
  - `_catalog_fields`: normalizar `note` (string, `strip()`, máx. 1 000;
    `invalid_note` si se pasa).
  - `create_catalog_exercise`, `get_catalog_exercise`, listado del catálogo
    (`/api/catalog`) y `update_catalog_exercise`: incluir `note`; en el
    update parcial, añadir `'note'` a las claves que se mergean (mandar solo
    `note` no toca nombre, descripción ni recursos).
- `server.py`: sin cambios (`PUT /api/catalog/<id>` ya existe y se usa desde el
  asistente y el Manager).
- **Antes de migrar**: permiso + backup verificado con el workflow
  `db-migrate`: `python scripts/db_migrate.py backup exercise-note`, probar en
  copia temporal, `python scripts/db_migrate.py migrate exercise-note`.

## 5. Asistente (`js/practiceAssistant.js`)

- `renderSlotHeader`: mostrar/ocultar `#exNoteBtn` según `slotExercise(ex)`;
  pintar `#exNotePreview` con la nota del ejercicio (helper gemelo de
  `slotDescText(ex)` que lea `note` del catálogo vivo), o ocultar vista previa
  y editor si no hay nota.
- Al cambiar de ejercicio: volcar/cerrar el editor y repintar con la nota del
  nuevo ejercicio.
- El asistente ya tiene el patrón de guardar en el catálogo (`PUT
  /api/catalog/<id>` con recursos/BPM): reutilizarlo con `{note: …}`, debounce
  y guardado en `blur`/`Esc`.

## 6. Manager (`js/managerExercises.js`)

- Textarea `#catNote` en la ficha del ejercicio (junto a `#catDesc`), con
  autosave en `change` → `saveCatalog({ note: … })` (el patch ya viaja solo).
- `saveCatalog` y la precarga de la ficha incluyen `note` (y no la pisan al
  guardar otros campos).

## 7. Verificación

- Copia temporal de la BD (`GPH_DB` / `db.set_db_path`): migración idempotente,
  `integrity_check`, filas 1:1, columna presente; `update_catalog_exercise` con
  `note` parcial no cambia nombre/descripción/recursos; ida y vuelta por
  `PUT /api/catalog/<id>`.
- `node --check` / `python -m py_compile`.
- Lo visual (los tres ajustes de espacio + la vista previa + el editor) lo
  revisa el usuario en la app; si se quiere medir, `scripts/ui_probe.mjs`
  (workflow `verify-ui.md`) da las posiciones antes/después.

## 8. Fuera de alcance

- Varias notas por figura (lista estructurada): el texto multilínea cubre «una
  línea por figura».
- Nota por paso de path (`catalog_path_steps.note`, sigue en
  `pending-NEXT_IDEAS.md` §3 como idea aparte).
- Historial/fechas de notas, notas por sesión, nota en estadísticas/historial.

## 9. Cómo quedó (2026-12-16)

- `db.py`: columna `note` en `SCHEMA` y en `add_cols` de `_migrate`; `note` en
  `_catalog_fields` (máx. 1 000, `invalid_note`), `_catalog_dict`, `_catalog_map`,
  `get_catalog_exercise`, `list_catalog`, `create_catalog_exercise` y
  `update_catalog_exercise` (parcial: `note` entre las claves que se mergean;
  `sets`/`args` pasan a `append` para no desalinearse).
- Asistente: `icons.js` gana `note` (hoja con esquina doblada y dos líneas) y
  `expand` (dos flechas diagonales). La nota es un **callout** propio
  (`#exNotePreview`, solo con ejercicio de catálogo y fuera de free practice)
  dentro de `.ex-info`: caja con `background: var(--surface)`, hairline
  `--line-soft` y radio `--r-row`, alineada a la izquierda, ancho
  `min(640px, 100%)` (el mismo del editor), icono `note` + texto con
  **máximo 3 líneas** (`-webkit-line-clamp: 3`, `overflow-wrap: anywhere`,
  `white-space: pre-wrap`) y elipsis; `pre-wrap` **respeta los saltos de
  línea y las tiradas de espacios** de la nota (una línea por figura y
  columnas alineadas con espacios; las líneas largas siguen partiendo), y
  `renderNote` ya no hace `replace(/\s+/g, ' ')` (antes eso pegaba todas las
  líneas en una sola). Así no se confunde con la línea de
  recursos (texto plano centrado
  arriba). El icono va siempre en `--muted` (sin naranja ni `has-note`); **sin
  nota solo queda el icono de 18 px en `--muted-dim` centrado** (clase
  `is-empty`, sin texto; `aria-label` = `Add note`, sin `title`). **Hover**: la
  nota completa sale en el mismo panel oscuro que la descripción de `#exMain`
  (`wireTip(notePrev, currentNoteTip, { focusable: false, focus: false })`,
  `buildDescTip` + clase `ex-tip--note` con `white-space: pre-wrap` para que
  las columnas de espacios se mantengan); `renderNote` ya no pone `title`,
  `openNoteEditor` llama a `hideTip()` y sin nota no hay panel. El editor
  (`#exNoteWrap` con `#exNoteEdit` y el botón
  `#exNoteExpand` en la esquina superior derecha) ocupa el sitio y la huella de
  la caja mientras se escribe; guardado con debounce 600 ms +
  `blur`/`Esc`/`Ctrl+Enter` vía `PUT /api/catalog/<id>` con `{note}`;
  `applyNoteToSlots` actualiza todos los slots que apuntan a ese ejercicio. En
  modo plegado se ocultan la caja y el editor. El antiguo `#exNoteBtn` de la
  línea «área · ejercicio» se eliminó (HTML, CSS y JS) al integrarlo en la nota.
- **Fuente monoespaciada**: la nota se escribe en columnas con espacios, y solo
  una fuente de ancho fijo las mantiene alineadas. `--font-mono` en
  `css/tokens.css` (`"Cascadia Mono", "Fira Mono", Consolas, "Courier New",
  monospace`; `tokens.css?v=3`) se aplica a `.ex-note-preview`, `.ex-note-edit`,
  `.ex-tip--note .ex-tip-text` y al `#catNote` del Manager (`css/manager.css`).
  Medido: avance de 8,0 px/carácter; con mono las dos notas reales (2 líneas en
  columnas) mostraban 1 y 3 espacios de diferencia entre columnas —en Segoe UI
  coincidían por compensación de anchos—, y desde el editor mono se igualan
  exactamente.
- Posición y huella: la nota vive en `.ex-info`, a 4 px de la línea de recurso;
  el espacio libre queda entre la nota y el timer (`#exTimer { margin-top:
  auto }`). **Con nota** (o editando) es una caja de **66 px** (`padding: 3px
  10px`, las 3 líneas de 57,12 px caben en los 58 px de contenido; el editor
  usa el mismo padding y `min-height: 66px` → focus, tecleo y blur no cambian
  nada). **Sin nota** se queda en **solo el icono**, a 18 px (algo más grande
  que los 14 px de la caja), **centrado** como el título/descripción/recurso de
  arriba, sin texto, sin borde y sin fondo en hover (solo se aclara el color);
  la fila mide 26 px (`is-empty`: `height: auto`, padding `3px 0`,
  `justify-content: center`, `align-items: center`; `renderNote` deja el span
  del texto vacío y CSS lo oculta), porque la mayoría de ejercicios no tienen
  nota y una caja vacía de 66 px resultaba intrusiva. El icono de la caja lleva
  `margin-top: 3.7px` para que su **tinta** caiga en la misma línea de tapa que
  el texto (el dibujo del icono, viewBox 24 con trazo 1,8, empieza a 2,16 px
  dentro de sus 14 px; con la fuente monoespaciada la línea base sube 1 px en
  la caja de 19,04 px frente a Segoe UI, donde valía 4,7).
  Medido con `ui_probe.mjs` (1400×900, copia temporal):
  con nota: 66 en reposo, editor abierto, tecleando y al desenfocar (`.ex-info`
  155,34, timer 329, tarjeta 380, sección 423, 33,66 px hasta el timer);
  sin nota: fila de solo icono 640×26 (fondo y borde `rgba(0,0,0,0)`, color
  `rgb(111,111,111)`, icono 18×18 en 866–884 → centro 875 = centro de
  `.exercise-main`; texto con `display: none`), `.ex-info` 115,3, 73 px hasta
  el timer, mismo 329/380/423; abrir el editor
  desde el icono (66) y cerrar sin texto (vuelve a 26) tampoco mueve nada;
  documento 1390/1400; nota de 642 caracteres → `scrollHeight` 133 vs 57
  (3 líneas con elipsis) dentro de la misma caja. Antes la caja de 3 líneas
  medía 71,09 y al perder el foco el hueco crecía 5,09 px (en pantallas con
  menos holgura subía la tarjeta unos píxeles).
- **Saltos de línea en la preview**: medido con `ui_probe.mjs`: con
  `white-space: pre-wrap` la nota de 4 líneas lógicas (`a` + 20 espacios + `b`,
  `fig 2` + 12 espacios + `60 bpm`, `third`, `fourth`) pinta la 1.ª línea a
  **89,4 px** (el ancho de `a`+20 espacios+`b`; colapsada serían 18,6) y la
  2.ª a 117,4 px; las 3 primeras líneas visibles (`clientHeight` 57 vs
  `scrollHeight` 76, recorte a 3 con elipsis); 1 línea → 19 px dentro de la
  caja de 66; en todos los casos timer 329, tarjeta 380, sección 423.
- **Panel de hover de la nota**: medido con `ui_probe.mjs`: el botón no tiene
  `title` y su `aria-label` es `Edit note`; tras `mouseenter` + 950 ms aparece
  `.ex-tip.ex-tip--desc.ex-tip--note` con el texto completo (saltos y 20
  espacios conservados), `white-space: pre-wrap`, `max-width: 380px`, 174×91
  en 555 / 303; `mouseleave` lo quita; `mouseenter` y clic abre el editor y el
  panel desaparece; sin nota (`is-empty`) no hay panel.
- **Fallo corregido (3.ª línea cortada)**: con líneas cortas, el `span` del
  texto (ítem flex sin `flex-grow`) se encogía al ancho de la línea más larga
  (medido: **29 px** en vez de 598) y Chromium colocaba el «…» dentro de esos
  29 px: la 3.ª línea salía como `lin…` (el rango del texto daba dos rects,
  28,7 y 14,3) en lugar de `line3…`. Arreglo:
  `.ex-note-preview-text { flex: 1 1 auto }` → el span ocupa los 598 px, la 3.ª
  línea queda entera (un solo rect de 28,7) y el «…» va detrás; sigue
  recortada a 3 líneas (`clientHeight` 57 vs `scrollHeight` 95).
- Editor en dos estados: **compacto** (altura fija `min-height: 66px`, 3
  líneas, y el resto hace scroll dentro; `autoGrowNote` limpia la altura
  inline, así que **teclear no cambia nada**) y **expandido** (`.is-expanded`,
  `min-height: 200px`, auto-grow hasta 320 px). `#exNoteExpand` (icono
  `expand`, `aria-pressed`, `title` Expand/Collapse) alterna el estado y
  devuelve el foco al textarea; el blur ignora el botón para no cerrar el
  editor, y el estado vuelve a compacto en cada apertura y al cerrar. Medido:
  tecleando de 1 a 12 líneas la caja se queda en 66 px, el timer en 329, la
  tarjeta en 380 y la sección en 423 (cero movimiento; antes el compacto
  crecía de 66 a 72 al teclear); expandido con 12 líneas va a 240 px (timer
  487, tarjeta 538) y al plegar vuelve a 66/329/380.
- CSS: `.ex-title` sin `margin-top`; `.ex-resource-tag` `margin: 2px 0 0`;
  fuera `.ex-controls { margin-top: auto }` y `#exTimer { margin-top: auto }`
  sigue como red de seguridad cuando no hay nota. **`.ex-resource-tag:empty {
  display: none }`**: en ejercicios sin recurso la línea vacía ocupaba 18 px y
  la nota (ya solo icono) quedaba 22 px por debajo de la descripción, un icono
  suelto en mitad del hueco; sin ese espacio la nota empieza a 4 px de la
  descripción. Medido: slot con recurso → recurso 207–225, nota 229–255,
  `.ex-info` 115; slot sin recurso (Arpeggios) → recurso 0, nota 205–231,
  `.ex-info` 91; con nota en el slot sin recurso → caja 66 en 205–271,
  `.ex-info` 131; timer 329 y tarjeta 380 en todos.
- **Fallo corregido (nota larga)**: la pista `1fr` de `.exercise-body` toma su
  mínimo automático del `min-content` de `.exercise-main`; con la línea de nota
  en `nowrap` y sin `min-width: 0`, una nota de 642 caracteres ensanchaba la
  columna de **788 a 3945 px** (tarjeta 1170, scroll del documento 4426) y
  descolocaba toda la vista. Arreglo: `.exercise-main { min-width: 0 }`; la
  caja actual además envuelve en 3 líneas (`overflow-wrap: anywhere`), así que
  su `min-content` es mínimo. Medido después: con 642 caracteres y con un token
  de 400, la columna sigue en 788, la tarjeta en 1170 (sin scroll interno) y
  el documento sin scroll horizontal (1390/1400).
- Manager: `#catNote` en la ficha (bajo Description, `rows="3"`,
  `maxlength="1000"`), autosave en `change` → `saveCatalog({note})`; `icons.js`
  a `?v=16` y `managerExercises.js` a `?v=17` en `manager.html`.
- Verificación: copia temporal (columna, idempotencia, `note` parcial conserva
  nombre/descripción y al revés, texto > 1 000 rechazado, mapa y lista lo
  llevan); backup `backups/practice.db.pre-exercise-note-20261216-215258.bak`
  (905 216 bytes, sha `58d2a7d0…`, integrity ok) y `MIGRATE_OK` en la real
  (contadores intactos, integrity ok); servidor reiniciado y `/api/catalog`
  devuelve `note`; probe CDP sin errores de página, icono inyectado y elementos
  ocultos en reposo.
- **Revisión del usuario:** aprobada en la app (ajustes de espacio, caja, editor
  y botón de expandir, icono, panel de hover y el caso sin recurso); integrado
  en `main` con la versión v1.8.2.

