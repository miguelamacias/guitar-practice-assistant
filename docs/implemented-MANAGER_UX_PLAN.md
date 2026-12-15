# Manager: usabilidad y rediseño — Documento de diseño

> **Estado: cerrado e integrado en `main` (v1.8.0, 2026-12-15).** F0–F5 están
> aplicados, el usuario ha revisado la UI en la app y la ronda de remates posterior
> (buscadores en su lista, alta fijada arriba, árbol de secciones más limpio y
> selección con el color de cada fila) entró en el mismo merge.
> **Fecha:** 2026-12-15. **Versión de partida:** 1.7.8 (`main` en `880f1f3`).
> **Rama:** `feature/manager-ux`, creada desde `main`. No se trabaja en `main`.
> **Ámbito:** `manager.html`, `css/manager.css`, `js/manager*.js`, y lo mínimo de
> `js/main.js` para el cierre del overlay. **No** toca la app (`index.html`,
> `js/practiceAssistant.js`, `js/boards.js`, `js/sections.js`) ni el asistente.
> **Origen:** conversación de usabilidad del Manager (2026-12-15): secciones y
> grupos sin relación visible, paneles fijos mezclados, tener que pulsar botones
> para que las cosas se añadan, paths que no se pueden guardar vacíos y una estética
> de formulario que no acompaña a la app.

Convención de idioma: UI, código, comentarios, mensajes de API y commits en inglés.
Este documento en español. Los datos del usuario (nombres de secciones, ejercicios,
rutinas) se guardan tal cual.

---

## 0. Objetivo

Que el Manager deje de parecer «el formulario de la app» y se comporte como la app:

1. **Entrar, cambiar una cosa, salir con la seguridad de que quedó guardada.**
2. Que la estructura que se edita **se vea** igual que la que enseña la app
   (grupo → subsecciones; paneles fijos aparte).
3. Que **crear y añadir** no necesite adivinar qué botón envía qué.
4. Que **los paths se puedan crear vacíos** y completar después.
5. Que **se vea como la app**: un marco por bloque, filas planas, hairlines, la
   misma escala tipográfica y de espaciado (`css/tokens.css`,
   `docs/implemented-BOARDS_PLAN.md` §7).

Lo que **no** es objetivo: añadir funciones nuevas al Manager, cambiar el modelo de
datos ni la experiencia de uso diaria del asistente.

---

## 1. Diagnóstico

### 1.1 Tres modelos de guardado a la vez (causa raíz)

| Modelo | Dónde se usa hoy |
|---|---|
| **A. Guardado explícito con «dirty»** (el botón se ilumina; hay que pulsar Save) | rutina, ejercicio, sección (cabecera + filas), canción, path, guitarra, recordatorio → **7 botones «Save…»** y 68 usos de `setDirty` |
| **B. Autoguardado inmediato** | crear grupo/sección/rutina/ejercicio/path/canción, renombrar/colorear/reordenar/borrar grupos, ocultar/mostrar, borrar/mover/reordenar/refrescar items, **añadir item** |
| **C. Guardado silencioso antes de acciones estructurales** | `savePendingQuiet()` (`managerSections.js:423`) y equivalentes en rutinas |

Consecuencias observadas en el código:

- En la misma pantalla de secciones, ocultar un item es instantáneo y editar su
  etiqueta no. El único indicador de «sin guardar» es un cambio sutil de color del
  botón.
- Los alcances se solapan (`Save the section and all item changes` vs
  `Save routine and all exercise changes`): dos niveles de guardado que se pisan.
- **Agujeros reales**: `showView()` → `GPH.exercises.show()` → `load()` →
  `select()` sobrescribe los campos sin mirar `catalogDirty()`: cambiar a la
  pestaña Exercises **descarta sin aviso** lo que estuvieras editando (igual en
  Paths). Cerrar el overlay y reabrirlo recarga el iframe
  (`manager.html?t=<timestamp>`) y pierde todo lo pendiente: **solo Songbook
  registra `beforeunload`**. Sections en cambio conserva el DOM entre pestañas.
  Tres comportamientos distintos.

### 1.2 «Añadir» necesita un botón que no parece de lo que estás rellenando

`manager.html:191-214` (`.add-item`): fila 1 = `tipo · tag · label · [+ Add item]`;
fila 2 (debajo) = el control principal (URL / Select file / picker). El botón queda
en la primera fila, **antes** del campo que casi siempre falta; no hay Enter para
enviar; y al añadir se guarda al instante (modelo B) mientras editar filas exige
Save (modelo A). Resultado natural: rellenas, miras la lista, no aparece.

En Routines el patrón es otro (campos + `+ Add` en una línea, POST inmediato); en
Guitars **no hay botón**: formulario en blanco + Save. Cuatro formas de crear algo.

Resto visible en Routines: el campo `Description (used when no exercise is set)`
es un **fantasma** — `description` se eliminó de la tabla en 1.4.1,
`manager.js:1508` lo sigue enviando y el servidor lo ignora. Y quedan textos viejos
(«Exercise added» para lo que la UI llama Slot).

### 1.3 Secciones y grupos: dos listas, ninguna relación visible

- Panel izquierdo (`manager.html:126-134`): **Groups** (color · nombre · ↑↓ · ✕) +
  separador + **Sections** (lista plana: punto, nombre, ↑↓, ojo). La pertenencia a
  un grupo solo se ve al abrir cada sección (select «Group» de la cabecera), y para
  los paneles fijos ese campo se oculta.
- Reordenar secciones es una lista plana: no se ve dónde empieza un grupo ni qué
  orden tendrá dentro de él. Las flechas se deshabilitan por lógica de `key` +
  vecino (el primer elemento de cada tramo «no se puede subir» sin explicar por
  qué).
- En la app (`js/boards.js`) la estructura sí es jerárquica: grupo → subsecciones
  (cabecera de pestañas) con el cuerpo de la abierta; sección sin grupo → icono
  propio; paneles fijos → markup propio. El Manager no la refleja en ningún sitio.
- Los **paneles fijos** (`key`: Theory, Tools, Stats, Songbook) viven mezclados en
  la lista con un tag diminuto `panel` y campos que aparecen o desaparecen según el
  tipo (select de color vs input color; «Tools shown in the panel» solo en Theory).
- Terminología: `Section` en el Manager ↔ `panel`/`board`/`strip` en la app.

### 1.4 Learning paths: no se pueden nombrar en vacío

- `newPath()` hace POST `{name:'New path'}` (el path ya existe en BD), pero `save()`
  rechaza guardar si `steps.length === 0` («Add at least one step before saving»):
  puedes crear el path pero **no renombrarlo ni describirlo** hasta meter un
  ejercicio. No hay razón técnica: el servidor admite `steps: []`
  (`db.set_path_steps`), y el asistente ya cae al catálogo completo cuando el path
  no tiene pasos. Es **solo una guarda en el cliente**.
- El editor de paths vive en el segmento `Catalog | Paths` de la pestaña *Exercise
  Catalog*; la lista no marca nada más allá de `N steps · in M slots`.

### 1.5 Otros roces inventariados

| Tema | Hoy | Chirría porque |
|---|---|---|
| Nombre al crear | Grupo/Sección/Rutina/Ejercicio/Path/Canción: POST con nombre genérico (`New section`, `New path`, `New song`…) y renombras después | La lista se llena de «New …»; en Paths ni se puede guardar |
| Labels | Varios campos solo con `placeholder` (tag/label de items, nombre/desc/min de slot, nombre de grupo) | Al escribir desaparece la etiqueta; peor accesibilidad |
| Ocultar | Ojo por sección y por item; los ocultos quedan en su sitio atenuados | Sin filtro ni agrupación; en la lista parecen activos |
| Borrar | `confirm()` del navegador; sin deshacer | Consistente pero te saca del flujo |
| Feedback | Toasts cortos con textos viejos («Exercise added», «Exercise deleted») | El estado no queda visible |
| Navegación | Pestañas sin marca de cambios; cerrar overlay no avisa; reabrir recarga el iframe | Se pierde contexto y trabajo sin querer |

### 1.6 Diseño: el Manager no termina de ser la app

El Manager ya comparte `css/tokens.css` (BOARDS §7, B0), pero conserva una
«estética de formulario»:

- **Marcos anidados**: `.panel` es una tarjeta (`--surface`, radio de tarjeta) y
  dentro hay filas que son otra tarjeta (`.item-row` con `--surface-sunk` y borde),
  dentro de un overlay que ya es un marco. La regla de la app es *un marco por
  bloque; dentro, aire y hairlines*.
- **Cabecera repetida**: cada vista pinta un `h1` (icono + título) encima de la
  pestaña que ya nombra la vista; y los `h2` de los paneles usan **el mismo tamaño**
  (`--fs-title`) que ese `h1` → jerarquía plana, dos «títulos» compitiendo.
- **Retícula fuera de escala**: `gap` 14, `padding` 14, márgenes 10/12/14/15 en vez
  de los pasos 4/8/12/16/24 del contrato.
- **Acciones**: botones primarios repartidos por la pantalla (Save en la cabecera,
  `+ New` arriba de la lista, `+ Add` en medio del formulario, ✕ de borrar en cada
  fila), en lugar de **una primaria por vista** y secundarias calladas.
- **Filas ruidosas**: flechas, ojo, ✕ y desplegable «Move to…» siempre visibles en
  cada fila; la app solo enciende la superficie al pasar por encima.

---

## 2. Principios de la solución

1. **Un solo modelo de guardado: autoguardado al cambiar.** Desaparece el «dirty» y
   los botones Save. Un indicador discreto confirma («Saved») y un toast de error si
   falla. Las acciones estructurales siguen siendo inmediatas (ya lo son).
2. **La estructura visible = la de la app**: grupo con sus secciones dentro; paneles
   fijos en un bloque aparte; el orden de la lista es el del tablero.
3. **Crear y añadir en un solo gesto**: foco en el nombre, Enter añade, el elemento
   nuevo aparece ya en su sitio y resaltado un instante.
4. **Pocas acciones primarias y predecibles**: una primaria por vista; destructivas
   en el pie con tono de peligro; acciones de fila solo al pasar el ratón/foco.
5. **Estética app** (BOARDS §7): un marco por bloque, filas planas sin
   `translateX`, versalitas mudas para etiquetas, escala tipográfica de 9 pasos,
   espaciado 4/8/12/16/24, acento solo en acción primaria y estado activo.
6. **La app no se toca.** Este trabajo vive en el Manager.

---

## 3. Decisiones propuestas (confirmar antes de F1–F4)

| # | Tema | Decisión propuesta |
|---|---|---|
| D1 | Modelo de guardado | **Autoguardado por campo** en `change`/`blur` (selects en `change`), con debounce corto (~300 ms) y sin botones Save. Indicador discreto por vista: `Saved` al día / `Saving…`. |
| D2 | Crear | Se mantiene la creación inmediata (POST) **con foco y texto seleccionado en el nombre**; en la lista se ve `Untitled <tipo>` en gris hasta que tenga nombre (no se guarda nombre vacío). |
| D3 | Paths vacíos | Guardables. Aviso ámbar `Empty path — it cannot be assigned to a slot yet` **sin bloquear**; la lista marca `(empty)`; el picker de path del slot lo sigue ofreciendo, con el aviso. |
| D4 | Árbol de secciones | Una sola lista-árbol: cabeceras de grupo plegables con sus secciones dentro; al final «No group»; bloque **Panels** arriba, sin drag ni flechas. Drag dentro de un grupo y entre grupos (cambia `group_id`), recolocando con el mismo `POST /api/sections/reorder`. |
| D5 | Patrón «añadir» | Un solo formulario de alta por lista, con su botón al final del formulario, **Enter para añadir**, y la fila nueva resaltada ~1 s. |
| D6 | Diseño | Aplicar BOARDS §7: una barra superior única con la tira de pestañas (fuera los `h1` por vista); un marco por bloque; filas planas con acento a la izquierda en la seleccionada; espaciado en la escala; una primaria por vista; acciones de fila al hover/focus. |
| D7 | Datos y API | **Sin cambios de esquema ni de endpoints.** Todo se hace con lo que existe. |

---

## 4. Fases

El orden es deliberado: F0 se puede entregar sola y ya alivia lo que más duele;
cada fase deja `main` usable si hay que fusionar por partes.

### F0 — Quick wins (un parche) · ✅ hecho 2026-12-15

| Cambio | Ficheros |
|---|---|
| Paths: guardar sin pasos, `(empty)` en la lista, aviso sin bloquear | `js/managerPaths.js` |
| Sections: `+ Add` al final del formulario, Enter añade, fila nueva resaltada | `manager.html`, `js/managerSections.js`, `css/manager.css` |
| Routines: fuera `newExDesc` (campo muerto) y textos «Exercise added/deleted» | `manager.html`, `js/manager.js` |
| Guardia de cambios sin guardar al cambiar de pestaña y al cerrar el overlay (`GPH.mgr.isDirty()` + confirmación en `showView` y en `closeManager`) | `js/managerCommon.js`, `js/managerSections.js`, `js/main.js` |
| Lista de secciones agrupada: cabecera por grupo con sus secciones sangradas, «No group» al final, bloque **Panels** separado (solo render; el orden sigue siendo `sections.position`) | `js/managerSections.js`, `css/manager.css` |

**Terminada cuando:** un path vacío se renombra y se guarda; añadir un item se hace
sin dudar (Enter o botón al final) y la fila nueva se ve; no aparecen «New …»
cuando el objeto no tiene nombre; cambiar de pestaña o cerrar con cambios pide
confirmación; las secciones se leen bajo su grupo y los paneles fijos aparte.

### F1 — Un solo modelo de guardado (autoguardado) · ✅ hecho 2026-12-15

- Cada campo editable guarda al `change` (blur/Enter) con debounce; selects al
  `change`. Se retiran los 7 botones Save y el `setDirty` asociado; queda un
  indicador discreto `Saved` / `Saving…` en la cabecera de la vista.
- Rutinas (cabecera + slots), catálogo (nombre, descripción, área, recursos),
  paths, secciones (cabecera + filas, colores y meta), guitarras, recordatorios.
  El Songbook puede ir en un commit aparte si abulta: tiene bloqueo de salida y más
  estado propio.
- Acciones estructurales (crear, borrar, ocultar, reordenar, mover) siguen
  inmediatas; `savePendingQuiet()` desaparece (ya no hay pendiente que salvar).
- Errores: si un PUT falla, toast con el motivo y el campo conserva lo escrito
  (reintenta al siguiente `change`).
- La guardia de F0.4 se retira en esta fase: con autoguardado no hay pendientes.
- **Backend:** se reutilizan los PUT existentes; no se añade ninguno
  (`PUT /api/routines/:id`, `PUT /api/exercises/:id`, `PUT /api/catalog/:id`,
  `PUT /api/paths/:id`, `PUT /api/sections/:id`, `PUT /api/items/:id`, etc.).

**Terminada cuando:** editar cualquier campo y recargar el Manager conserva el
cambio; no hay ningún botón «Save» en el Manager; ninguna pantalla muestra
`is-dirty`; fallar a propósito un PUT (servidor parado) deja toast y no rompe la UI.

**Cómo quedó (2026-12-15):**

- `GPH.mgr.autosave(work)` encola el PUT tras las escrituras en curso y pinta
  `Saving…` / `Saved` en `#mgrSaved` (barra superior); `GPH.mgr.saved()` es la
  promesa que esperan las acciones que releen del servidor (`loadSections`,
  `selectRoutine`, `applyExerciseOrder`…), así un `blur` seguido de clic no pisa
  lo escrito. `GPH.mgr.debounce` agrupa ráfagas (editor de recursos).
- Guardan solos: rutinas (cabecera, `finish_*`, slots), catálogo (nombre,
  descripción, área, recursos), paths (nombre+descripción y pasos), secciones
  (cabecera, color, grupo, y cada fila de item: tag, label, url, meta), guitarras
  (formulario completo; una guitarra nueva se crea al tener nombre).
- **Dos excepciones deliberadas**, que conservan su Save explícito porque son
  diálogo, no edición en línea: el formulario de recordatorios (Cancelar debe
  descartar) y el **Songbook** (bloqueo de salida y mucho estado propio; irá en su
  propio cambio). Por eso `setDirty`/`isDirty` siguen vivos solo para el Songbook,
  y la guardia de F0.4 queda acotada a salir de la pestaña Songbook.
- Medido con CDP contra copia temporal (`GPH_DB`, puerto 8031): un `change` → un
  PUT (rutinas, slots, secciones, items, catálogo, paths, guitarras); el valor
  sobrevive a recargar; un PUT forzado a 500 deja toast `Error saving: …` y el
  campo mantiene lo escrito; sin errores de página.

### F2 — Secciones y grupos como árbol · ✅ hecho 2026-12-15

- `Groups` deja de ser una lista aparte: la cabecera de cada grupo vive en la
  lista-árbol (color, nombre editable en línea, `+ Section` que crea dentro del
  grupo, ↑↓ de orden del grupo, ✕ borrar grupo — sus secciones quedan en «No
  group»). `+ New group` al pie de la lista.
- Secciones anidadas con drag: dentro de su grupo y soltándolas sobre la cabecera
  de otro grupo (PUT `group_id` + `POST /api/sections/reorder`). Las flechas ↑↓ se
  mantienen dentro del grupo (accesibilidad), deshabilitadas en los extremos.
- Grupos plegables, estado recordado (`localStorage`, clave propia
  `gphSectionsCollapsed`, con el mismo patrón que el colapso del catálogo).
- Bloque **Panels** (fijos): fila simple con punto de color, nombre, ojo y tag
  `fixed`; sin drag ni flechas; al pulsar abre su editor como hoy (Theory con sus
  herramientas, el resto con su panel de items).
- El editor no cambia de campos: Title, Color, Group, items (la pertenencia a
  grupo sigue también en el select para teclado).

**Terminada cuando:** en la lista se ve qué secciones hay en cada grupo; reordenar
y mover entre grupos persiste tras recargar; un grupo vacío se puede crear y
borrar; los paneles fijos no se mezclan con las secciones.

**Cómo quedó (2026-12-15):**

- Una sola lista (`#sectionList`): bloque **Panels** (sin drag, sin flechas, tag
  `fixed`), un bloque por grupo (en orden de `groups`) y **No group** al final.
  Desaparecen `#groupList`, `renderGroupList()` y el CSS `.group-list/.group-row`.
- Cabecera de grupo en la propia lista: caret para plegar, color, nombre editable
  (`PUT /api/section-groups/:id`), contador, `+` para crear sección dentro de ese
  grupo (`POST /api/sections` con `group_id`), ↑↓ de orden del grupo y ✕ borrar.
  `+ New group` queda al pie de la lista.
- Plegado recordado en `localStorage['gphSectionsCollapsed']` (claves `g:<id>` y
  `none`), mismo patrón que `gphCatalogCollapsed`.
- Drag entre grupos: soltar una sección sobre otro bloque hace `PUT /api/sections/:id`
  (`group_id`) + `POST /api/sections/reorder` con el orden plano recolocado justo
  después de sus nuevos hermanos (`flatAfterMove`); feedback `outline` en el bloque
  destino. Dentro del mismo bloque manda `makeSortable` como antes.
- Las flechas ↑↓ siguen moviendo dentro del grupo (deshabilitadas en los extremos);
  los paneles fijos no las tienen.
- `pickTarget` abre en una sección normal (no en un panel) si no hay selección previa.
- Medido con CDP en copia temporal: forma del árbol, plegado que sobrevive a
  recargar, grupo nuevo renombrado, `+ Section` con foco en Title y dentro de su
  grupo, drag ida a «No group» y vuelta a un grupo (verificado por API), y borrado
  de grupo; sin errores de página.

### F3 — Patrón de creación y de alta, uniforme · ✅ hecho 2026-12-15

- D2 aplicado en todas las vistas: al crear, el nombre queda enfocado y
  seleccionado; si se deja vacío la lista muestra `Untitled <tipo>` en gris (el
  autoguardado omite el PUT si el nombre está vacío y lo indica).
- Un único alta de items (la de F0.2) con labels reales (`Tag`, `Label`, `URL` /
  selector) además del placeholder.
- Routines: alta de slot con labels (`Name`, `Minutes`) y Enter; tras añadir, foco
  en la fila nueva.
- Fuera los textos genéricos «New …» que se vean en listas.

**Terminada cuando:** crear sección, grupo, rutina, slot, ejercicio, path o canción
pide el nombre en el mismo gesto y no deja «New …» en la lista.

**Cómo quedó (2026-12-15):**

- `GPH.mgr.isUntitled(name)`: nombres placeholder del servidor (`New Section`,
  `New Routine`, `New group`, `New path`, `New exercise`, `New exercise 2`,
  `New song`…). Las listas los pintan como `Untitled <tipo>` en gris (`.is-untitled`)
  y los editores muestran el campo vacío con placeholder `Untitled <tipo>`.
- Al crear, foco y texto seleccionado en el nombre en todas las vistas: rutina
  (`#rName`, nuevo), sección (`sTitle`), grupo (`.group-name`), ejercicio
  (`catName`), path (`pathName`), canción (`sbTitle`). Slot nuevo: el foco cae en
  su nombre (`ex-name`) y la fila se asoma con `scrollIntoView`.
- Nombre vacío = no se guarda: si el objeto aún está sin nombre no sale ningún PUT
  (se queda «Untitled …»); si tenía nombre real, el campo se restaura con toast
  `The name cannot be empty` (rutinas, secciones, grupos, catálogo; en paths el
  PUT necesita nombre, así que vacío = se envía el placeholder y solo viaja la
  descripción).
- Alta de items con labels reales (`Tag`, `Label`, `URL` / `Widget` / `Path` /
  `Text`); alta de slots con `Name` y `Minutes` y Enter en cualquiera de los dos.
- Medido con CDP en copia temporal: foco al crear, campo vacío + placeholder,
  lista en gris, blur vacío sin PUT, Enter en el alta de slot (+1 POST y foco en
  la fila nueva), labels de ambos formularios y ninguna lista con `New …`.

### F4 — Diseño: la estética de la app · ✅ hecho 2026-12-15 (lo visual lo revisa el usuario)

Aplicar D6 con el contrato de BOARDS §7:

1. **Chrome único**: barra superior del Manager con la tira de pestañas (nombre +
   icono) y, a la derecha, el estado de guardado; **se retiran los `h1` de vista**
   (`.mgr-header`) y se conserva el icono en el tab. El título de la vista es la
   pestaña activa.
2. **Un marco por bloque**: el `.layout` es una rejilla de dos regiones separadas
   por hairline (`border-left` en el editor, gap 16); las listas van planas sobre el
   fondo de la página (`--wash` en hover, seleccionada con barra de acento de 3 px
   a la izquierda, como los tableros); el editor es aire y hairlines, sin tarjetas
   dentro de tarjetas. `.item-row`, `.section-item` y `.panel` dejan de ser
   tarjetas.
3. **Tipografía**: `--fs-title` solo para el nombre de la vista (o del documento
   abierto); cabeceras de bloque en `--fs-label` versalitas mudas; etiquetas de
   campo en `--fs-micro`; nada de dos títulos del mismo tamaño.
4. **Espaciado**: 4/8/12/16/24 en todo (gaps 16, padding de vista 16, separaciones
   de bloque 24).
5. **Acciones**: una primaria por vista (`+ New …` o equivalente), donde se espera
   (arriba de la lista); secundarias neutras; destructivas con tono `danger` solo
   en el pie del editor; iconos SVG de `GPH.icons` para las acciones de fila (si
   el set no tiene el icono, añadirlo ahí).
6. **Filas calladas**: acciones de fila visibles al hover/focus de la fila
   (desktop), no permanentes; sin `translateX`; foco visible con el anillo de acento.
7. **Feedback**: un solo estilo de toast; `Saved` es texto pequeño con
   `font-variant-numeric` en cifras; nada de parpadeos.

**Terminada cuando:** captura lado a lado de la app y del Manager se leen como el
mismo producto; no quedan tarjetas dentro de tarjetas; cada vista tiene una sola
acción primaria; el espaciado y los tamaños salen de los tokens.

**Cómo quedó (2026-12-15):**

- Chrome único: fuera los seis `.mgr-header` (y `paintTabIcons`); cada pestaña
  lleva su icono SVG en línea y la barra superior es la única cabecera. Los
  buscadores de Songbook y Catálogo se movieron al principio de su lista (y
  `setPanel` de paths ahora busca `#catPanelCatalog .cat-search`, que antes
  encontraba el de Songbook).
- Un marco por bloque: `.layout` es rejilla de 320 px + editor con hairline
  (`border-left`, 24 px de aire); `.panel` sin fondo ni radio; `.item-row`,
  `.exercise`, `.path-step`, `.gc-hist-row`, `.sb-log-row`, `.reminder-row` pasan
  de tarjeta a fila con hairline; las listas (`.routine-item`, `.section-item`,
  `.cat-item`, `.gc-item`, `.sb-item`) son planas: `--wash` en hover y barra de
  acento de 3 px (inset) en la seleccionada.
- Tipografía: los `h2` de bloque (`.panel h2`, `.about-card h2`,
  `.gc-history-head h2`) son `--fs-label` en versalitas mudas; etiquetas de campo
  en `--fs-micro`.
- Acciones: una primaria por vista (`+ New routine/section/exercise/path/song`,
  `Add guitar`, `Add area`); `Assign areas`, `+ Add` (slot), `+ Add item` y
  `+ Add change` pasan a secundarias. Acciones de fila (`.item-actions`,
  `.ex-actions`, botones y grip de `.section-item`, borrar de `.path-step`) se
  revelan al hover o focus de la fila.
- Feedback: `#mgrSaved` con `font-variant-numeric: tabular-nums`; el anillo de
  foco de las pestañas sigue en acento; `#managerTopbar` fija el aire con la vista.
- Sin medir con arnés: es un cambio visual y lo mira el usuario en la app
  (verificado sólo `node --check` de los JS tocados).

### F5 — Remates · ✅ hecho 2026-12-15

- Repaso de textos y vocabulario (Slot, Exercise, Path, Section, Group, Panel,
  Reminder) y de `title`/`aria-label`.
- Borrar CSS/JS huérfanos que dejen F1–F4 (clases `.is-dirty`, `.panel` de tarjeta,
  helpers de «dirty» que ya no se usen) — **sin restos «por si acaso»**.
- `?v=` de los assets tocados.
- Docs: actualizar este documento a `implemented-`; nota en
  `docs/BOARDS_MANUAL_TESTS.md` solo si el tablero cambia de comportamiento (no
  debería).
- Versión: **se decide al mergear** (propuesta: **1.8.0**, es un cambio de UX y
  visual, no un parche).

**Cómo quedó (2026-12-15):**

- Limpieza: fuera `isSaving` (exportado y nunca usado), `.sb-grid-4` (regla sin
  uso) y el selector `.cat-search` global de paths (ahora `#catPanelCatalog`).
  Auditadas las 265 clases de `manager.css`: las únicas sin mención literal
  (`is-learning`… `is-preview`) se construyen por código. `.is-dirty` y
  `setDirty`/`isDirty` se quedan porque el Songbook los usa.
- `aria-label` en el borrar de un paso de path (sólo tenía `title`).
- Vocabulario revisado: Slot / Exercise / Path / Section / Group / Panel /
  Reminder, sin restos en español; los únicos `Save` que quedan son los de los
  diálogos (recordatorios, Songbook + su evaluación, Last.fm).
- `?v=` al día tras cada fase (manager.css 129, managerCommon 13, manager 53,
  managerExercises 15, managerPaths 9, managerSections 57, managerGuitars 4).
- Documento renombrado a `docs/implemented-MANAGER_UX_PLAN.md`.

---

## 5. Datos, API y seguridad

- **Sin migraciones ni columnas nuevas.** Se usan los endpoints actuales.
- `PUT /api/sections/:id` ya acepta `group_id`; `POST /api/sections/reorder`
  recibe la lista plana (el tablero agrupa por `group_id` y ordena por `position`).
- `PUT /api/paths/:id/steps` ya acepta `steps: []` (`db.set_path_steps`).
- El autoguardado hace más PUTs que hoy (uno por campo cambiado): son SQLite local,
  una sola escritura cada uno, y el debounce evita ráfagas.
- Antes de probar contra la BD real: copia verificada y trabajo en copia temporal
  (`GPH_DB`) como en las fases anteriores.

---

## 6. Verificación (proporcional al riesgo)

| Fase | Qué se verifica | Cómo |
|---|---|---|
| F0 | Guardar un path vacío; textos; guardia de cambios; lista agrupada | API en copia temporal + `node --check` + lo visual lo mira el usuario |
| F1 | Que un `change` produce exactamente un PUT y que recargar conserva el valor; error de PUT | Arnés CDP contra copia temporal (no se ve «a ojo» que se guarde solo) |
| F2 | Reordenar / mover entre grupos persiste y sobrevive a recargar; paneles fijos no se mueven | API en copia + vista del usuario |
| F3 | Crear con foco y nombre; alta de items con Enter | vista del usuario |
| F4 | Vista lado a lado con la app; jerarquía y espaciado | vista del usuario |
| Todas | `node --check` de los JS, llaves del CSS, `manager.html` servido con los `?v=` nuevos, sin restos | comandos |

Regla del proyecto: los cambios visuales **no** montan arnés; el usuario los mira
en la app. Solo F1 (autoguardado) justifica medir con CDP en copia temporal porque
no es visible a simple vista.

---

## 7. Riesgos y mitigaciones

1. **Autoguardado accidental**: un clic fuera de un campo guarda lo escrito.
   Mitigación: el `change` solo guarda si el valor cambió; el indicador `Saved` da
   confianza; los borrados siguen confirmando.
2. **Perder claridad de «cuándo está guardado»**: sin botón Save se puede dudar.
   Mitigación: indicador persistente discreto en la barra + toast de error.
3. **Que el rediseño haga el Manager más bonito pero menos claro**: el árbol y la
   barra única tocan la navegación; se hace por fases y con la vista del usuario en
   cada una.
4. **Alcance**: F1 y F2 son las que más ficheros tocan (`manager.js`,
   `managerSections.js`, `managerExercises.js`, `managerSongbook.js`,
   `managerPaths.js`, CSS y HTML). Si se alarga, se fusiona por fases (F0 primero;
   F1/F2 por separado).
5. **Songbook** tiene estado propio y bloqueo de salida: F1 puede dejarlo para un
   commit aparte para no mezclar modelos en la misma revisión.

---

## 8. Fuera de alcance

- Rediseño de la app (`index.html`, tableros, asistente, Songbook de la app).
- Cambios en el modelo de datos, API o estadísticas.
- Funcionalidad nueva del Manager (ej.: duplicar secciones, historial de cambios,
  deshacer).
- Móvil/tablet: la UI se diseña y verifica **solo para PC con pantalla grande**.

---

## 9. Estado

- [x] Aprobar las decisiones D1–D7 y crear la rama `feature/manager-ux` desde `main` (`880f1f3`).
- [x] F0 · Quick wins — 2026-12-15: paths vacíos guardables y marcados `(empty)`, alta de items con el botón al final y Enter (fila nueva resaltada), fuera `newExDesc` y textos «Exercise added/deleted», guardia de cambios sin guardar (`GPH.mgr.isDirty()` en el cambio de pestaña y al cerrar el overlay), lista de secciones agrupada (Panels / grupos / No group) con drag y flechas dentro de cada grupo.
- [x] F1 · Autoguardado — 2026-12-15: `GPH.mgr.autosave`/`saved`/`debounce`, indicador `Saving…`/`Saved` en la barra superior, sin botones Save en rutinas, catálogo, paths, secciones y guitarras (recordatorios y Songbook conservan su diálogo con Save), `saveAll`/`savePendingQuiet` retirados, acciones estructurales esperan a la cola; medido con CDP en copia temporal (1 `change` → 1 PUT, sobrevive a recargar, fallo de PUT con toast y valor conservado).
- [x] F2 · Secciones y grupos como árbol — 2026-12-15: lista única con bloque Panels (tag `fixed`, sin drag/flechas), un bloque plegable por grupo (caret, color, nombre, contador, `+` de sección, ↑↓, ✕) y «No group» al final; drag entre grupos con `PUT group_id` + reorder; plegado en `gphSectionsCollapsed`; `#groupList`/`renderGroupList` fuera.
- [x] F3 · Crear y añadir uniformes — 2026-12-15: `isUntitled` + `Untitled <tipo>` en gris en listas y como placeholder en los editores; foco/select al crear en rutina, sección, grupo, ejercicio, path y canción; nombre vacío no se guarda; alta de items con labels (Tag/Label/URL/Widget/Path/Text) y de slots con Name/Minutes + Enter y foco en la fila nueva; fuera los «New …» de las listas.
- [x] F4 · Diseño app — 2026-12-15: fuera los `h1` de vista (icono en cada pestaña, barra superior única), `.layout` con hairline y `.panel`/filas sin tarjeta (listas planas con barra de acento en la seleccionada), `h2` de bloque en `--fs-label` versalitas y etiquetas en `--fs-micro`, una primaria por vista (demote de Assign areas / + Add / + Add item / + Add change), acciones de fila al hover/focus, `Saved` con cifras tabulares; buscadores de Songbook y Catálogo a su lista. Pendiente: revisión visual del usuario.
- [x] F5 · Remates y docs — 2026-12-15: limpieza (`isSaving`, `.sb-grid-4`, selector de search de paths), `aria-label` del borrar de paso, vocabulario revisado, `?v=` al día y documento renombrado a `implemented-MANAGER_UX_PLAN.md`. Revisión visual del usuario y merge `--no-ff` con decisión de versión: ver «Cierre».
- [x] Cierre — 2026-12-15: revisión del usuario en la app y ronda de remates (buscadores dentro de su lista a ancho completo, `+ New exercise`/`+ New path` fijados arriba de la lista, botones de alta en primaria con icono de suma, árbol de secciones con una fila por sección, acciones flotantes, color de grupo como círculo y grip al final, pestaña activa recordada en `localStorage`, alta de items en una línea con foco en la fila nueva, catálogo agrupado por path y filas seleccionadas con el radio común y el color propio de cada entidad: hex de la guitarra, color de estado de la canción, verde de la rutina activa). Merge `--no-ff` a `main`, versión **1.8.0** en el About y tag `v1.8.0`.
