# Widget «Last.fm Scrobbler» — Documento de diseño

> **Estado: cerrado e integrado en `main` (v1.9.1, 2026-12-27).** El widget
> «Last.fm Scrobbler» está en Tools (y en cualquier sección) con sus tres
> fuentes (App songs, Recent, Manual); la pestaña Recent lee el registro propio
> de la app porque la API de lectura de Last.fm es Pro-only (§2). Probado con el
> probe de UI y los endpoints contra una copia; la revisión visual y el
> scrobble real contra el perfil son del usuario. Rama
> `feature/scrobble-widget`.
> **Fecha:** 2026-12-27. **Base:** `main` en `449ae01` (v1.9.0).
> **Ámbito:** `lastfm.py`, `db.py`, `server.py`, `js/widgets.js`,
> `js/sections.js`, `js/boards.js`, `js/managerSections.js`, `css/styles.css`,
> `index.html`. **Sin cambios de esquema ni de datos existentes.**
> **Origen:** una canción que suena en YouTube o en la app de Steam (con la
> guitarra silenciada, antes de montar el MP3 propio) no llega a Last.fm; hoy se
> scrobblea a mano en una app externa (formulario Artista/Título/Álbum + historial
> reciente con «Scrobble again»). La app quiere ser un todo en uno.

Convención de idioma: UI, código, comentarios y commits en inglés; este documento
en español.

## 1. Decisiones

- **Widget nuevo** (`kind: widget`, `url: 'scrobble'`), nombre **«Scrobble a
  song»** en `db.WIDGETS`. Se añade y se quita como cualquier item (Manager →
  Sections → Tools → *+ Add item* → Widget). Al entrar en `PANEL_WIDGETS`,
  **Tools** lo ofrece en su desplegable; y en cualquier otra sección también se
  puede poner. Quitar el item lo quita del panel: Tools se reconstruye solo con
  los items de su sección (`toolsWidgets()` en `js/boards.js`).
- **Tres fuentes, un formulario**:
  1. **App songs** — los MP3 que ya están en la app y cumplen las reglas de
     scrobble: ID3 con artist, title y album, y duración ≥ 2:00 (las mismas de
     `lastfm.MIN_DURATION` y `track_meta`). Se excluyen los que no cumplan.
  2. **Recent** — los últimos 25 scrobbles que la app ha confirmado en Last.fm
     (su propio registro `lastfm_scrobbles` en estado `sent`; la API de lectura
     de Last.fm es Pro-only, ver §2).
  3. **Manual** — escribir Artista / Título / Álbum.
- **Solo «ahora»**: `timestamp` = segundo actual al pulsar **Scrobble**. Sin
  selector de fecha (la ventana de 14 días de Last.fm no se toca).
- **Sin «now playing»** (`track.updateNowPlaying` queda fuera).
- **Reutiliza la cola existente** (`lastfm_scrobbles` + `LastfmWorker`): el widget
  encola y el worker envía; el handler no llama a Last.fm. Un scrobble manual es
  `id = 'manual-<uuid>'`, `path = ''`, `duration` opcional (`0` = no se envía),
  `played_seconds = 0`.
- **Nada de esquema**: `lastfm_scrobbles` ya admite `path=''` y `duration=0`, y
  `scrobble_batch` omite `duration[i]` cuando es 0.
- **No toca** el scrobbler automático del reproductor (`js/scrobbler.js`), ni las
  estadísticas, ni el Manager salvo `PANEL_WIDGETS`.
- **Estado del widget**: sin persistencia (ni campos ni pestaña). Cada montaje
  empieza en *App songs* con los campos vacíos.

## 2. API de Last.fm (consultada el 2026-12-27)

- **Solo se usa `track.scrobble`** — POST firmado (`api_sig`, `sk`), ya
  implementado en `lastfm.scrobble_batch`: `artist[i]`, `track[i]`,
  `timestamp[i]` obligatorios; `album[i]`, `duration[i]` opcionales; hasta 50
  por lote. `ignoredMessage` codes 3 (timestamp demasiado antiguo), 4
  (demasiado nuevo), 5 (límite diario); la cola ya los guarda como `ignored`
  con su texto.
- **La lectura de la API está ahora detrás de Last.fm Pro**: con la key actual
  (dueño sin Pro) `user.getRecentTracks` responde HTTP 403 `error 33: Pro
  Required — The owner of this API key must have an active Pro subscription to
  call this method`. Comprobado el 2026-12-27 con `user.getRecentTracks`,
  `user.getInfo`, `user.getTopTracks`, `track.getInfo` y `chart.getTopTracks`:
  todos 33. Los feeds y páginas públicas (`/user/<name>/recenttracks.rss`,
  `/user/<name>/library/tracks.rss`, `/user/<name>`) devuelven una página de
  challenge JS (3036 bytes), no datos parseables. Por eso la pestaña **Recent**
  lee el registro propio de la app (§3.2) y no el perfil remoto. Si algún día
  hay Pro, cambiar `recent_tracks` a `user.getRecentTracks` es un cambio
  pequeño y aislado (la respuesta `{ok, tracks:[{artist, track, album,
  played_at}]}` no cambia).

## 3. Backend

### 3.1 `db.py`

- `WIDGETS` += `{'key': 'scrobble', 'name': 'Last.fm Scrobbler'}` (al final).
- `mp3_references(conn)` → valores de ruta **tal como están guardados**:
  - `section_items`: `kind='song'` → `url`; `kind='audio'` → `url`;
    `kind='folder'` → `meta_json.songs[].path`.
  - `resources.url`.
  - `songbook_media.url`.
  El llamador resuelve con `lastfm.media_path` (`db.media_abs`) y deduplica por
  ruta absoluta.
- `lastfm_timestamp_taken(conn, ts)` → True si hay una fila `pending` o
  `needs_auth` con ese `started_at`.
- `lastfm_get_scrobble(conn, sid)` → fila (dict) o `None`.
- `lastfm_recent_sent(conn, limit=25)` → últimos `limit` scrobbles con
  `status='sent'` y `started_at>0`, orden `started_at DESC, rowid DESC`;
  devuelve `[{'artist', 'track', 'album', 'played_at'}]`.

### 3.2 `lastfm.py`

- `_DUR_CACHE` (dict por `(abspath, size, mtime_ns)`, como `_TAG_CACHE`, tope
  2000) + `_mp3_duration(path)` → `media_duration.duration_seconds(path)`.
- `mp3_candidates(conn)` → por cada referencia distinta: `validate_mp3` (existe,
  `.mp3`, ruta permitida), `read_mp3_tags` con artist/title/album no vacíos,
  duración ≥ `MIN_DURATION`. Devuelve
  `[{'path', 'artist', 'title', 'album', 'duration'}]` ordenado por
  `(artist, title)` casefold. La ruta que se devuelve es la relativa a `ROOT`
  (`db.media_store`).
  - **Medido en la BD real (solo lectura, 2026-12-27):** 261 referencias (260
    `section_items` —casi todas listados de carpetas—, 8 `resources`, 2
    `songbook_media`), 260 ficheros presentes, **11 elegibles** (todos de
    `Songs/Backing Tracks`).
- `recent_tracks(conn, limit=25)` → `db.lastfm_recent_sent(conn, limit)`, sin
  red: devuelve `{'ok': True, 'tracks': [{'artist', 'track', 'album',
  'played_at'}]}`. `limit` acotado a 1–50; defecto 25. (La lectura del perfil
  vía `user.getRecentTracks` queda descartada hoy por el `error 33` de §2.)
- `queue_manual_scrobble(conn, data)` → valida y encola:
  - `artist`, `title`: obligatorios, `strip()`, 1–200 caracteres; `album`
    opcional, ≤ 200; `duration` opcional, entero 0–86400; `path` opcional (solo
    informativo).
  - `started_at = int(time.time())`; mientras `db.lastfm_timestamp_taken(conn,
    ts)`: `ts += 1` (evita que dos filas del mismo lote compartan timestamp, que
    es lo que `_apply` usa para emparejar respuestas).
  - `id = 'manual-' + uuid4().hex`; `db.lastfm_enqueue_scrobble(conn, item)`.
  - Devuelve `{'queued': True, 'id', 'artist', 'track', 'album'}` o
    `{'queued': False, 'reason': 'missing_fields', 'missing': [...]}`.
- `scrobble_row(conn, sid)` → `{'id', 'status', 'last_error'}` o `None`.

### 3.3 `server.py` (bloque `/api/lastfm/*`)

| Ruta | Respuesta |
|---|---|
| `GET /api/lastfm/mp3s` | `{'ok': True, 'min_duration': 120, 'tracks': [...]}` (sin auth; 200 aunque vacío) |
| `GET /api/lastfm/recent?limit=25` | `{'ok': True, 'tracks': [...]}` (BD local, sin red; 200) |
| `POST /api/lastfm/scrobble-manual` | `{'queued': True, 'id': ...}` (200) o `{'queued': False, 'reason': ...}` (422) |
| `GET /api/lastfm/scrobble-status?id=` | `{'id', 'status', 'last_error'}` (200 / 404) |

- Tras encolar, `LASTFM_WORKER.wake()` cuando `queued` (igual que
  `/api/lastfm/scrobble`).
- Sin sesión, `mp3s`, `recent` y `scrobble-status` responden igual (los dos
  primeros leen la BD local); el POST encola y el worker no envía hasta que haya
  sesión.

## 4. Interfaz (parte central del plan)

### 4.1 Dónde se monta

- **Tools** (sitio principal): tile `.bd-tile.bd-tile-scrobble` dentro de
  `#toolsBody`, montado por `boards.js::mountWidget`. A ancho completo:
  `.bd-tile-scrobble { --bd-widget-max: 100%; }`. La tarjeta del panel lleva el
  `label` del item (p. ej. «Last.fm Scrobbler»).
- **Cualquier sección**: `sections.js::renderWidgetLi`, dentro de
  `.subfolder-content` (sidebar de 340 px → ~325 px útiles; `max-height: 380px`
  con scroll propio).
- Una sola instancia visible a la vez por panel (mapa `rendered`, como el resto
  de widgets).
- **Rejilla de tarjetas**: `.bd-grid` pasa de `minmax(190px, 1fr)` a
  `minmax(170px, 1fr)`: con 5 tarjetas en Tools no había sitio para la sexta, y
  a lo ancho habitual del board (≈1160 px de contenido) ahora caben 6 en una
  fila cuando el texto entra (Last.fm Scrobbler cabe sin elipsis); un nombre más
  largo mantiene su elipsis en vez de forzar salto.

### 4.2 Lenguaje visual

Sigue a **Song Info** (`.song-widget`): sin tarjeta ni borde propios; caja
`.scrobble-widget` con `display: flex; flex-direction: column; gap: 8px`. Solo
tokens de `css/tokens.css`: superficies (`--surface-sunk`, `--surface-field`,
`--wash`), líneas (`--line`, `--line-soft`, `--line-strong`), textos
(`--text-strong`, `--text-soft`, `--text-color`, `--muted`, `--muted-dim`),
radios (`--r-row`, `--r-card`), tamaños (`--fs-label`, `--fs-micro`,
`--fs-body`), acento de la sección `var(--sec-color, var(--accent))` y los
semánticos `--accent-green` / `#ff8888` (como `.song-msg.err`). Cero literales
neutros.

### 4.3 Esquema

```
 Tools ▸ Last.fm Scrobbler
 ┌───────────────────────────────────────────────────────────────┐
 │ [ App songs | Recent | Manual ]                               │  .scrobble-tabs (segmented)
 │ ┌───────────────────────────────────────────────────────────┐ │  .scrobble-pane
 │ │ [ Filter by artist or title…                            ] │ │  .scrobble-filter
 │ │ ┌───────────────────────────────────────────────────────┐ │ │
 │ │ │ Green Day — Basket Case                 3:02 · Dookie │ │ │  .scrobble-list (hundido)
 │ │ │ Lenny Kravitz — Are You Gonna Go…     3:35 · Are You… │ │ │  .scrobble-pick (fila = botón)
 │ │ └───────────────────────────────────────────────────────┘ │ │  max-height 132px, scroll
 │ └───────────────────────────────────────────────────────────┘ │
 │  Artist  [__________________________________________________] │  .scrobble-field
 │  Title   [__________________________________________________] │  (52px | 1fr)
 │  Album   [__________________________________________________] │
 │  [ Scrobble ]   Queued — sending to Last.fm…                  │  .scrobble-actions
 └───────────────────────────────────────────────────────────────┘
```

La pestaña **Recent** cambia el panel por filas con dos botones:

```
 │ │ Green Day — Basket Case ────────────────────── 15:03  [↻] │ │  .scrobble-row
 │ │   .scrobble-pick (rellena el formulario)        .scrobble-again (envía)
```

La pestaña **Manual** no muestra panel: se oculta (solo queda el formulario).
Las notas de «no configurado / no conectado / apagado» sustituyen todo el
cuerpo (`tabs`, panel, formulario y acciones dentro de `.scrobble-body`).

### 4.4 Estructura HTML (`widgets.js`, `SCROBBLE_HTML`)

```html
<div class="scrobble-widget">
  <div class="scrobble-note" hidden></div>
  <div class="scrobble-body">
    <div class="scrobble-tabs" role="tablist" aria-label="Scrobble source">
      <button type="button" class="scrobble-tab is-active" data-src="mp3" role="tab" aria-selected="true">App songs</button>
      <button type="button" class="scrobble-tab" data-src="recent" role="tab" aria-selected="false">Recent</button>
      <button type="button" class="scrobble-tab" data-src="manual" role="tab" aria-selected="false">Manual</button>
    </div>
    <div class="scrobble-pane" data-pane="mp3">
      <input type="text" class="scrobble-filter" placeholder="Filter by artist or title…" aria-label="Filter by artist or title" autocomplete="off">
      <div class="scrobble-list" role="listbox" aria-label="App songs"></div>
    </div>
    <div class="scrobble-pane" data-pane="recent" hidden>
      <div class="scrobble-list" role="listbox" aria-label="Recent scrobbles on Last.fm"></div>
    </div>
    <div class="scrobble-pane" data-pane="manual" hidden></div>
    <form class="scrobble-form" novalidate autocomplete="off">
      <label class="scrobble-field"><span class="scrobble-label">Artist</span><input type="text" class="scrobble-input sc-artist" maxlength="200"></label>
      <label class="scrobble-field"><span class="scrobble-label">Title</span><input type="text" class="scrobble-input sc-title" maxlength="200"></label>
      <label class="scrobble-field"><span class="scrobble-label">Album</span><input type="text" class="scrobble-input sc-album" maxlength="200"></label>
      <div class="scrobble-actions">
        <button type="submit" class="metro-btn scrobble-go">Scrobble</button>
        <span class="scrobble-msg" aria-live="polite"></span>
      </div>
    </form>
  </div>
</div>
```

- **Sin `id`** (clases y `<label>` envolvente): dos instancias a la vez (Tools y
  una sección) no chocan. Todo se busca con `content.querySelector`.
- Filas de lista generadas en JS, mismas clases:
  - MP3: `<button type="button" class="scrobble-pick"><span class="scrobble-name">…</span><span class="scrobble-meta">3:02 · Dookie</span></button>`.
  - Recent: `<div class="scrobble-row"><button type="button" class="scrobble-pick">…<span class="scrobble-meta">15:03</span></button><button type="button" class="metro-btn scrobble-again" title="Scrobble again" aria-label="Scrobble again — Artist — Track">[icon reset]</button></div>`.
  - Vacío: `<div class="scrobble-empty">…</div>`.

### 4.5 CSS: reglas de maquetación (lo que se mide)

| Clase | Reglas |
|---|---|
| `.scrobble-widget` | `display:flex; flex-direction:column; gap:8px; margin:0; background:none; border:0;` |
| `.scrobble-note` | `font-size:var(--fs-label); color:var(--muted);` · `[hidden]{display:none}` |
| `.scrobble-body` | `display:flex; flex-direction:column; gap:8px;` · `[hidden]{display:none}` |
| `.scrobble-tabs` | segmented como `.song-tools`: `display:inline-flex; align-self:flex-start; background:var(--wash); border:1px solid var(--line); border-radius:var(--r-row); overflow:hidden` |
| `.scrobble-tab` | `border:0; background:transparent; padding:7px 12px; font:inherit; font-size:var(--fs-label); font-weight:700; line-height:1; color:var(--text-soft); white-space:nowrap; cursor:pointer` · `+.scrobble-tab{border-left:1px solid var(--line)}` · `:hover{background:var(--line-soft); color:var(--text-strong)}` · `.is-active{background:var(--line-soft); color:var(--sec-color, var(--accent))}` |
| `.scrobble-pane` | `display:flex; flex-direction:column; gap:6px;` · `[hidden]{display:none}` |
| `.scrobble-filter`, `.scrobble-input` | como `.song-input`: `width:100%; box-sizing:border-box; background:var(--surface-field); color:var(--text-color); border:1px solid var(--line-strong); border-radius:var(--r-row); padding:7px 9px; font-size:var(--fs-body); font-family:inherit;` (altura ≈ 32 px, idéntica en los tres campos y el filtro) |
| `.scrobble-list` | `display:flex; flex-direction:column; gap:2px; padding:4px; background:var(--surface-sunk); border:1px solid var(--line); border-radius:var(--r-card); max-height:132px; overflow-y:auto; overflow-x:hidden;` |
| `.scrobble-pick` | `display:flex; align-items:baseline; justify-content:space-between; gap:10px; flex:1 1 auto; min-width:0; width:100%; padding:6px 8px; text-align:left; background:transparent; border:0; border-radius:var(--r-row); font:inherit; font-size:var(--fs-label); color:var(--text-soft); cursor:pointer;` · `:hover{background:var(--line); color:var(--text-strong)}` · `.is-selected{background:var(--line); color:var(--text-strong); box-shadow:inset 2px 0 0 var(--sec-color, var(--accent))}` |
| `.scrobble-name` | `flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;` |
| `.scrobble-meta` | `flex:0 0 auto; font-size:var(--fs-micro); color:var(--muted); white-space:nowrap; font-variant-numeric:tabular-nums;` |
| `.scrobble-row` | `display:flex; align-items:stretch; gap:2px;` (los dos botones salen de la misma altura) |
| `.scrobble-again` | `flex:0 0 auto; display:inline-flex; align-items:center; justify-content:center; padding:0 7px; line-height:0;` · `.ico{width:16px; height:16px}` |
| `.scrobble-empty` | `padding:4px 8px; font-size:var(--fs-label); color:var(--muted);` (como `.song-history-empty`) |
| `.scrobble-form` | `margin:0; display:flex; flex-direction:column; gap:6px;` |
| `.scrobble-field` | `display:grid; grid-template-columns:52px minmax(0,1fr); align-items:center; column-gap:8px;` |
| `.scrobble-label` | `text-align:left; font-size:var(--fs-label); color:var(--muted);` (52 px bastan para «Artist», «Title», «Album»; alineadas al ras del borde del widget) |
| `.scrobble-actions` | `display:flex; align-items:center; gap:10px;` |
| `.scrobble-go` | `.metro-btn` tal cual (misma altura que el «Search» de Song Info) |
| `.scrobble-msg` | `flex:1 1 auto; min-width:0; font-size:var(--fs-label); color:var(--muted); line-height:1.25;` · `.is-err{color:#ff8888}` · `.is-ok{color:var(--accent-green)}` |
| `.bd-tile-scrobble` | `--bd-widget-max: 100%;` (junto a los otros `.bd-tile-*`) |

Reglas de oro de la maquetación:

- **Todo en flujo normal**: flex en columna con `gap`. Sin `position: absolute`,
  sin `float`, sin alturas fijas en bloques con texto (solo `max-height` en las
  listas), sin márgenes negativos.
- **Alturas iguales**: los tres inputs y el filtro; los tres tabs; todas las
  filas de lista; en la fila de Recent, `pick` y `again` se estiran iguales
  (`align-items: stretch` en la fila).
- **Nada se desborda**: `min-width: 0` en todo hijo flexible; un nombre largo se
  corta con puntos suspensivos sin cambiar la altura de la fila.
- **Alineación**: etiquetas al ras del borde izquierdo del widget (columna de 52 px); inputs
  alineados a la izquierda entre sí; listas y formulario con el mismo ancho
  (el del cuerpo del widget).
- **Sin saltos**: `.scrobble-msg` vive en la misma fila que el botón, así que
  aparecer con texto no cambia la altura del widget; `.scrobble-note` y
  `.scrobble-body` alternan con `hidden` sin dejar huecos.
- **Foco visible**: no se toca `outline`; los inputs heredan el estilo global.

### 4.6 Textos (UI en inglés)

- Tabs: `App songs` · `Recent` · `Manual`.
- Formulario: labels `Artist`, `Title`, `Album`; botón `Scrobble`.
- Filtro: placeholder `Filter by artist or title…`.
- Botón de la fila: `title="Scrobble again"`,
  `aria-label="Scrobble again — <Artist> — <Track>"`.
- Meta de fila MP3: `m:ss · Album` (sin álbum, solo `m:ss`). Meta de fila
  Recent: `HH:MM` local en 24 h.
- Estados: `Loading…` · `No app songs with ID3 tags and 2:00+ yet.` ·
  `No recent scrobbles.` · `Could not load recent scrobbles: <detalle>` ·
  `Artist and title are required` · `Queued — sending to Last.fm…` ·
  `Scrobbled: <Artist> — <Track>` · el error de Last.fm tal cual llegue
  (`error 9: …`, `Timestamp was too old`) · `Still queued — it will be sent when
  Last.fm answers`.
- Notas: `Last.fm is not configured — Manager → Settings → Last.fm scrobbling.`
  · `Last.fm is not connected — press Connect in Manager → Settings.` ·
  `Scrobbling is off in the Manager — enable it in Settings.`

### 4.7 Comportamiento (`initScrobbleWidget`)

1. Al montar: `GET /api/lastfm/status` → si `!configured` / `!authenticated` /
   `!enabled` → nota visible y `.scrobble-body` `hidden`. Si ok → carga
   `GET /api/lastfm/mp3s` y `GET /api/lastfm/recent` (si `recent` falla, su
   panel muestra el error; el resto sigue usable). `Loading…` mientras.
2. Pestañas: `data-src` → muestra su `.scrobble-pane` (en `manual` no hay
   ninguno: todos ocultos), marca `.is-active` + `aria-selected`.
3. **App songs**: filtro en cliente por artist o title (`includes` casefold).
   Clic → rellena Artista/Título/Álbum, `.is-selected` en la fila,
   `sel = { path, duration }`.
4. **Recent**: clic en la fila → rellena igual (`sel = { path: '', duration: 0 }`);
   `↻` → envía esa fila directamente (sin tocar el formulario).
5. **Scrobble** (submit del form con `preventDefault()`; `Enter` en un input
   envía): valida `artist` y `title` no vacíos (si no, `.scrobble-msg` error y
   foco al primer campo vacío); si `sel` existe manda `duration` y `path`.
   Botón `disabled` mientras dura el envío. `POST /api/lastfm/scrobble-manual`
   → `{queued: True, id}` → `Queued — sending…`; sondea
   `GET /api/lastfm/scrobble-status?id=` a los 0,7 · 1,4 · 2,1 · 3 · 4 · 5,5 ·
   7 s:
   - `sent` → `Scrobbled: A — T` (ok) y recarga `recent` (la canción sale
     arriba: confirmación real);
   - `ignored` / `failed` / `needs_auth` → mensaje de error con `last_error`;
   - agotado el sondeo → `Still queued — …` (el worker sigue intentándolo).
6. Tras `sent` se conservan campos y selección: repetir es pulsar otra vez.

## 5. Archivos y versiones

- `db.py`: `WIDGETS` + `mp3_references` + `lastfm_timestamp_taken` +
  `lastfm_get_scrobble`.
- `lastfm.py`: `_mp3_duration`, `mp3_candidates`, `recent_tracks`,
  `queue_manual_scrobble`, `scrobble_row`.
- `server.py`: las 4 rutas del §3.3.
- `js/widgets.js`: `SCROBBLE_HTML`, `initScrobbleWidget`, export en
  `GPH.widgets` (`SCROBBLE_HTML`, `initScrobble`).
- `js/sections.js`: rama `it.url === 'scrobble'` en `renderWidgetLi` (HTML +
  `initScrobble`).
- `js/boards.js`: rama `key === 'scrobble'` en `mountWidget` (HTML +
  `initScrobble`).
- `js/managerSections.js`: `PANEL_WIDGETS` += `'scrobble'` (para que Tools lo
  ofrezca al añadir un item).
- `css/styles.css`: bloque nuevo «Widget Scrobble» + `.bd-tile-scrobble`.
- `index.html`: versiones `styles.css?v=348`, `widgets.js?v=39`,
  `sections.js?v=66`, `boards.js?v=43`.
- Al cerrar la rama: este doc pasa a `implemented-SCROBBLE_WIDGET_PLAN.md` con
  su línea de estado y versión (flujo `release.md`).

## 6. Verificación

### 6.1 Probe de maquetación (obligatorio)

Con el arnés de `verify-ui.md`: copia temporal de la BD + servidor en 8031
(`GPH_DB`), sin tocar el real ni enviar scrobbles de verdad.

- En la **copia** (solo copia) se inserta el item `widget` / `scrobble` con
  label `Last.fm Scrobbler` en la sección de Tools, para que el panel lo monte.
- Los pasos del probe sustituyen `window.fetch` para `/api/lastfm/*` por
  respuestas fijas (status ok; 11 MP3; 25 recientes; POST + status simulados):
  ninguna llamada real a Last.fm y medidas deterministas.
- Medidas que se devuelven y deben cumplirse (si no, corregir y volver a
  medir hasta que cuadren; se reportan las cifras):
  1. **Sin desbordes**: `scrollWidth <= clientWidth` (margen 1 px) en
     `.scrobble-widget`, `.scrobble-body`, cada `.scrobble-pane`, cada
     `.scrobble-list` y `.scrobble-form`.
  2. **Alturas**: los tres `.scrobble-input` iguales (Δ ≤ 0,5 px) e iguales al
     `.scrobble-filter` (± 1 px); los tres `.scrobble-tab` iguales; todas las
     filas `.scrobble-pick` iguales; en cada `.scrobble-row`, `pick` y `again`
     con la misma altura.
  3. **Alineación**: `left` de los tres inputs iguales (Δ ≤ 0,5 px) y a 60 px
     del borde del widget (columna de 52 + 8 de separación); `left` de las tres
     etiquetas igual al borde del widget; `left` y `right` de listas y
     formulario iguales.
  4. **Solapamientos**: ninguna pareja de controles visibles del widget
     (botones e inputs) se cruza (intersección de rects = 0). Ningún hijo se
     sale de su contenedor (top ≥ padre.top, bottom ≤ padre.bottom, izquierda y
     derecha dentro).
  5. **Huecos**: separación vertical entre bloques visible (tabs → panel →
     formulario → acciones) constante en ± 0,5 px; widget dentro del tile.
  6. **Texto largo**: un artista de 120 caracteres se queda en una línea (la
     fila no cambia de alto) y la lista no desborda en horizontal.
  7. **Estados**: listas vacías (texto `.scrobble-empty`, sin huecos raros) y
     nota de «not connected» (solo la nota, sin restos del cuerpo).
  8. **Dos sitios**: repetir en el tile de **Tools** y con el widget en una
     **sección** normal (sidebar, 340 px), a 1400×900 (`--width/--height`).
- Los pasos del probe van en `%TEMP%` y se borran al terminar; se para solo el
  servidor 8031 y se elimina `%TEMP%\gph-probe`. Nada de instrumentación en
  código de producción.

### 6.2 Endpoints (contra la copia temporal, sin efectos en Last.fm)

- `GET /api/lastfm/mp3s` con la BD real copiada → 11 `tracks` con las claves
  esperadas y ordenados.
- Copia con `lastfm_session_key` vacío (el worker no envía nada): `GET
  /api/lastfm/recent` → `ok: true` y 25 filas de `lastfm_scrobbles` (sin red) con
  `played_at`; `POST /api/lastfm/scrobble-manual` → fila nueva en
  `lastfm_scrobbles` (`id LIKE 'manual-%'`, `status='pending'`, `path=''`); `GET
  /api/lastfm/scrobble-status` → `pending`.
- Validaciones: `POST` sin `artist` → 422 `missing_fields`; dos POST en el mismo
  segundo → dos filas con `started_at` distinto; `limit=0` y `limit=999` →
  acotado; `scrobble-status` con id desconocido → 404.

### 6.3 Simulación completa (la ejecuta el agente antes de entregar)

Con el mismo montaje (copia + servidor 8031 + probe y `fetch` simulado) se
recorren los flujos de usuario de punta a punta y se reportan los resultados.
Esto **no** se le pasa al usuario como tarea: se entrega con ello ya hecho.

1. **Añadir y quitar**: `POST` del item widget `scrobble` en la sección de
   Tools (lo mismo que hace el Manager) → Tools monta la tarjeta «Last.fm
   Scrobbler»; borrar el item → Tools se reconstruye sin ella.
2. **App songs**: elegir una fila → los tres campos quedan rellenos con sus
   valores y la fila queda `.is-selected`; **Scrobble** → `POST` con `duration`
   y `path`; el sondeo simulado pasa a `sent` → mensaje `Scrobbled: …` y la
   lista de Recent se recarga.
3. **Recent**: clic en una fila → rellena los campos; `↻` → `POST` con los
   datos de esa fila (`duration` 0, `path` ''); mensaje ok.
4. **Manual**: escribir Artista, Título y Álbum → **Scrobble** → `POST`; y
   Artista vacío → mensaje de error y foco en el campo.
5. **Estados**: `authenticated: false` (simulado) → solo la nota, sin cuerpo;
   listas vacías → texto de vacío; `recent` con error → error en su panel y el
   resto usable; `Enter` en un campo envía el formulario.
6. **Maquetación**: las 8 medidas del §6.1 en Tools y en una sección, con los
   estados de arriba.
7. Se reportan medidas y resultados; si algo falla, se corrige y se repite la
   simulación antes de entregar.

### 6.4 Comprobación real del usuario (lo único que no se puede simular)

1. Tools → App songs → elegir una → **Scrobble** → aparece en el perfil real
   de Last.fm y arriba en Recent.
2. `↻` sobre una fila de Recent y un scrobble en Manual → llegan a Last.fm.
3. Con el Manager → Disconnect → el widget muestra la nota.
4. Aspecto: alineación, sin cortes ni solapes, en Tools y en una sección.

## 7. Riesgos y casos límite

- `_apply` empareja la respuesta de Last.fm con cada fila por `started_at`; dos
  filas del mismo lote con el mismo segundo se cruzarían → mitigado con
  `lastfm_timestamp_taken` (+1 s).
- `failed` no se reintenta (auditoría 2026-12-02): un fallo permanente queda a
  la vista como error en `.scrobble-msg`.
- Sin sesión o `lastfm_enabled = 0`: el widget lo dice y no deja pulsar; la cola
  existente no cambia.
- La pestaña **Recent** es el registro de la app (`lastfm_scrobbles` `sent`):
  incluye lo scrobbleado por el reproductor y por el widget; no lo que otros
  clientes hayan scrobbleado (la API de lectura es Pro-only, §2). Tope 25, sin
  paginar.
- El widget no llama a Last.fm: todo pasa por el servidor local (`recent` lee la
  BD; el worker es el único que habla con Last.fm).
- Escrituras en BD: solo `INSERT` en `lastfm_scrobbles` desde el POST (el worker
  hace sus `UPDATE` de siempre). Nada de otros datos del usuario.
- El tiempo de la lista de MP3: primera llamada lee ~260 ficheros (tags +
  cabecera); después, las cachés por `(ruta, tamaño, mtime)` la dejan en
  `stat`.

## 8. Fuera de alcance

- «Now playing» (`track.updateNowPlaying`).
- Selector de fecha/hora (solo «ahora»).
- Paginación del historial, buscar canciones en Last.fm, editar o borrar
  scrobbles.
- Escuchar desde el widget, cambios en el reproductor o en el scrobbler
  automático, estadísticas propias de scrobbleos.






