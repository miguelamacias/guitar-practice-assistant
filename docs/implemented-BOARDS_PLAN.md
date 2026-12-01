# Tablero por grupos y paneles — Documento de diseño

> **Estado: cerrado e integrado en `main` (v1.7.0, 2026-12-01).** Todos los bloques
> están aplicados (B0-B8): tableros por grupos y paneles, el asistente plegable, el
> contrato de estilo completo —colores, radios y tipografía en `css/tokens.css`,
> compartido por la app y el Manager— y la propia integración del Manager, además
> de la iteración de UI y las pruebas manuales (`docs/BOARDS_MANUAL_TESTS.md`).

---

## 1. Problema

El dashboard pinta **todo a la vez y con el mismo peso**: la tarjeta del ejercicio
comparte pantalla con dos listas de backings (20+ filas), Tools, Rhythm y las
secciones plegadas. Medido sobre la captura del usuario (1920 px):

- El ejercicio ocupa ~15 % del alto; la biblioteca, el resto.
- `Backing Tracks` está partida en **cuatro secciones** (`Songs`, `Major Key`,
  `Blues`, `Other Keys`) porque no existe forma de anidar: organizar = crear más
  secciones, y cada sección nueva ocupa su hueco.
- La app nació como una página de **accesos directos** a backings y recursos; el
  asistente, el songbook, el metrónomo o los drums fueron sustituyendo enlaces
  externos. Por eso **esconder la biblioteca** no es una opción: el acceso directo
  es el origen del producto.
- El ruido real no es «demasiadas cosas», es **falta de jerarquía**: no hay un
  «estoy haciendo esto» que ancle la pantalla, y todo compite por igual.

## 2. Objetivo y no objetivo

**Objetivo**
- Un **tablero único**: el ejercicio (o el panel elegido) ocupa el área de trabajo;
  la biblioteca se abre desde una tira de iconos y **no ocupa espacio cuando no se
  usa**.
- **Grupos** de subsecciones (varias secciones dentro de un mismo icono) sin crear
  «una sección por carpeta».
- Estilo más limpio: menos marcos y bordes, un solo acento, una escala.
- Mantener la funcionalidad **entera**: nada se elimina, cambia de sitio y de peso.

**No objetivo (en esta fase)**
- Móvil/tablet (sigue siendo app de escritorio).
- Rediseño del Manager (compartirá tokens más adelante, pero fuera de esta fase).
- Buscador en los grupos (decisión del 2026-12-01: **no**).
- Cambiar cómo se practican los ejercicios o cómo se registran las sesiones.

## 3. Taxonomía: paneles, grupos y subsecciones

| Tipo | Qué es | Ejemplos hoy | Cómo se pinta |
|---|---|---|---|
| **Panel** (superficie) | UI viva; no es una lista | Practice Assistant, Theory, Songbook, **Rhythm** (nuevo) | ocupa el tablero con sus widgets |
| **Grupo** (biblioteca) | agrupa listas | **Backing Tracks** (nuevo), **Tools** | un icono en la tira; dentro, subsecciones |
| **Lista** (subsección) | lo que hoy es una «sección» con ítems | Major Key, Blues, Modes, Other Keys… | cabecera en rejilla; sus filas y separadores |
| **Widget** (subsección) | una herramienta que se monta | Quick Notes, Calculator, Finder, Transposer, Maintenance | cabecera en rejilla; el widget debajo, a su ancho natural |
| **Enlace** (subsección) | un acceso directo único | Practice Calendar (archivo), In Person Lessons (web) | cabecera en rejilla; el clic **abre el destino**, sin cuerpo |

Reglas:
- Una lista **sin grupo** conserva **su propio icono** en la tira (no se fuerza a
  agrupar nada).
- Los **paneles no se anidan**: son superficies fijas de la app.
- Una **subsección** es **lista**, **widget** o **enlace** (D19); la cabecera es
  igual en los tres casos y lo que cambia es qué hace el clic (§6.2).
- El panel puede contener **widgets y, debajo, listas** (Rhythm: metrónomo + drums
  arriba, y más listas si el usuario las añade).


## 4. Decisiones tomadas (2026-12-01)

| # | Decisión | Origen |
|---|---|---|
| D1 | **Tira de iconos** con un icono por grupo o panel; **un tablero abierto a la vez** | mockup v1 aceptado |
| D2 | Dentro de un grupo: **cabeceras en rejilla** (`auto-fill`, N por fila) y **el cuerpo de la abierta a todo el ancho** | chat (2.ª iteración) |
| D3 | **Número de subsecciones libre**: la rejilla envuelve; no hay tope de 4 | chat |
| D4 | **Sin buscador** en grupos (de momento) | chat |
| D5 | **Songbook va en la tira** (es un panel, y ahí es donde se busca) | chat |
| D6 | **Asistente con dos estados**: completo (el original) y **plegado en tira ancha** (nombre + área/ejercicio + timer + barra + Play/Mark done/Skip) | chat + captura |
| D7 | El asistente **arranca desplegado** en la pantalla de inicio; al **comenzar rutina** se pliega **si así estaba la última vez** (estado recordado) | chat |
| D8 | **Rhythm** pasa a ser **panel fijo** con **metrónomo y drums lado a lado**, respetando sus anchos mínimos (≈340 px / ≈460-600 px), y admite listas debajo | chat + CSS medido |
| D9 | Los widgets son **instancias únicas**: `#metronomeBox` / `#drumMachineBox` viven en un solo sitio y se invocan, no se duplican | código |
| D10 | **Cambio de estilo global** (tokens) incluido en la fase, aplicado zona a zona | chat |
| D11 | El **Manager** queda fuera de esta fase | chat |
| D12 | Modelo de grupos: **tabla `section_groups`** (id, name, icon, color, position, hidden) + **`sections.group_id`** nullable (FK, ON DELETE SET NULL) | chat |
| D13 | **Sin modo «ver todo»**: el dashboard de columnas se retira; el tablero por grupos es la única vista. Se eliminan `sectionLayout.js` (lanes + arrastre entre columnas) y su CSS | chat |
| D14 | **Orden fijo** para los paneles: Assistant anclado arriba (fuera de la tira); en la tira, primero los paneles en orden `Theory · Songbook · Rhythm`, luego los grupos por `position`, luego las listas sueltas. Visibilidad por el ajuste que ya existe, sin UI nueva | chat |
| D15 | Una **subsección puede ser un widget** (`sections.widget`): `Tools` es un grupo cuyas cabeceras (Notes, Delay, BPM & Key, Chords Transposer) montan el widget a todo el ancho. Un icono para todo, sin paneles por herramienta | chat |
| D16 | La tira es **una sola fila** con scroll horizontal si algún día no cabe (no envuelve) | criterio del agente |
| D17 | Los botones de metrónomo/drums del ejercicio **abren el panel Rhythm** y llevan el foco a ese widget; el widget deja de vivir dentro de la tarjeta del ejercicio | chat |
| D18 | **Anchos**: un widget no se estira. Cada herramienta declara su **ancho natural** (`--widget-max`) y el tablero la pinta en una tesela a ese ancho; sólo las *superficies* usan el ancho completo. Reflow sólo para **Delay** y **BPM & Key** | chat |
| D19 | **Cabeceras uniformes**: una subsección es `list` · `widget` · `link`. La cabecera se ve igual; un **enlace abre el destino en 1 clic** (sin cuerpo), un widget monta su herramienta debajo y una lista abre sus filas. Requiere `sections.kind`, `sections.widget` y `sections.url` | chat |

## 5. Modelo de datos (decidido 2026-12-01 · D12)

Hoy ya existen dos clases de sección de facto:

- **Fijas**: `#practiceAssistantSection`, `#fretboardSection` (Theory),
  `#songbookSection` → markup en `index.html`, visibilidad por ajuste.
- **Dinámicas**: `sections` + `section_items` en BD, renderizadas por `sections.js`
  en tres lanes (`sectionLayout.js`).

Lo nuevo:

| Dato | Dónde | Notas |
|---|---|---|
| Grupo | **tabla nueva** `section_groups(id, name, icon, color, position, hidden)` | el grupo es la entrada de la tira: necesita nombre, icono y color propios |
| Pertenencia | `sections.group_id` (nullable, FK → `section_groups` ON DELETE SET NULL) | vacío = icono propio |
| Orden dentro del grupo | ya existe `sections.position` | se reutiliza; arrastrar reordena |
| Paneles fijos | siguen en `index.html` + ajuste de visibilidad | no entran en la tabla de grupos |
| Tipo de subsección | `sections.kind` (`list` por defecto · `widget` · `link`) | decide qué pinta la cabecera al abrirse |
| Widget de una subsección | `sections.widget` (texto: `notes` · `delay` · `song` · `transposer` · `guitars`) | sólo si `kind='widget'`; sus `section_items` se ignoran |
| Enlace de una subsección | `sections.url` (texto) | sólo si `kind='link'`; el clic abre el destino, sin cuerpo |
| Icono de una sección suelta | reutilizar el sistema de icono por tipo existente | sin columna nueva |

**Por qué tabla y no una columna de texto:** el icono, el color y el orden son del
**grupo**, no de cada sección; con texto habría que duplicarlos en las 4+ secciones
y renombrar un grupo exigiría tocar N filas.

**Migración de contenido** (dato de usuario → permiso explícito + backup):
- Crear el grupo `Backing Tracks` y asignarle `Songs`, `Major Key`, `Blues`,
  `Other Keys`.
- `Tools` pasa a **grupo con 7 subsecciones**, una por entrada de hoy (D19):

  | Subsección | `kind` | `widget` / `url` |
  |---|---|---|
  | Quick Notes | `widget` | `notes` |
  | Calculator | `widget` | `delay` |
  | Finder (BPM & Key) | `widget` | `song` |
  | Transposer | `widget` | `transposer` |
  | Maintenance | `widget` | `guitars` |
  | Practice Calendar | `link` | el `file://` actual |
  | In Person Lessons | `link` | la URL actual |

  Esto es una migración **de filas a secciones**: las 7 filas de `section_items`
  de `Tools` se convierten en 7 filas de `sections` con `group_id` del grupo. Se
  hace en B6, con backup verificado y comprobación fila a fila (la parte más
  delicada del plan).
- `Rhythm` (hoy items: metrónomo, drums y un `folder` de disco) queda como panel
  fijo con los dos widgets y el folder como fila debajo (B4).

## 6. Interacción y estados

### 6.1 Tira de iconos
- Fila horizontal bajo el asistente: icono + nombre + contador; el activo con el
  borde de su color. Separador visual entre *paneles* y *grupos*.
- Orden (D14): `Theory · Songbook · Rhythm` (fijo en código) → grupos por
  `position` → listas sueltas.
- Sin icono para secciones ocultas (`hidden`).
- Una sola fila con scroll horizontal si no cabe (D16).
- Teclado: `Tab` + `Enter`; `Esc` cierra el tablero abierto.

### 6.2 Tablero (grupo)
- Cabecera: nombre del grupo + una pista corta.
- Rejilla de cabeceras: `repeat(auto-fill, minmax(190px, 1fr))` → **N por fila**,
  envuelve sola. Cada cabecera: `● Nombre ······ N ▾`, una línea, elipsis +
  `title` si el nombre es largo (es un identificador, no contenido).
- **Tres clases de cabecera** (D19), mismo aspecto, distinto clic:

  | Clase | Aspecto | Clic |
  |---|---|---|
  | **Lista** | `● Blues ···· 8 ▾` | abre sus filas debajo, a lo ancho |
  | **Widget** | `● Quick Notes ▾` + icono de tipo | monta el widget debajo, en su tesela (`--widget-max`) |
  | **Enlace** | `● Practice Calendar ↗` **sin caret** | **abre el destino** (archivo, web); si es audio, lo reproduce en la barra compartida |

- Abrir una cabecera de lista o widget muestra su contenido **justo debajo de la
  rejilla**, precedido de una línea de contexto (`Blues · 8 backings`).
- Clic en la cabecera abierta → se pliega. **Sólo una abierta por grupo.** Las
  cabeceras-enlace nunca abren cuerpo.
- Las filas de una lista mantienen lo de hoy: enlaces, audio, carpetas y
  separadores.

### 6.3 Tablero (panel)
- **Rhythm**: dos widgets en `repeat(auto-fit, minmax(420px, 1fr))`; si no caben,
  se apilan. Nunca se deforman (el grid de drums ya tiene scroll horizontal).
- **Theory** y **Songbook**: se reutiliza su markup actual dentro del tablero.

### 6.4 Asistente (dos estados)
- **Completo**: la tarjeta de hoy, sin cambios funcionales.
- **Plegado**: tira ancha (~64-72 px) con el nombre del slot y el ejercicio en
  **una línea** (sin `área` ni recurso: las tres cosas no caben y el ejercicio es
  lo que hay que leer), timer grande + barra + `Play / Mark done / Skip`, todo
  centrado en vertical; los textos largos se recortan con `…`.
- El estado se recuerda (`localStorage`, como los pliegues) y se aplica al
  **comenzar rutina**; la pantalla de inicio siempre se ve desplegada.

## 7. Estilo: tokens y reglas

El «se ve más limpio» del mockup no es casualidad; es esto, y se aplica a lo que ya
existe (fase D10). Los tokens viven en **`css/tokens.css`**, que la app
(`index.html`) y el Manager (`manager.html`) cargan **antes** de su propia hoja:
una sola fuente de verdad para las dos páginas.

| Token | Valor | Sustituye a |
|---|---|---|
| `--bg-color` | `#0d0d0d` | varios negros mezclados |
| `--surface` | `#151515` | el bloque (tarjeta de sección, panel) |
| `--surface-field` | `#1c1c1c` | campos y controles: inputs, selects, chips, cabeceras de modal |
| `--surface-sunk` | `#101010` | pozos: textareas, carátulas, marcos de imagen, la tarjeta del ejercicio |
| `--line` | `rgba(255,255,255,.08)` | la hairline por defecto |
| `--line-soft` / `--line-strong` | `.06` / `.15` | la más tenue (separadores internos) y la de controles |
| `--wash` | `rgba(255,255,255,.03)` | bandas de cebra y rellenos mudos |
| `--text-strong` | `#ffffff` | el valor que manda (nombre activo, cifra) |
| `--text-color` | `#e0e0e0` | el cuerpo |
| `--text-soft` | `#bdbdbd` | el cuerpo secundario (descripciones de fila) |
| `--muted` / `--muted-dim` | `#8a8a8a` / `#6f6f6f` | etiquetas y pistas (dos escalones mudos) |
| `--accent` | el de la app (`#ff8040`) | igual, pero **usado menos** |
| radios | `--r-row: 6px` · `--r-card: 8px` · `--r-board: 10px` | 2/3/4/5/6/10/12/999 (los 2–3 px quedan para puntos y barras) |
| espaciado | 4 / 8 / 12 / 16 / 24 | 10/12/14/15/16 |
| tipografía | 9 pasos: `--fs-nano 0.6` · `micro 0.72` · `label 0.75` · `body 0.85` · `lead 0.95` · `title 1.1` · `display 1.5` · `readout 2` · `hero 3` | 46 tamaños sueltos (259 declaraciones) |

**Segunda pasada (2026-12-01, completa):** todas las zonas usan estos tokens. En
`css/styles.css` los literales neutros pasan de **446 hex (107 distintos)** y **216
`rgba()` (74 distintos)** a **74 hex y 97 `rgba()`**, y lo que queda son colores
semánticos o de paleta: acentos y colores de sección (`#4fc3f7`, `#ba68c8`…),
avisos (`#ff8888`), la matriz de acordes, la tinta `#101010` sobre chips claros y
las sombras de las capas flotantes. La tipografía queda en **9 pasos**: las 262
declaraciones `font-size` pasan a `var(--fs-…)` salvo tres que son relativas al
padre a propósito (`0.66em`, `0.92em`, `inherit`). El **Manager** entra en el mismo
contrato: sus tokens salen de `css/manager.css` y los toma de `tokens.css` (su
paleta `--bg/--card/--panel/--text/--hover/--blue/--green/--red` pasa a los nombres
compartidos), y sus literales quedan en 19 hex + 30 `rgba()` semánticos o de sombra
frente a 136 + 101. El viejo rosa `#e91e63` desaparece: los resaltados de fila
seleccionada usan `color-mix` con el acento. De paso se corrigieron 9 `var(--text)`
que nunca se definieron.

Reglas de uso (las que de verdad hacen el efecto):
1. **Un marco por bloque.** Dentro de un tablero no se pinta otra tarjeta: aire y
   hairlines. (Ya piloteado en Theory: `.fk-panel` sin fondo ni borde.)
2. **El acento no rellena**: sólo acción primaria y estado activo. Los colores de
   sección, como punto de 9 px o borde izquierdo de 3 px.
3. **Números tabulares** en timer, cronómetros y BPM (`font-variant-numeric`).
4. **Etiquetas mudas** en versalitas 0.72rem con `letter-spacing`; nunca repetir el
   contexto (`Theory - X` dentro de Theory).
5. **Nada de `translateX` en hover** en filas planas (se lee como temblor).
6. **Los badges de hover cabalgan el texto, no cuelgan de él**: caja de `1em` y
   `vertical-align: -0.2em` en las filas de tablero **y** de `.panel-extras` (el
   mismo badge). Deja su centro 4,8 px sobre la línea base: medio camino entre el
   `-0.1em` de antes (6,4 px) y `middle` (3,4 px, que se leía bajo). Cada 0,05em
   mueve el badge ~0,8 px.
7. **Cero emoji del sistema**: todo icono es SVG del set compartido (`js/icons.js`,
   `GPH.icons.get('trash')`…), también en el Manager (`.btn.small.icon-btn` para un
   botón que solo lleva icono: el `title` da el nombre accesible). Lo que queda en
   texto es tipografía a propósito: las flechas de los menús (`→`, `↑`/`↓`), el
   rating de estrellas del `<option>` (no admite SVG) y los caret `▼`/`▾` de las
   cabeceras plegables.


## 8. Qué pasa con lo de hoy

| Hoy | Después |
|---|---|
| 3 lanes masonry (`sectionLayout.js`, arrastrar entre columnas) | **Se retiran** (D13). El orden dentro de un grupo lo da `sections.position` (botones ↑/↓ primero; arrastrar entre cabeceras sólo si sale barato) y la tira ordena grupos |
| Secciones sueltas como tarjetas | Icono propio en la tira + su tablero (la lista a ancho completo) |
| `Tools` con 7 filas que abren widget o enlace dentro de la lista | Grupo de **7 subsecciones** (`widget`/`link`), cada una su cabecera; el enlace sigue a un clic (D19) |
| `Rhythm` con items widget + un folder | Panel fijo con metrónomo y drums; el folder queda como fila debajo |
| Theory / Songbook como tarjetas apiladas | Paneles: icono en la tira y su superficie en el tablero |
| Metrónomo y drums dentro del ejercicio | Panel **Rhythm**; el botón de herramienta del ejercicio **abre el panel y pone el foco** en ese widget (misma instancia, D9/D17) |
| Asistente siempre completo | Dos estados con memoria (D6/D7) |

**Lo que NO se toca en esta fase:** modelo de ejercicios, rutinas, logs, Songbook
por dentro, Manager.

## 9. Fases

| Fase | Contenido | Verificación |
|---|---|---|
| **B0 · Tokens** | ✅ **aplicado 2026-12-01**, **dos pasadas**. Primera: tokens en `:root`, filas planas sin `translateX`, etiquetas en versalitas mudas, tarjetas sin sombra y widgets sin placa propia. Segunda (completa, todas las zonas: asistente/ejercicio, Rhythm, Songbook, modales y estadísticas): cuatro superficies (`--surface`, `--surface-field`, `--surface-sunk`), tres hairlines (`--line`, `--line-soft`, `--line-strong`), `--wash`, cinco pasos de texto (`--text-strong`, `--text-color`, `--text-soft`, `--muted`, `--muted-dim`) y los tres radios. Literales neutros 446+216 → 74+97; quedan solo colores semánticos/de paleta y sombras. Cifras tabulares añadidas a `.welcome-stat-time`, `.exercise-start-time`, `.ex-duration` y `.ex-index`; corregidos 9 `var(--text)` inexistentes. Tipografía en **9 pasos** (`--fs-nano`…`--fs-hero`): 259 de las 262 declaraciones `font-size` son tokens y no queda ningún `rem`/`px` suelto (las tres restantes son `0.66em`, `0.92em` e `inherit`, relativas a propósito). Verificado: CSSOM 1037/1037 reglas, tokens resueltos y geometría del asistente intacta (423 / 77). Sin pendientes dentro de B0: el Manager comparte `css/tokens.css` y ya no quedan literales neutros ni tamaños sueltos en ninguna de las dos hojas | visual (usuario) + smoke CDP |
| **B1 · Esquema** | ✅ **aplicado 2026-12-01**: `section_groups` + `sections.group_id`, `sections.kind`, `sections.widget`, `sections.url` + `/api/section-groups` (CRUD y reorden) | backup verificado + ensayo en copia + API |
| **B2 · Tira y tablero** | ✅ **aplicado 2026-12-01**: tira de iconos (paneles + sueltas), un tablero abierto, rejilla de cabeceras + cuerpo, `Esc` y memoria del último tablero | visual + estados |
| **B3 · Asistente plegable** | ✅ **aplicado 2026-12-01**: tira ancha (título + área·ejercicio + timer + barra + botones), memoria del estado, aplicada al empezar rutina; el caret sólo aparece practicando | visual + recarga |
| **B4 · Panel Rhythm** | ✅ **aplicado 2026-12-01**: panel fijo con metrónomo + drums lado a lado (anchos reales), filas del antiguo *Rhythm* debajo, y los botones del ejercicio abren el panel con foco (D17). Dato: se quitaron las 2 filas-widget de la sección y se marcó `hidden` (backup verificado) | audio real |
| **B4b · Anchos de herramientas** | ✅ **aplicado 2026-12-01**: topes `--widget-max` por herramienta (notes 720 · delay 560 · BPM 520 · transposer ~900), **reflow** de *Delay* (tarjetas `división → straight/dotted/triplet`, fuera la tabla de 4 columnas) y de *BPM & Key* (stat-cards en rejilla); los acentos de los widgets toman el color del tablero | visual |
| **B5 · Manager** | ✅ **aplicado 2026-12-01**: bloque **Groups** (nombre, color, orden con ↑/↓, borrar) y campo **Group** por sección en el editor; guarda `group_id`. API probada de punta a punta (crear · renombrar · reordenar · borrar) | API + UI |
| **B6 · Migración de contenido** | ✅ **aplicado 2026-12-01** (backup `pre-boards-b6-20261201-160941.bak`, ensayo + comparación fila a fila): grupo **Backing Tracks** (`#4fc3f7`) con sus 4 secciones; grupo **Tools** (`#cddc39`) con las 7 filas convertidas en 7 secciones (2 `link` + 5 `widget`: notes, delay, song, transposer, guitars) y la sección Tools borrada con sus filas. `sections` 6→12, `section_items` 51→44, `integrity_check ok` | backup + comprobación fila a fila |
| **B7 · Limpieza** | ✅ **aplicado 2026-12-01**: fuera `js/sectionLayout.js`, lanes/masonry/`is-dragging-section`/`layout-toast`/`dyn-section` en CSS, el badge L1/R y el select *Column* del Manager, `balanceLanes` y *Reset layout*; `api_sections` ordena por `position, id` y `reorder_sections` ya solo acepta la lista plana. Las columnas muertas `lane` y `full_width` **ya no están en la BD real** (comprobado con `PRAGMA table_info`) | grep + endpoints en BD temporal |

| **B8 · Paneles como secciones** | ✅ **aplicado 2026-12-01**: `sections.key`
  convierte Theory, Songbook, Rhythm y **Tools** en paneles editables desde el
  Manager (filas debajo, ojo, color en la cabecera, fijas arriba). Tools dejó de
  ser un grupo: sus 5 widgets son **items** (kind widget) y sus 2 enlaces, filas.
  Las columnas `kind` y `widget` de `sections` se dieron por borradas entonces,
  pero seguían declaradas en el esquema (`CREATE TABLE` + `add_cols`), así que
  **volvían a crearse en cada arranque**: limpiadas de verdad el 2026-12-01
  (backup `pre-drop-sections-kind-widget`, ensayo en copia, `_migrate_drop_section_columns`
  y constante `SECTION_KINDS` muerta fuera). Con el panel,
  *Notes* y *Delay* ocupan todo el ancho y Delay vuelve a una **matriz de 4 columnas**
  (una fila por división, cifras alineadas) | arnés CDP + backup y ensayo |

## 10. Verificación

- **Esquema y datos** (B1, B6): backup verificado, ensayo en copia, comparación de
  filas, y `PRAGMA integrity_check`. Nunca sobre la BD real sin permiso explícito.
- **Comportamiento con estado** (B3, B4): no es observable «a ojo» del todo → probar
  recarga (memoria del pliegue), cambio de ejercicio y apertura del panel desde el
  botón de herramienta.
- **Visual** (B0, B2, B5, B7): lo verifica el usuario; sin arnés de navegador.
- Al final: repaso de regresión de lo tocado (ejercicio, rutinas, songbook) y
  actualizar `docs/SONGBOOK_MANUAL_TESTS.md` sólo si algo de eso cambia.

## 11. Riesgos

1. **Convertir el dashboard en un laberinto**: si cada grupo esconde sus listas dos
   niveles, encontrar algo puede tardar más que hoy. Mitigación: contadores en la
   tira, cabeceras con nombre y color, `Esc` y memoria del último tablero abierto.
2. **Pérdida del vistazo global** (el origen «todo a la vista»). **Aceptado** (D13);
   se mitiga con contadores en la tira, color/nombre en cada cabecera y memoria del
   último tablero y de la última subsección abierta.
3. **Mover los widgets** puede romper atajos de teclado o estados que asumen que
   están dentro del ejercicio (D9): hay que revisar `main.js` y `practiceAssistant.js`.
4. **Estilo a medias**: tokens aplicados sólo en el tablero nuevo y el resto con el
   lenguaje viejo → dos estéticas conviviendo. Mitigación: aplicar por zonas y
   terminar cada zona, no dejar híbridos.
5. **Arrastrar y soltar** entre grupos es más complejo que entre lanes; si se
   complica, B2 sale sin arrastre (orden por botones ↑/↓) y el arrastre llega en B5.

## 12. Estado del diseño

> **Diseño cerrado el 2026-12-01.** Todas las decisiones están en §4 (D1-D18).
> No quedan preguntas abiertas de producto; lo que sigue son detalles de
> implementación que se resuelven al escribir el código:

1. Ancho exacto de las cabeceras de la rejilla (`minmax(190px, 1fr)` a 220 si los
   nombres reales lo piden).
2. Si el cuerpo de la subsección abierta va **bajo la rejilla** (decisión inicial)
   o **justo bajo la fila de su cabecera** (si al usarlo se siente lejos).
3. Cómo se resalta el icono activo cuando el tablero es un panel con su propio
   acento (usar el color del panel, no el acento global).
4. Dónde se guarda la memoria del pliegue del asistente (`gphSongbookUi` es del
   Songbook; se usará una clave propia, p. ej. `gphBoardUi`).
5. Iconos de cabecera: uno por clase (`list` · `widget` · `link`) y, en los enlaces,
   el tipo del destino (`file`, `globe`, `youtube`, `audio`), reutilizando `icons.js`.
   En un enlace de audio, el clic debe usar la barra compartida (no un `<audio>`).

## 13. Anchos: los widgets no se estiran (D18)

El tablero da el doble de ancho que la columna donde vivían estas herramientas. No
todo el contenido quiere ese ancho:

| Familia | Qué es | Comportamiento |
|---|---|---|
| **Superficie** | Theory, Songbook, rejilla de drums, chart, timeline | **usan el ancho**; tienen mínimos, no máximos |
| **Herramienta** | Notes, Delay, BPM & Key, Transposer, Metrónomo | **ancho natural**; más ancho no aporta, y estirarlas las empeora |

Medidas tomadas sobre `styles.css` (2026-12-01):

| Widget | Hoy | A ~1400 px | Tratamiento |
|---|---|---|---|
| Notes | `.notes-textarea { width:100%; min-height:150px }` | líneas de ~150-170 caracteres | tope **720** |
| Delay | `.delay-table { width:100% }`, celdas centradas | los ms se dispersan | tope **560** + reflow |
| BPM & Key | `.song-numbers { display:flex; gap:26px }` | los números quedan a medio metro | tope **520** + reflow |
| Transposer | `.transposer-panes { 1fr 1fr }`, textareas `min-height:120` | dos cajas de ~690 px | total **~900** (≈450 por panel) |
| Metrónomo | vertical, slider 100 % | slider enorme y aire | tope **520** |
| Drums | 16 pasos con `overflow-x` | gana hasta ~600 y luego plancha | min **460** / max **640** |

Regla de implementación:
- `.board-tile { max-width: var(--widget-max, 640px); }` y la tesela **alineada**
  (izquierda o centrada), nunca `width: 100%` de la herramienta.
- El ancho sobrante es **aire**, no relleno.
- **Reflow** sólo de *Delay* (tarjetas `división → ms` en 3-4 columnas) y *BPM & Key*
  (stat-cards en rejilla).
- Los acentos internos que hoy usan `var(--sec-color)` (tabla de delay, BPM grande,
  valor del transposer) pasan a usar el **color del tablero**.
- Fases afectadas: B4 (Rhythm) y **B4b** (topes + reflow). Verificación visual.
