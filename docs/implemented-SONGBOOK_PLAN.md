# Songbook — Documento de diseño definitivo

> **Estado:** implementado (fases 1-7 completas en la rama `feature/songbook`).
> **Fecha del diseño:** 2026-11-14
> **Implementado:** 2026-11-30
> **Ámbito:** nueva funcionalidad Songbook de Guitar Practice Hub.
> **Documento independiente:** no requiere leer los planes anteriores para entenderlo.
>
> **Qué se ha construido** (detalle en §25):
> - Tablas `songbook_songs`, `songbook_media`, `songbook_sections`,
>   `songbook_practice_logs` y API `/api/songbook/*` (migración aditiva).
> - Pestaña **Songbook** en el Manager (`js/managerSongbook.js`).
> - Sección fija **Songbook** en la app (`js/songbook.js`) con tarjetas y
>   workspace (backing, estructura + timeline, chart, evaluación).
> - Reproductor compartido: la barra de siempre, con adapter en `players.js`.
> - Recurso `song` en ejercicios (`study` / `backing`) y FreqBlog en el Manager
>   (`js/songMeta.js`; la sección de práctica no lo usa).
>
> **Desviaciones y límites conocidos** (ver §25.3): sin selector de medio
> concreto por recurso, sin Bars, YouTube solo en preview y el scroll exacto del
> workspace no se restaura (sí la canción y la última sección resaltada).
>
> **Pruebas manuales:** `docs/SONGBOOK_MANUAL_TESTS.md`.

---

## 0. Decisiones cerradas

| Tema | Decisión |
|---|---|
| Tonalidad y capo | Guardar **dos tonalidades**: `key_concert` (lo que suena) y `key_shapes` (la tonalidad de los acordes escritos). `capo` es independiente. |
| Metrónomo / drums | **Reutilizar los widgets globales** `GPH.metronome` y `GPH.drumMachine`. No duplicar motores ni IDs. |
| Backing tracks | Varios backings por canción, con **uno principal configurable**. Los demás quedan disponibles para escuchar (lead/rhythm, referencias, etc.). |
| Canciones ocultas | Una canción oculta queda oculta **en todos los sitios**: lista principal, selector de recursos, búsquedas y accesos nuevos. |
| Evaluación | **Un log por día** por canción. Se muestra el último; al añadir uno nuevo se precarga la interfaz del último. Hay histórico. |
| Chord chart | Dos modos: **Lyrics** (acordes encima de la letra, nunca inline; con bloque global «Whole song» si tiene texto) y **Free**. Bars queda fuera de esta versión. |
| YouTube | Solo previsualización rápida. **A-B y seek por secciones descartados** para YouTube. El foco son los backings locales. |
| Sección principal | Sección fija y ancha en la página principal, como Practice Assistant o Theory. |
| Manager | Pestaña propia **Songbook**. |
| Visibilidad | La sección se activa/desactiva desde **Settings**, como las demás secciones fijas. |
| Nombres de BD | La tabla nueva se llamará `songbook_songs`, no `songs`, para no colisionar con el índice actual de archivos locales. |

### 0.1 Convención de idioma — obligatoria

**Toda la implementación debe estar en inglés:**

- **Interfaz de usuario:** labels, botones, menús, tabs, placeholders, tooltips,
  mensajes de error, estados vacíos, textos de ayuda y mensajes de confirmación.
- **Código:** nombres de variables, funciones, clases, módulos, endpoints,
  tablas, columnas, claves JSON y valores de configuración nuevos.
- **Comentarios:** todos los comentarios de código, docstrings y notas internas.
- **Mensajes del servidor/API:** errores y mensajes de diagnóstico.
- **Tests:** nombres de tests, descripciones y comentarios.
- **Commits:** mensajes en inglés, siguiendo la convención del repositorio.
- **Documentación de implementación:** los nuevos documentos técnicos de código
  deben escribirse en inglés.

La UI no debe introducir textos nuevos en español. Las únicas excepciones son
datos ya existentes suministrados por el usuario (nombres de canciones, notas,
secciones escritas por el usuario, etc.).

> Este documento de planificación puede permanecer en español; la aplicación,
> el código y sus comentarios deben implementarse en inglés.

---

## 1. Objetivo

El Songbook es una unidad de trabajo centrada en canciones, paralela a las
rutinas y ejercicios.

Debe permitir:

1. Crear y editar canciones.
2. Guardar metadatos musicales y de práctica.
3. Asociar varios medios locales/externos y elegir un backing principal.
4. Escribir un chord chart con acordes encima de la letra o texto libre.
5. Definir una estructura de secciones con tiempos y solapamientos.
6. Escuchar el backing local y saltar a secciones.
7. Hacer A-B sobre secciones en audio local.
8. Reutilizar metrónomo y drum machine existentes.
9. Registrar una evaluación diaria y consultar el histórico.
10. Ocultar canciones de todas las vistas.
11. Abrir una canción como recurso de un ejercicio, en modo estudio o solo backing.

### Fuera de alcance en esta versión

- A-B o seek por secciones en YouTube.
- Editor visual por compases (`Bars`).
- Sincronización en la nube o multiusuario.
- Subida de archivos al servidor; se usan rutas locales y URLs existentes.
- Análisis de audio propio; el único servicio externo es FreqBlog.
- Edición de tablaturas o notación musical.

---

## 2. Relación con la app actual

### 2.1 Secciones fijas

La app tiene dos secciones fijas controladas por ajustes:

- `assistant_enabled` → `.practice-assistant-section` (visible por defecto;
  `js/main.js::loadAssistantPref()` la oculta cuando el ajuste es `'0'`).
- `fretboard_enabled` → `#fretboardSection` (`js/main.js::loadFretboardFixed()`);
  el nodo nace con `style="display:none"` para no parpadear.
- Los valores por defecto viven en `js/settings.js` (`DEFAULTS`), no en la BD.
- El Manager los edita en la vista **Settings** (`#viewAbout`):
  `js/manager.js::loadAssistantSettings()`/`bindAssistantSettings()` con los
  checkboxes `assistantEnabled` y `audioCloseOnChange`, y
  `loadFretboardSettings()`/`bindFretboardSettings()` con `fbEnabled`/`fbFrets`.
- Los cambios se propagan entre pestañas con `BroadcastChannel('gph')`; al
  recibir el mensaje, `initApp()` vuelve a llamar a `loadFretboardFixed()` y
  `loadAssistantPref()`.

El Songbook seguirá el mismo patrón:

```text
settings.songbook_enabled = '1' | '0'      // default '1' en js/settings.js
```

- `js/main.js::loadSongbookPref()`: muestra/oculta `#songbookSection` y, si está
  activa, inicializa `GPH.songbook`.
- Checkbox `songbookEnabled` en `#viewAbout` con
  `putSetting('songbook_enabled', '1' | '0')`.
- La sección se muestra u oculta **sin borrar datos**.
- El nodo fijo va en `index.html` dentro de `.layout-left`, **después de
  `#fretboardSection`**. Esa columna mide 1200 px en escritorio y
  `.grid-layout` es `display:block` en el caso base, así que la sección ocupa el
  ancho de la columna sin `grid-column` (la regla `span 2` de
  `.practice-assistant-section` es herencia del layout antiguo).

### 2.2 Manager

Pestañas actuales (`manager.html`, ids `tabRoutines`, `tabExercises`,
`tabSections`, `tabGuitars`, `tabHistory`, `tabAbout` — esta última rotulada
«Settings»):

```text
Routines | Exercises | Sections | Guitars | History | Settings
```

Se añadirá:

```text
Routines | Exercises | Sections | Songbook | Guitars | History | Settings
```

- Botón `#tabSongbook` + vista `#viewSongbook` (con `class="mgr view-hidden"`).
- `js/managerSections.js::showView(which)` ya hace el patrón:
  `viewSongbook.classList.toggle('view-hidden', which !== 'songbook')`,
  `tabSongbook.classList.toggle('active', …)` y
  `if (which === 'songbook' && GPH.songbookManager) GPH.songbookManager.show();`
- El binding del clic está en el mismo fichero (`tabRoutines`, `tabSections`,
  `tabGuitars`, … alrededor de la línea 767): añadir `tabSongbook` igual.
- La lógica va en un módulo separado, `js/managerSongbook.js`, que expone
  `GPH.songbookManager = { init, show, reload }` como `GPH.history`,
  `GPH.exercises` o `GPH.guitarsManager`; no se sobrecarga `js/manager.js`.
- `showView` exige que existan `#viewRoutines` y `#viewSections` (hace `return`
  si faltan), así que la vista nueva no cambia esa condición.

### 2.3 Tabla `songs` existente

**No reutilizar `songs`.** En `db.py` ya existe:

```text
song_folders
songs
```

Ese `songs` representa archivos locales indexados por carpeta y se usa para los
recursos de audio/song de las secciones. El Songbook es otra cosa.

Las tablas nuevas usarán el prefijo `songbook_`.

### 2.4 Recursos de ejercicios (modelo actual, normalizado)

Los recursos **no** viven en un `resources_json` del ejercicio. Desde el refactor
de slots se guardan normalizados y compartidos:

```text
resources(id, kind, url, bpm, label, cfg, created_at)
catalog_exercise_resources(catalog_exercise_id, resource_id, position)
```

- `db.py::_clean_resources(arr)` sanea el payload de la API y deja solo
  `kind`, `url`, `bpm`, `label` y `cfg`: **cualquier clave desconocida se
  descarta**.
- `db.py::_clean_cfg(cfg)` acepta `cfg` plano: claves de ≤16 caracteres y
  valores booleanos, numéricos o strings de ≤24 (lo demás se cae).
- `db.py::set_exercise_resources(conn, cid, resources)` reemplaza la lista y
  **comparte filas**: reutiliza un `resources` idéntico en
  `kind+url+bpm+label+cfg` y limpia los huérfanos con `drop_orphan_resources`.
- `db.py::_resource_rows(conn, cids)` devuelve
  `{catalog_exercise_id: [{id, kind, url, bpm, label, cfg}]}` en una consulta, y
  `db.py::_with_labels(resources, labels, short_labels)` refresca `label`
  (con prefijo de sección) y `label_short` desde las secciones vivas, por URL.
- `db.py::_exercise_payload(...)` añade `recursos` (y las claves legacy).
- `js/manager.js::buildResources(sections)` construye el catálogo del selector y
  `createResourcePicker(items, initialValue, opts)` lo pinta (buscable).
- `js/practiceAssistant.js::resourcesOf(ex)` lee `ex.recursos` (o las claves
  legacy) y `applyExerciseResource(ex)` los aplica al pulsar Play, con
  `audioUsed`: **un solo audio/YouTube a la vez**.

El recurso de canción encaja aquí **sin cambiar el esquema**:

- `kind = 'song'`, `url = 'songbook:<id>'` (identidad estable y resoluble en
  `_with_labels`), `bpm = 0`, `label = '<Title> — <Artist>'`.
- `cfg = { "song_id": <id>, "mode": "study" | "backing", "media_id": <id>? }`
  (`media_id` ausente = usar el primary actual; `_clean_cfg` lo mantiene porque es
  numérico).
- La etiqueta viva se obtiene añadiendo un mapa `songbook:<id>` → título+artista
  junto a los `labels`/`short_labels` que ya se construyen para las secciones.
- `drop_orphan_resources` sigue funcionando: la fila se borra cuando ningún
  ejercicio la referencia.
- Consecuencia útil del índice de `resources`: dos ejercicios con la misma
  canción y el mismo modo comparten fila; distinto `mode`/`media_id` → filas
  distintas.

### 2.5 Reproductores

- Audio local: `<audio id="audioPlayer">` + barra flotante con **seek**,
  **loop** (se activa solo en pistas de menos de `SHORT_TRACK_SECONDS`) y
  **A-B** ya implementado (`abEnabled`, `markA`/`markB`, `startABLoop`,
  `stopABLoop`; al activar A-B se apaga `player.loop` y al limpiarlo se
  restaura `loopBeforeAB`).
- `js/players.js` expone solo
  `{ playAudio, openYouTube, closeYouTube, getYouTubeId, closeAudio, setContext }`.
  **No hay API pública** para cargar un medio, hacer seek ni fijar el rango A-B:
  el Songbook necesita un adapter (dentro de `players.js` o en
  `js/songPlayer.js`) que maneje **el mismo** `<audio>` y la **misma barra**.
- `setContext({ session_id, item_position, catalog_exercise_id })` atribuye lo
  que suena a la sesión de rutina; el Songbook llamará con el contexto actual o
  `null` fuera de sesión. Lo reproducido se registra como cualquier audio
  (`/api/media/plays`) y pasa por el scrobbler (ver §24).
- YouTube usa un iframe con `?autoplay=1`; no usa la IFrame Player API y el
  modal es solo de previsualización.

### 2.6 Widgets

- `GPH.metronome`: BPM, firma, patrón, `getConfig`, `applyConfig`, `updateBpm`.
- `GPH.drumMachine`: BPM, firma, preset, rejilla, swing, `getConfig`, `applyConfig`,
  `updateDrumBpm`.
- Son **singletons** ligados a IDs de DOM. No se pueden duplicar sin refactorizar.
- El Songbook reutilizará estos widgets, no creará copias.

### 2.7 FreqBlog

Ya implementado:

```text
GET /api/song/search?q=...
GET /api/song/info?track=...&artist=...&isrc=...
GET /api/song/key-check
```

- API key en `settings.freqblog_api_key`.
- Caché en `song_info_cache`.
- `server.py::_song_payload()` devuelve BPM, BPM exacto, BPM alternativo, Key,
  confianza, Camelot y datos del track.
- El Songbook usará estos endpoints para el botón de relleno de metadatos.

### 2.8 Diálogo de archivos

Se reutilizarán:

```text
POST /api/dialog/file
POST /api/dialog/folder
GET  /api/media?path=...
```

`/api/dialog/file` devuelve también ID3 de MP3 (artist/title/album), útil para
precargar título/artista.

---

## 3. Modelo de dominio

```text
Songbook
  └── Song
        ├── Media[]          (backing principal + referencias)
        ├── Sections[]       (estructura y tiempos)
        ├── Chord chart      (por sección o libre)
        ├── Tool configs     (metronome / drums)
        └── Practice logs[]  (uno por día)
```

La canción es independiente de las rutinas. Una rutina solo guarda una
**referencia** a la canción o a su backing.

### 3.1 Estados

```text
learning
polishing
performance_ready
```

`hidden` es un booleano independiente; una canción puede estar
`performance_ready` y oculta, o `learning` y visible.

- Etiquetas en la UI: `learning` → «Learning», `polishing` → «Polishing»,
  `performance_ready` → «Ready». La BD conserva los valores técnicos.

### 3.2 Tonalidad y capo

La UI debe mostrar y guardar por separado:

```text
Key (concert):  A
Key (shapes):   G
Capo:           2
```

Las notas musicales que suenan son A; los acordes escritos están en G y se
tocan con capo 2. Nunca se debe deducir una de la otra sin mostrarlo.

Si el usuario no usa capo, `key_concert` y `key_shapes` pueden coincidir.

### 3.3 Backings

- `role = 'backing'`: pista que se puede reproducir como backing.
- `role = 'reference'`: audio/vídeo de referencia, no necesariamente backing.
- `role = 'chart'`: PDF, imagen u otro documento.
- `role = 'other'`.
- Solo un backing puede tener `is_primary = 1`.
- Puede haber varios backings; la UI permite cambiar el principal.
- Si se elimina el principal: se **promociona el primero por `position`** de los
  que queden; si no queda ninguno, la canción se queda sin primary y la UI avisa
  (no bloquea guardar).

### 3.4 Secciones

- Son **ocurrencias**, no plantillas.
- Puede haber `Chorus 1` y `Chorus 2`.
- `start_seconds` y `end_seconds` pueden ser `NULL`.
- Si ambos existen: `end_seconds > start_seconds`.
- Se permiten solapamientos.
- Si no hay tiempos, la sección sigue sirviendo para el chart y la navegación.

### 3.5 Chord chart

Dos modos:

- `lyrics`: pares de línea de acordes + línea de letra, con los acordes **encima**
  de la letra. No se admiten acordes inline en esta versión.
- `free`: texto libre, sin interpretación musical automática.

Las secciones pueden tener su propio bloque de chart. En modo `free` se puede
usar el chart global de la canción.

### 3.6 Evaluación

- Una fila por canción y día (`UNIQUE(song_id, practiced_on)`).
- El último log se muestra por defecto.
- `Add log` abre el formulario con los valores del último log como valores
  iniciales y la fecha de hoy.
- Si ya existe un log para hoy, se edita en lugar de crear un duplicado.
- El histórico se conserva.

---

## 4. Esquema SQLite

Añadir en `db.py` dentro de `SCHEMA`. Es una migración **aditiva**: no se toca
ninguna tabla existente.

### 4.1 `songbook_songs`

```sql
CREATE TABLE IF NOT EXISTS songbook_songs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL DEFAULT '',
    artist TEXT NOT NULL DEFAULT '',
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'learning'
        CHECK (status IN ('learning', 'polishing', 'performance_ready')),
    hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
    bpm INTEGER NOT NULL DEFAULT 0,
    bpm_exact REAL,
    bpm_alt INTEGER,
    bpm_target INTEGER NOT NULL DEFAULT 0,
    bpm_current INTEGER NOT NULL DEFAULT 0,
    key_concert TEXT NOT NULL DEFAULT '',
    key_shapes TEXT NOT NULL DEFAULT '',
    capo INTEGER NOT NULL DEFAULT 0,
    tuning TEXT NOT NULL DEFAULT 'Standard',
    time_signature TEXT NOT NULL DEFAULT '4/4',
    difficulty INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    chart_mode TEXT NOT NULL DEFAULT 'lyrics'
        CHECK (chart_mode IN ('lyrics', 'free')),
    chart_text TEXT NOT NULL DEFAULT '',
    metronome_cfg_json TEXT NOT NULL DEFAULT '',
    drums_cfg_json TEXT NOT NULL DEFAULT '',
    metadata_source TEXT NOT NULL DEFAULT '',
    metadata_confidence REAL,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);
```

- `chart_text` es el bloque global para `free` y el fallback de la canción.
- En `lyrics`, el contenido principal vive en `songbook_sections.chart_text`.
- `bpm_current` se actualiza al guardar un log con `bpm_achieved`; el log sigue
  siendo la fuente de verdad histórica.
- `last_practiced` y `practice_count` no se almacenan: se calculan desde
  `songbook_practice_logs` para no quedar desincronizados.

### 4.2 `songbook_media`

```sql
CREATE TABLE IF NOT EXISTS songbook_media (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id INTEGER NOT NULL REFERENCES songbook_songs(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'audio'
        CHECK (kind IN ('audio', 'youtube', 'external', 'file')),
    role TEXT NOT NULL DEFAULT 'backing'
        CHECK (role IN ('backing', 'reference', 'chart', 'other')),
    url TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
    position INTEGER NOT NULL DEFAULT 0,
    meta_json TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_songbook_media_song
    ON songbook_media(song_id, position, id);

CREATE UNIQUE INDEX IF NOT EXISTS ux_songbook_media_primary
    ON songbook_media(song_id)
    WHERE role = 'backing' AND is_primary = 1;
```

- `url` guarda la URL reproducible (`/api/media?path=...`, YouTube o URL externa).
- `kind='file'` se usa para documentos, no para audio.
- El índice único garantiza un solo backing principal por canción.
- Varios `role='backing'` son válidos; exactamente uno debe ser primary.
- `meta_json` queda reservado y vacío por defecto; solo se usa para apoyos si se
  guardan (ID3 `{artist,title}` o `{"yt": "<id>"}`).

### 4.3 `songbook_sections`

```sql
CREATE TABLE IF NOT EXISTS songbook_sections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id INTEGER NOT NULL REFERENCES songbook_songs(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'custom'
        CHECK (kind IN ('intro', 'verse', 'chorus', 'solo',
                        'bridge', 'outro', 'custom')),
    position INTEGER NOT NULL DEFAULT 0,
    start_seconds REAL,
    end_seconds REAL,
    color TEXT NOT NULL DEFAULT '',
    chart_text TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    CHECK (start_seconds IS NULL OR start_seconds >= 0),
    CHECK (end_seconds IS NULL OR end_seconds > start_seconds)
);

CREATE INDEX IF NOT EXISTS idx_songbook_sections_song
    ON songbook_sections(song_id, position, id);
```

- Los solapamientos son válidos; no hay constraint de no-solape.
- `end_seconds > start_seconds` solo se valida cuando ambos existen.
- `chart_text` es el bloque de esa sección en modo `lyrics`.

### 4.4 `songbook_practice_logs`

```sql
CREATE TABLE IF NOT EXISTS songbook_practice_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id INTEGER NOT NULL REFERENCES songbook_songs(id) ON DELETE CASCADE,
    practiced_on TEXT NOT NULL,
    bpm_achieved INTEGER NOT NULL DEFAULT 0,
    feel_score INTEGER NOT NULL DEFAULT 0 CHECK (feel_score BETWEEN 0 AND 5),
    difficulty_score INTEGER NOT NULL DEFAULT 0
        CHECK (difficulty_score BETWEEN 0 AND 5),
    sections_json TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    session_id INTEGER,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    UNIQUE(song_id, practiced_on)
);

CREATE INDEX IF NOT EXISTS idx_songbook_logs_song_date
    ON songbook_practice_logs(song_id, practiced_on DESC);
```

- `practiced_on` en formato `YYYY-MM-DD`.
- `0` en `feel_score`/`difficulty_score` significa “sin puntuar”.
- `sections_json` guarda snapshots `{ "id": 4, "name": "Chorus" }` (ver §14.2).
- `session_id` es opcional, para enlazar con una sesión de rutina.

### 4.5 Ajuste de visibilidad

No hace falta tabla nueva. Usar la tabla `settings` existente:

```text
songbook_enabled = '1' | '0'
```

Valor por defecto: `'1'`.

---

## 5. API

Todas las rutas nuevas viven bajo `/api/songbook`. Mantener el estilo actual:
JSON, `Content-Type: application/json`, errores con `{ "error": "..." }`.

### 5.1 Listado

```text
GET /api/songbook/songs?include_hidden=0&status=&q=
```

Respuesta resumida:

```json
{
  "songs": [
    {
      "id": 1,
      "title": "Everlong",
      "artist": "Foo Fighters",
      "duration_seconds": 250,
      "status": "learning",
      "hidden": false,
      "bpm": 158,
      "bpm_target": 170,
      "bpm_current": 158,
      "key_concert": "D",
      "key_shapes": "D",
      "capo": 0,
      "tuning": "Standard",
      "primary_media": {
        "id": 4,
        "kind": "audio",
        "label": "Everlong.mp3"
      },
      "last_practiced_on": "2026-11-14",
      "practice_count": 12
    }
  ]
}
```

- Por defecto `include_hidden=0`.
- El Manager puede pedir `include_hidden=1`.
- `q` busca en título y artista.

### 5.2 Detalle

```text
GET /api/songbook/songs/:id
```

```json
{
  "song": {
    "id": 1,
    "title": "Everlong",
    "artist": "Foo Fighters",
    "duration_seconds": 250,
    "status": "learning",
    "hidden": false,
    "bpm": 158,
    "bpm_exact": 158.2,
    "bpm_alt": 79,
    "bpm_target": 170,
    "bpm_current": 158,
    "key_concert": "D",
    "key_shapes": "D",
    "capo": 0,
    "tuning": "Standard",
    "time_signature": "4/4",
    "difficulty": 3,
    "notes": "",
    "chart_mode": "lyrics",
    "chart_text": "",
    "metadata_source": "freqblog",
    "metadata_confidence": 0.91
  },
  "media": [],
  "sections": [],
  "latest_log": {},
  "logs": []
}
```

- `logs` puede limitarse a los últimos 50.
- El Manager usa el detalle completo.
- La app principal puede cargar primero el listado y luego el detalle al abrir una canción.

### 5.3 Crear y actualizar

```text
POST /api/songbook/songs
PUT  /api/songbook/songs/:id
```

Payload de escritura:

```json
{
  "title": "Everlong",
  "artist": "Foo Fighters",
  "duration_seconds": 250,
  "status": "learning",
  "hidden": false,
  "bpm": 158,
  "bpm_target": 170,
  "key_concert": "D",
  "key_shapes": "D",
  "capo": 0,
  "tuning": "Standard",
  "difficulty": 3,
  "notes": "",
  "chart_mode": "lyrics",
  "chart_text": "",
  "metronome_cfg": { "sig": "4/4", "pattern": "2", "accent": true },
  "drums_cfg": { "sig": "4/4", "style": "rock", "res": 8, "swing": false },
  "media": [],
  "sections": []
}
```

- El servidor valida y sanea en una transacción.
- Un PUT con `media`/`sections` reemplaza esas colecciones de forma completa;
  es válido para el tamaño de datos de esta app.
- No cambiar el esquema de recursos (`resources` / `catalog_exercise_resources`):
  el recurso de canción viaja en `cfg` (ver §2.4 y §6.2).

### 5.4 Visibilidad y borrado

```text
POST   /api/songbook/songs/:id/visibility   { "hidden": true }
DELETE /api/songbook/songs/:id
```

- Ocultar es reversible.
- Borrar es definitivo y elimina medios, secciones y logs por cascada.
- El Manager debe pedir confirmación y avisar de recursos de ejercicios que
  apunten a esa canción.

### 5.5 Evaluación

```text
GET  /api/songbook/songs/:id/logs?limit=50
POST /api/songbook/songs/:id/logs
```

Payload:

```json
{
  "practiced_on": "2026-11-14",
  "bpm_achieved": 158,
  "feel_score": 4,
  "difficulty_score": 3,
  "sections": [4, 7],
  "notes": "Chorus solid; solo needs a slower pass.",
  "session_id": null
}
```

- `POST` hace **upsert por `(song_id, practiced_on)`**.
- Si ya existe un log de ese día, se actualiza.
- Al guardar, actualizar `songbook_songs.bpm_current` con `bpm_achieved` si es > 0.
- Devuelve el log guardado y el resumen actualizado.

### 5.6 Medios y ficheros

- Los archivos locales se eligen con `POST /api/dialog/file`.
- Se guarda la URL resultante `/api/media?path=...` y el label.
- YouTube se guarda como URL y la app extrae el ID con `GPH.players.getYouTubeId`.
- Los documentos usan `kind='file'`/`role='chart'`.
- Rutas locales: validar siempre con la allow-list existente (`_is_media_allowed`).

---

## 6. Recurso de canción en un ejercicio

### 6.1 Un solo recurso por canción

No crear dos entradas por canción en el desplegable. Crear una sola entrada:

```text
Song: Everlong — Foo Fighters
```

y mostrar, al seleccionarla, un selector de modo:

```text
[ Open for study ]  [ Backing only ]
```

Esto evita duplicar la lista y mantiene el buscador útil.

### 6.2 Payload guardado (dentro del modelo `resources`)

La tabla `resources` no tiene columnas para la canción: lo específico viaja en
`cfg` (ver §2.4).

```json
{
  "kind": "song",
  "url": "songbook:1",
  "bpm": 0,
  "label": "Everlong — Foo Fighters",
  "cfg": { "song_id": 1, "mode": "study", "media_id": 4 }
}
```

- `cfg.song_id` y `cfg.mode` son obligatorios; `cfg.media_id` se **omite** cuando
  se quiere el primary actual (así varios ejercicios comparten la misma fila de
  `resources`).
- `_clean_cfg` deja pasar los tres: `song_id`/`media_id` numéricos y `mode` como
  string corto.
- `label` es una foto al guardar; la etiqueta viva la pone `_with_labels`.

Modos:

- `study`: abre el workspace de la canción.
- `backing`: carga el primary (o el `media_id` fijado) sin abrir el workspace.

### 6.3 Cambios obligatorios

En `db.py`:

- `_clean_resources()` **no cambia**: ya conserva `cfg` y `_clean_cfg` deja pasar
  `song_id`/`mode`/`media_id`.
- `set_exercise_resources()` (y `create_catalog_exercise`/`update_catalog_exercise`):
  validar que `cfg.song_id` existe y **rechazar canciones ocultas** al guardar un
  recurso nuevo (los ya guardados se conservan, ver §6.4).
- `_resource_labels(conn)`: añadir al map `full`/`short` las entradas
  `songbook:<id>` → `"<Title> — <Artist>"` (una consulta a `songbook_songs`).
  `_with_labels()` no cambia: trabaja por URL.
- `_resource_rows()` / `_exercise_payload()` tampoco cambian: `cfg` ya viaja en
  `recursos`.

En `js/manager.js`:

- `buildResources(sections)` (el catálogo del picker) añade las canciones
  visibles como `{ kind: 'song', url: 'songbook:<id>', label: '<Title> — <Artist>' }`.
  Cuidado: el `kind: 'song'` de los **ítems de sección** (archivos locales) se
  sigue traduciendo a `kind: 'audio'`; esa rama no se toca.
- `createResourceEditor()` / `collectResources()`: hoy solo emiten `cfg` para
  metronome/drums, así que una canción **perdería** `song_id`/`mode`/`media_id`
  al guardar. Hay que:
  - mostrar un selector `study | backing` (y, opcionalmente, un selector de medio
    cuando `mode = 'backing'`) al elegir una canción;
  - emitir `item.cfg = { song_id, mode, media_id? }` en `collectResources()`;
  - mantener el resto del comportamiento (`line._resCfg` ya conserva lo demás).
- Las canciones ocultas no entran en el catálogo del picker.

En `js/managerExercises.js`:

- Sin cambios: el editor es el compartido (`GPH.mgr.createResourceEditor`) y se
  guarda con `PUT /api/catalog/:id { resources }`.

En `js/practiceAssistant.js`:

- Nuevo caso `kind === 'song'` en `applyExerciseResource()`.
- `study`: revelar la sección Songbook y abrir la canción (expand + scroll).
- `backing`: cargar el primary (o `cfg.media_id`) sin abrir el workspace.
- Respetar `audioUsed` (un solo audio/YouTube a la vez) y
  `stopCurrentExerciseResource()`.

### 6.4 Canciones ocultas y recursos existentes

- No aparecen en el picker.
- Si un ejercicio ya apunta a una canción que se ha ocultado:
  - el recurso se conserva;
  - al intentar abrirlo, mostrar un aviso “Song hidden” y no abrir la canción;
  - el Manager debe marcarlo como recurso no disponible.
- Esto evita que una canción oculta se pueda configurar de nuevo y que el
  ejercicio falle silenciosamente.
- La comprobación se hace al aplicar el recurso: `GET /api/songbook/songs/:id`
  devuelve 404 o `hidden: true` → aviso y no se abre. `_resource_labels` deja el
  `label` guardado como respaldo cuando la canción ya no resuelve.

### 6.5 Cambio de backing

- `media_id` fija una versión concreta si el usuario la eligió.
- Si no se fija, se resuelve el primary actual al abrir.
- Si el medio fijado se elimina, mostrar aviso y ofrecer el primary actual.

---

## 7. UI del Manager

### 7.1 Pestaña y vista

Añadir en `manager.html`:

```text
#tabSongbook      <button id="tabSongbook" class="tab">Songbook</button>
#viewSongbook     <div class="mgr view-hidden" id="viewSongbook">…</div>
```

- `js/managerSections.js::showView('songbook')`: `viewSongbook` en
  `view-hidden` como las demás, `tabSongbook` en `active`, y
  `if (GPH.songbookManager) GPH.songbookManager.show()`.
- Añadir el binding del clic junto a los demás (mismo fichero, ~línea 767) y
  registrar el script `js/managerSongbook.js` en `manager.html` después de
  `managerSections.js`.
- `js/managerSongbook.js` expone `GPH.songbookManager = { init, show, reload }`,
  como `GPH.history` o `GPH.exercises`; su `init()` se llama desde el arranque
  del Manager. No se sobrecarga `js/manager.js`.

### 7.2 Layout

```text
┌ Songbook Manager ───────────────────────────────────────────────┐
│ [Search songs] [All] [Learning] [Polishing] [Ready] [☐ Hidden] │
│ [+ New song]                                                    │
├──────────────────────┬──────────────────────────────────────────┤
│ Song list            │ Editor                                   │
│ Everlong             │ [Details][Media][Structure][Chart][Tools]│
│ Black Hole Sun       │ [Evaluation]                             │
│ Clavado en un Bar    │                                          │
└──────────────────────┴──────────────────────────────────────────┘
```

- Lista izquierda con búsqueda y filtros.
- `Show hidden` solo en Manager.
- Editor a la derecha.
- Estado `dirty` con el patrón actual del Manager (`setDirty`).
- Guardado con un único `PUT /api/songbook/songs/:id`.
- Botón `Hide`/`Unhide`.
- Borrado con confirmación.

### 7.3 Secciones del editor

#### Details

- Title
- Artist
- Duration (minutes:seconds)
- Status
- Difficulty (0–5)
- Notes

#### Theory / Metadata

- BPM
- BPM target
- Key (concert)
- Key (shapes)
- Capo
- Tuning
- Time signature
- `Fill from FreqBlog`
- Source/confidence indicator
- Aclaración visual de `Concert` vs `Shapes`

#### Media

Tabla/lista editable:

```text
[Kind] [Role] [Label] [URL/path] [Primary] [Delete]
```

- `Choose local file` → `/api/dialog/file`.
- `Add YouTube` → input URL.
- `Add external` → input URL.
- `Role: backing/reference/chart/other`.
- Solo un `is_primary` por canción; radio button.
- Al marcar otro primary, desmarcar el anterior en la UI.
- Mostrar el ID3 title/artist al elegir MP3.
- Un backing sin URL no se puede guardar como primary.

#### Structure

- Añadir sección.
- Nombre.
- Tipo (`intro/verse/chorus/solo/bridge/outro/custom`).
- Start/End (`mm:ss` o segundos).
- Color.
- Notas.
- Mover arriba/abajo.
- Validar `end > start`.
- Avisar, no bloquear, de solapamientos.
- Secciones sin tiempos permitidas.

#### Chart

- Selector de modo `Lyrics / Free`.
- En `Lyrics`, textarea «Whole song» (el chart global) **y** selector de sección
  con su editor de bloque.
- En `Free`, un único textarea global.
- Preview en vivo.
- No implementar `Bars`.
- Aviso de que en `lyrics` se espera una línea de acordes sobre una línea de letra.

#### Tools

- Metrónomo: BPM, sig, pattern, accent; botones de test si los widgets están montados.
- Drum machine: BPM, sig, style, grid, swing.
- Guardar `cfg` en `metronome_cfg_json` y `drums_cfg_json`.
- No duplicar motores; solo configuración persistida.
- Los controles del Manager no necesitan reproducir audio; solo editar configuración
  y, si los widgets están presentes, ofrecer “Apply”.

#### Evaluation

- Mostrar último log por defecto.
- Botón `+ Add log`.
- El formulario se precarga con los valores del último log.
- Fecha de hoy.
- BPM achieved.
- Feel (1–5).
- Difficulty (1–5).
- Sections practiced.
- Notes.
- Guardar (upsert).
- Histórico debajo en orden descendente.

---

## 8. App principal: sección Songbook

### 8.1 Markup fijo

Añadir la sección fija en `index.html`, **dentro de `.layout-left` y después de
`#fretboardSection`**:

```html
<div class="section-card songbook-section" id="songbookSection" style="display:none">
    <h2>Songbook</h2>
    <div class="songbook-body" id="songbookBody"></div>
</div>
```

- Ocupa el ancho de `.layout-left` (1200 px en escritorio); no necesita
  `grid-column` (ver §2.1).
- Nace con `style="display:none"` como `#fretboardSection` y lo muestra
  `loadSongbookPref()` cuando `songbook_enabled` está en `'1'` (así no parpadea
  para quien lo tiene apagado).
- El estado vacío se pinta dentro de `#songbookBody` («No songs yet…» con
  indicación de abrir el Manager), no ocultando la sección.

### 8.2 Activación

`main.js` debe leer `songbook_enabled` y mostrar/ocultar la sección.

- Si está off: `display:none`.
- Si está on: mostrar y cargar canciones visibles.
- El ajuste se edita en Settings.
- Los cambios se propagan por `BroadcastChannel` como el resto de secciones.

### 8.3 Vista de lista

- Buscador.
- Filtros por estado.
- Tarjetas de canciones visibles.
- Ocultas no aparecen ni en búsqueda.
- Cada tarjeta:
  - título/artista;
  - estado;
  - BPM/Key/Capo;
  - duración;
  - backing principal;
  - último practicado;
  - botón `Open`.

### 8.4 Workspace

**Decidido (2026-11-26):** la lista se **sustituye** por el workspace dentro de la
misma sección fija (`#songbookBody` cambia de vista). Sin overlay ni columna
doble.

Al abrir una canción:

- Transición lista → workspace dentro de `#songbookBody` (clase `is-list` /
  `is-workspace`), conservando la `<h2>Songbook</h2>` de la sección.
- Botón `Back to Songbook`: vuelve a la lista con el filtro, la búsqueda y el
  scroll anteriores (§8.5), sin recargar el listado (se refresca al guardar o
  evaluar).
- Cabecera con título, artista, estado, duración, tuning.
- Metadatos BPM/Key/Capo/Duration y `Fill from FreqBlog`.
- Reproductor local y selector de backing.
- Timeline/lista de secciones.
- Chord chart (bloque «Whole song» + bloques de sección).
- Acciones de tools.
- Evaluación.
- En una canción oculta no se puede entrar desde la app principal.

### 8.5 Estado de UI

Persistir en `localStorage` solo preferencias de UI no críticas:

- filtro de estado;
- búsqueda;
- canción seleccionada;
- scroll/última sección.

No persistir datos de la canción en localStorage; la BD es la fuente de verdad.

---

## 9. Chord chart: formato exacto

### 9.1 Modo Lyrics

El contenido de cada sección usa bloques de dos líneas:

```text
D           Bm
First line of the verse goes here
G           D
Second line follows in the phrase
```

Reglas:

- La primera línea de cada par es la línea de acordes.
- La segunda es la línea de letra.
- Los espacios de la línea de acordes determinan la columna visual.
- No se aceptan acordes inline en esta versión.
- Un bloque vacío separa estrofas dentro de la misma sección.
- El render usa una fuente monoespaciada para conservar alineación.
- La línea de acordes se puede interpretar para transponer; la letra nunca se toca.

Ejemplo visual:

```text
D           Bm
First line of the verse
G                 D
Second line ...
```

### 9.2 Modo Free

- Textarea libre.
- Se renderiza como texto preformateado.
- No se intenta transponer automáticamente.
- Sirve para tablaturas, notas, enlaces o charts no estándar.

### 9.3 Secciones y chart

- En `lyrics`, cada sección tiene su propio `chart_text` **y** el chart global
  (`songbook_songs.chart_text`) se muestra como bloque **«Whole song»** encima
  del primer bloque de sección. Si el global está vacío, el bloque no aparece
  (nada de cajas vacías).
- Orden dentro del área de chart: `Whole song` (si hay texto) → bloques de
  sección en el orden de la lista.
- Clic en una sección:
  - si tiene tiempos y hay backing local, hace seek y **reproduce**;
  - siempre hace scroll a su bloque de chart.
- El bloque «Whole song» no es clicable para seek (no tiene tiempos).
- En `free`, el chart global es el único que se muestra; las secciones solo
  sirven para navegación/tiempos.
- En el Manager, el editor de Chart en `lyrics` tiene dos zonas: «Whole song»
  (el texto global) y el bloque de la sección seleccionada.

### 9.4 Transposición

Fase inicial:

- Mostrar `key_concert`, `key_shapes` y `capo`.
- No prometer transposición automática de `free`.
- Para `lyrics`, el parser puede transponer los tokens de acorde conservando
  columnas; implementarlo en una fase posterior si se necesita.
- Nunca modificar el texto guardado al transponer; la transposición es una vista.

---

## 10. Medios y reproducción

### 10.1 Selección del backing

El workspace debe mostrar:

```text
Backing principal: [Everlong.mp3 v]
Otros medios:     [Guitar only] [Rhythm only] [YouTube reference]
```

- Solo se reproduce un medio a la vez.
- El selector de backing puede cambiar el activo sin cambiar el primary guardado.
- “Set as primary” solo en Manager.
- Si el primary no existe, usar el primer backing disponible y avisar.
- Los documentos (`role='chart'`) se abren en pestaña/nueva ventana, no en el audio.

### 10.2 Reproductor local

La barra de audio **ya tiene** seek (`#apSeek`), loop (`#apLoop`) y A-B
(`#apMarkA`, `#apMarkB`, `#apRange`) sobre el `<audio id="audioPlayer">`. El
Songbook **no** crea un segundo reproductor: añade un adapter (en `players.js` o
en `js/songPlayer.js`) que maneje ese mismo `<audio>` y **refleje** esos
controles. API mínima:

```js
loadMedia(media, { startAt: 0 })   // /api/media?path=... en el <audio> de siempre
play()
pause()
seek(seconds)
getCurrentTime()
getDuration()
setLoopRange(start, end)           // fija A y B con la maquinaria existente
clearLoopRange()                   // equivale a limpiar A-B
onTime(callback)
```

- `setLoopRange()` debe usar el A-B que ya existe (`startABLoop`, `markA`/`markB`,
  `loopBeforeAB`): **una sola autoridad de loop**. No se toca `player.loop` a
  mano cuando A-B está activo.
- Mantener el loop nativo para pistas cortas (`SHORT_TRACK_SECONDS`), pero A-B
  manda mientras esté activo.
- El seek de sección mueve `currentTime` y **arranca la reproducción** (autoplay),
  también si el audio estaba pausado.
- Clic en sección: carga el primary si hace falta, hace seek y **reproduce**. El
  Play/Pause de la barra sigue mandando después.
- Sin tiempos → solo scroll al chart.
- El tiempo que pinta el workspace debe salir del adapter (`onTime`), nunca de un
  timer paralelo; la barra y el workspace muestran el mismo valor.

### 10.3 A-B local

- Solo disponible si hay backing local y `start_seconds`/`end_seconds`.
- Un solo A-B activo por canción.
- Al activar otra sección, reemplaza el A-B anterior.
- UI: botón `A–B` en la sección y un indicador global.
- Si el usuario cambia de backing, limpiar A-B.
- Si el usuario cambia de canción, limpiar A-B.
- La maquinaria **ya existe** en la barra: el Songbook fija `markA`/`markB` con
  `setLoopRange()` (que llama al A-B existente) y muestra el mismo indicador; los
  marks se persisten como los de cualquier pista. No se implementa un segundo
  motor de loop.

### 10.4 YouTube

- El modo YouTube es **preview only**.
- No se implementa seek ni A-B en esta versión.
- Al pulsar una sección de una canción cuyo primary es YouTube:
  - mostrar un aviso “YouTube preview only”; no intentar sincronizar.
- Los backings de práctica deben ser locales.
- Mantener el modal actual para enlaces de secciones existentes.
- Si en el futuro se añade la IFrame API, hacerlo como fase separada sin cambiar
  el modelo de datos.

### 10.5 Duración

- Local: leer `audio.duration` al cargar.
- YouTube: no es fiable sin API; usar el valor manual o el de FreqBlog.
- FreqBlog: usar `matched.duration_ms` si existe.
- El usuario puede corregir la duración.

---

## 11. Secciones y timeline

### 11.1 Cálculo visual

Las secciones pueden solaparse. No usar una única fila secuencial como única
representación.

Dos vistas:

1. **Lista de secciones** (siempre):
   - color;
   - nombre;
   - rango;
   - duración;
   - Seek;
   - A–B.
2. **Timeline**:
   - si no hay solapes: una fila proporcional;
   - si hay solapes: **lanes** (una fila por carril de solape);
   - si `duration_seconds` es 0 o desconocida, **no** se pinta: queda solo la
     lista de secciones.

### 11.2 Validaciones

- `start >= 0`.
- `end > start` cuando ambos existen.
- Los solapes son válidos.
- Una sección sin nombre se puede guardar como “Untitled”.
- Orden por `position`; el usuario puede reordenar.
- El orden es independiente del tiempo.

### 11.3 Colores

- Paleta fija de tipos (defaults guardados como hex), sin morados/rosas y sin
  naranja (es el acento de la app):
  - intro `#4fc3f7`; verse `#7bd88f`; pre_chorus `#ffd54f`; chorus `#d32f2f`;
    solo `#c6ff00`; bridge `#26a69a`; outro `#9a9a9a`; custom `#607d8b`.
  - Chorus y solo intercambiaron sus colores (2026-12-01): el coro es lo que más se
    repite y el rojo se lee mejor; el lima queda para el solo. El conjunto de
    colores es el mismo, así que las distancias medidas no cambian.
  - Verificada con CIEDE2000: los tipos cromáticos quedan a ΔE ≥ 21 entre sí y
    a ΔE ≥ 19,7 de ambos acentos (`#ff8040` naranja, `#ba68c8` morado *Songbook*).
- El color se guarda por sección; si está vacío se usa el default de su `kind`.
- El color debe ser un hex validado (`#rrggbb`) o vacío.

### 11.4 Chart y sección

- Cada sección puede tener su bloque `chart_text`.
- Al seleccionar una sección:
  - resaltar su bloque en el chart;
  - hacer scroll;
  - si hay tiempos/backing local, seek.
- En modo free no hay bloques por sección; el clic solo navega/seek.

---

## 12. Metrónomo y drum machine

### 12.1 Decisión

No crear copias de los widgets. El Songbook reutiliza:

```text
GPH.metronome
GPH.drumMachine
```

### 12.2 Configuración guardada

En la canción:

```json
{
  "metronome": {
    "enabled": true,
    "bpm": 158,
    "sig": "4/4",
    "pattern": "2",
    "accent": true
  },
  "drums": {
    "enabled": false,
    "bpm": 158,
    "sig": "4/4",
    "style": "rock",
    "res": 8,
    "swing": false
  }
}
```

- `enabled` solo indica la preferencia de la canción; no autoarranca.
- Al abrir el workspace, mostrar los valores guardados.
- Al pulsar `Start`, aplicar `updateBpm` + `applyConfig` + toggle del widget
  correspondiente.
- No arrancar automáticamente al abrir la canción.
- Si el widget no está montado en la página:
  - mostrar un aviso;
  - ofrecer un enlace/acción para expandir la sección que lo contiene;
  - nunca crear un segundo motor.

### 12.3 Persistencia

- Guardar configuración de tools al guardar la canción.
- Si el usuario cambia BPM en el widget durante una canción, no sobrescribir
  automáticamente los metadatos de la canción.
- `bpm_current` se actualiza con el log de evaluación, no con el metrónomo.
- En una fase posterior se puede añadir “Save current tool settings”.

---

## 13. FreqBlog: relleno de metadatos

### 13.1 Flujo

```text
[Song editor]
  Title / Artist
       │
       ▼
[Fill from FreqBlog]
       │
       ▼
GET /api/song/search?q=title artist
       │
       ├── 0 candidatos → mensaje / búsqueda manual
       ├── 1 candidato  → lookup directo
       └── N candidatos → selector
       │
       ▼
GET /api/song/info?track=...&artist=...&isrc=...
       │
       ▼
[Preview de valores]
  BPM 158 (alt 79)
  Key D (confidence 91%)
  Duration 4:10
  Track/Artist/Album
       │
       ▼
[Apply] → rellena solo los campos elegidos
```

> **Cómo quedó al implementarlo (2026-11-30):** el editor tiene **un solo botón
> `Fill from FreqBlog`**, sin buscador propio. La consulta sale del título y el
> artista ya escritos; 1 resultado se aplica directo, varios abren un menú de
> candidatos bajo el botón y 0 muestran un aviso. No hay pantalla de preview con
> `÷2`/`×2` ni `Apply`: la procedencia (`metadata_source`, confianza de la
> tonalidad y BPM alternativo) se ve luego en Theory, y lo que ya estaba escrito
> sólo se sobrescribe tras confirmar.

### 13.2 Campos que se rellenan

- `bpm` ← `bpm` o `bpm_snapped`.
- `bpm_exact` ← `bpm_exact`.
- `bpm_alt` ← `bpm_alt`.
- `key_concert` ← `key` (o `key_raw` si se quiere el valor sin formatear).
- `metadata_confidence` ← `key_confidence`.
- `duration_seconds` ← `matched.duration_ms / 1000`.
- `title` / `artist` solo si el usuario lo confirma o si están vacíos.
- `metadata_source = 'freqblog'`.

No rellenar:

- `capo`;
- `tuning`;
- `key_shapes`;
- estructura;
- chart;
- evaluación.

### 13.3 Reglas de UX

- Los valores manuales existentes **no se sobrescriben** sin confirmación.
- Mostrar claramente `cached` cuando proceda.
- Mostrar `Low confidence` si `key_confidence < 0.8`.
- Si no hay API key: enlace a Settings.
- Si no hay red: conservar valores y permitir edición manual.
- No guardar la API key en el navegador.
- El botón debe funcionar tanto desde Manager como desde la ficha principal.

### 13.4 BPM half/double

- Mostrar BPM principal y `×2/÷2` si `bpm_alt` existe.
- Guardar `bpm` como valor elegido y `bpm_alt` como referencia.
- No cambiar el BPM objetivo (`bpm_target`) automáticamente.

---

## 14. Evaluación

### 14.1 Regla de un log por día

- Clave única `(song_id, practiced_on)`.
- Al abrir el workspace:
  - cargar el log de hoy si existe;
  - si no, mostrar el último log como referencia y un botón `+ Add log`.
- `+ Add log`:
  - fecha = hoy;
  - valores iniciales = último log (BPM, feel, difficulty, sections, notes);
  - si ya hay log de hoy, se edita el existente.
- Guardar hace upsert.

### 14.2 UI

```text
Evaluation · Today
★★★★☆
BPM achieved: 158
Sections: [Verse 1] [Chorus] [Solo]
What worked / needs work:
[........................................]
[Save evaluation]
Recent:
Nov 12 · 150 BPM · ★★★☆☆
Nov 10 · 145 BPM · ★★★☆☆
```

- El historial es de solo lectura salvo editar el día actual.
- Los logs antiguos se pueden consultar.
- Mostrar el último log por defecto.
- `sections_json` guarda snapshots `{ "id": 4, "name": "Chorus" }` (no solo IDs):
  así el histórico conserva los nombres aunque la sección se borre después.
- La UI muestra el nombre del snapshot; el `id` solo sirve para resaltar la
  sección viva cuando todavía existe.

### 14.3 Relación con BPM

- `bpm_current` se actualiza con el último `bpm_achieved` guardado.
- `bpm_target` es independiente.
- El gráfico de progreso puede añadirse después; no es requisito para la primera
  implementación.
- La evaluación no debe modificar `bpm` (metadato de la canción).

### 14.4 Relación con una sesión de rutina

- `session_id` opcional.
- Se obtiene con `GPH.practiceAssistant.activeSessionId()` (getter nuevo que
  devuelve el id de la sesión de rutina en curso o `null`); el Songbook lo pasa
  al guardar el log si existe.
- Si no existe, el log sigue siendo válido.
- No bloquear el guardado por no tener sesión.

---

## 15. Canciones ocultas, borrado y visibilidad

### 15.1 Ocultar

- `hidden=1`.
- Desaparece de:
  - lista principal;
  - búsqueda principal;
  - filtros de la app;
  - selector de recursos nuevos;
  - resultados de FreqBlog del Songbook.
- No aparece en la lista de canciones del Manager salvo que `Show hidden` esté activo.
- Los datos se conservan.

### 15.2 Recursos existentes

- No se borran automáticamente.
- El ejercicio conserva la referencia.
- Al intentar abrir un recurso oculto:
  - no abrir la canción;
  - mostrar `Song hidden`;
  - indicar que se puede volver a mostrar desde Manager.
- En el Manager, el recurso debe mostrarse como “unavailable/hidden”.

### 15.3 Borrar

- Solo desde Manager.
- Confirmación explícita.
- Cascada de medios, secciones y logs.
- Avisar si hay recursos de ejercicios apuntando a la canción.
- Tras borrar, los recursos quedan inválidos y deben mostrar un aviso.

### 15.4 Ajuste de sección

`settings.songbook_enabled`:

- `'1'`: mostrar sección fija.
- `'0'`: ocultar la sección entera.
- Se edita en Settings con un checkbox, como `assistant_enabled` y
  `fretboard_enabled`.
- Al desactivar no se borra nada.

---

## 16. Ficheros y módulos previstos

### Backend

| Fichero | Cambio |
|---|---|
| `db.py` | Tablas `songbook_*`, CRUD, sanitización, consultas de listado/detalle, logs, validación del recurso `song` y `_resource_labels` con `songbook:<id>`. |
| `server.py` | Rutas `/api/songbook/*`, validación de payloads, reutilización de FreqBlog y `/api/media`. |

### Manager

| Fichero | Cambio |
|---|---|
| `manager.html` | Pestaña `#tabSongbook`, vista `#viewSongbook`, checkbox `songbookEnabled` en `#viewAbout`, script nuevo. |
| `js/managerSongbook.js` | Nuevo módulo; expone `GPH.songbookManager = { init, show, reload }` (lista, editor, media, secciones, chart, tools, logs). |
| `js/managerSections.js` | `showView('songbook')` + toggle de la vista/pestaña + `GPH.songbookManager.show()` + binding del clic. |
| `js/manager.js` | `buildResources()` con canciones visibles; `createResourceEditor()`/`collectResources()` con `cfg` de canción; `loadSongbookSettings()`/`bindSongbookSettings()` para el checkbox. |
| `js/settings.js` | `DEFAULTS.songbook_enabled = '1'`. |
| `css/manager.css` | Estilos del editor, media y secciones. |

### App principal

| Fichero | Cambio |
|---|---|
| `index.html` | Sección fija `#songbookSection` dentro de `.layout-left`, después de `#fretboardSection`; script nuevo. |
| `js/songbook.js` | Lista, workspace, chart, secciones, evaluación y apertura desde recursos (`GPH.songbook`). |
| `js/songPlayer.js` (opcional) | Adapter sobre el `<audio>`/barra existentes; puede vivir dentro de `songbook.js`. |
| `js/main.js` | `loadSongbookPref()` + llamada en `initApp()` y en el `BroadcastChannel('gph')`. |
| `js/practiceAssistant.js` | `applyExerciseResource()`: caso `kind === 'song'` (study/backing); getter `activeSessionId()` para la evaluación. |
| `js/players.js` | Exponer el adapter (load/seek/loop A-B) sobre el reproductor que ya existe; YouTube sigue en preview. |
| `css/styles.css` o `css/songbook.css` | Estilos del workspace. |

### Documentación

| Fichero | Cambio |
|---|---|
| `docs/implemented-SONGBOOK_PLAN.md` | Este documento (renombrado al implementar, convención del repo). |

---

## 17. Flujos funcionales

### 17.1 Crear una canción

```text
Manager → Songbook → + New song
  → título/artista/duración
  → guardar
  → añadir media
  → añadir secciones
  → escribir chart
  → configurar tools
  → guardar
```

### 17.2 Rellenar metadatos

```text
Song editor → Fill from FreqBlog
  → buscar/confirmar candidato
  → mostrar BPM/key/duración/confianza
  → Apply
  → revisar manualmente
  → Save
```

### 17.3 Abrir desde la app principal

```text
Songbook section → card
  → GET /api/songbook/songs/:id
  → render workspace
  → cargar backing primary
  → mostrar último log
```

### 17.4 Practicar una sección local

```text
Song workspace → click Section
  → load primary backing if needed
  → seek(start)
  → play (autoplay)
  → scroll chart
  → [A-B] set loop range
```

### 17.5 Evaluar

```text
Song workspace → Evaluation
  → if today log exists: edit today
  → else: + Add log, prefilled from latest
  → save POST upsert
  → refresh latest/history and bpm_current
```

### 17.6 Configurar como recurso

```text
Manager → Routines → Exercise → Resource
  → picker search
  → Song: Everlong
  → mode: study | backing
  → Save routine
```

### 17.7 Abrir recurso desde Practice Assistant

```text
Exercise Play
  → applyExerciseResource()
  → kind=song
     ├── study → reveal Songbook, open song workspace
     └── backing → load primary media directly
  → hidden song → warning, skip
```

### 17.8 Ocultar una canción

```text
Manager → Songbook → Hide
  → POST visibility hidden=true
  → main list disappears
  → resource picker disappears
  → existing resources remain but show unavailable
```

---

## 18. Validaciones y criterios de aceptación

### 18.1 Backend

- [ ] Crear/editar/borrar canción.
- [ ] Solo un `is_primary=1` por canción.
- [ ] No permitir un primary con URL vacía.
- [ ] No permitir `end <= start`.
- [ ] Permitir solapes.
- [ ] Sanitizar `metronome_cfg` y `drums_cfg`.
- [ ] Upsert de log por fecha.
- [ ] Devolver `last_practiced_on` y `practice_count`.
- [ ] Filtrar hidden por defecto.
- [ ] Rechazar recursos a canciones ocultas al crear/editar un ejercicio.
- [ ] Mantener compatibles los recursos existentes (audio/youtube/metronome/drums/fretboard/theory) y el round-trip de su `cfg`.

### 18.2 Manager

- [ ] Toda la UI nueva está en inglés.
- [ ] Todo el código, comentarios, tests y mensajes de API nuevos están en inglés.
- [ ] Pestaña Songbook.
- [ ] Buscador y filtros.
- [ ] `Show hidden`.
- [ ] Editor completo.
- [ ] Media local/YouTube/externa.
- [ ] Elegir primary.
- [ ] Secciones con tiempos y solapes.
- [ ] Chart preview con acordes encima y bloque «Whole song» en Lyrics.
- [ ] FreqBlog.
- [ ] Logs.
- [ ] Dirty state y guardado.

### 18.3 App principal

- [ ] Sección visible/oculta según Settings.
- [ ] Solo canciones visibles.
- [ ] Cards correctas.
- [ ] Workspace.
- [ ] Backing local.
- [ ] Seek de secciones.
- [ ] A-B local.
- [ ] YouTube preview sin prometer A-B.
- [ ] Evaluación.
- [ ] No duplicar widgets.

### 18.4 Recursos

- [ ] Canciones visibles en el picker.
- [ ] Canciones ocultas fuera del picker.
- [ ] Modo study/backing.
- [ ] Etiqueta viva.
- [ ] Recurso inválido se marca y no rompe el ejercicio.
- [ ] Un solo audio/YouTube.

### 18.5 Datos

- [ ] Las tablas actuales no se alteran.
- [ ] La tabla `songs` existente no se toca.
- [ ] Borrar una canción elimina sus medios/secciones/logs.
- [ ] No se pierde el histórico de logs al editar una canción.
- [ ] No se guardan datos de canción en `localStorage`.

### 18.6 Migración y operativa

- Cambio **aditivo**: solo se crean tablas e índices nuevos.
- No se renombra ni se modifica la tabla `songs` existente.
- `init_db()` debe crear las tablas de forma idempotente (`IF NOT EXISTS`).
- `PRAGMA foreign_keys=ON` ya está: `db.py::db_connect()` lo ejecuta en cada
  conexión, así que los `ON DELETE CASCADE` funcionan sin tocar nada.
- Añadir `songbook_enabled: '1'` a `DEFAULTS` de `js/settings.js`, su checkbox
  `songbookEnabled` en `#viewAbout` y `loadSongbookPref()` en `main.js`
  (también al recibir el mensaje de `BroadcastChannel('gph')`).
- Hacer una copia de `practice.db` antes de la primera prueba de migración.
- Probar con `python server.py 8010 --sandbox` y borrar el sandbox al terminar.
- No hace falta seed: las listas pueden estar vacías.
- Los endpoints nuevos deben convivir con las rutas actuales antes del
  fallback de archivos estáticos.
- No cambiar la versión de la app por este documento ni por los commits de
  desarrollo; la versión se actualizará solo al cerrar la release.

### 18.7 Límites y saneamiento recomendados

- `title`: 1–200 caracteres.
- `artist`: 0–200.
- `notes`: 0–5000.
- `chart_text`: 0–50000.
- `tuning`: 0–40.
- `key_concert` / `key_shapes`: 0–12.
- `capo`: 0–12.
- `bpm` / `bpm_target` / `bpm_current`: 0–400; el motor de metrónomo sigue
  limitado a 40–240 para reproducción.
- `difficulty`: 0–5.
- `start_seconds` / `end_seconds`: 0–86400; `end > start`.
- `feel_score` / `difficulty_score`: 0–5.
- `sections_json`: lista de snapshots `{id, name}`, máximo razonable 50.
- `media` y `sections`: máximo 100 por canción.
- Todas las URLs y rutas locales se sanean antes de guardar.
- Las rutas locales se validan con la allow-list existente (`/api/media`).

---

## 19. Fases de implementación

### Fase 1 — Modelo y CRUD

- tablas `songbook_*`;
- endpoints CRUD;
- validaciones;
- listado/detalle;
- tests de DB/API.

### Fase 2 — Manager Songbook

- pestaña;
- lista/filtros/hidden;
- editor Details y Theory;
- media y primary;
- structure;
- chart lyrics/free;
- tools config;
- logs;
- tests de UI.

### Fase 3 — Sección principal y workspace

- `#songbookSection` + setting;
- lista de cards;
- workspace estático;
- chart;
- estructura;
- evaluación visual.

### Fase 4 — Backing local y secciones

- adapter de audio;
- cargar primary;
- seek de secciones;
- A-B;
- cambio de backing;
- tests con audios reales.

### Fase 5 — FreqBlog

- botón;
- búsqueda/candidatos;
- preview;
- aplicar;
- confianza/caché/errores.

### Fase 6 — Recursos de ejercicio

- recurso `song` en el editor (picker + `cfg` study/backing) y validación de
  existencia/estado;
- canciones en `buildResources`;
- modo study/backing;
- `applyExerciseResource`;
- hidden;
- tests e2e.

### Fase 7 — Pulido

- timeline con solapes;
- transposición de chart lyrics (opcional);
- historial/gráficas;
- accesibilidad;
- rendimiento;
- documentación.

---

## 20. Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Colisión con `songs` | Alto | `songbook_songs` |
| `collectResources` pierde el `cfg` de la canción | Alto | Emitir `cfg` en `collectResources` y test de round-trip |
| Widgets singleton | Medio-alto | Reutilizar, no duplicar |
| YouTube sin API | Medio | Preview only; no prometer seek/A-B |
| A-B local y loop nativo | Medio | Una sola autoridad de loop en el adapter |
| Secciones solapadas | Medio | Lista + lanes, no una sola fila |
| Chart lyrics mal formado | Medio | Validación y preview |
| Key/capo ambiguos | Alto | Campos separados y UI explícita |
| FreqBlog no disponible | Medio | Edición manual y caché |
| Canciones ocultas referenciadas | Medio | Recurso inválido visible, no silencioso |
| Pérdida de datos al borrar | Alto | Confirmación y cascada explícita |

---

## 21. Mockup

El mockup estático que acompañaba a este plan (`docs/songbook-mockup.html`) se
retiró en la 1.5.0: la funcionalidad aún no está implementada, y este documento
ya describe el diseño completo.

Incluye:

- lista de canciones;
- filtros de estado y `Show hidden`;
- ficha ancha;
- metadatos;
- reproductor;
- estructura con Seek/A-B;
- chord chart con acordes **encima** de la letra;
- tools;
- evaluación;
- acciones de recurso.

### ASCII resumido

```text
┌ Songbook ───────────────────────────────────────────────────────────────┐
│ Search...        [All] [Learning] [Polishing] [Ready]   Show hidden + New │
├────────────────────┬──────────────────────────────────────────────────────┤
│ SONGS              │ Everlong · Foo Fighters · Learning                   │
│                    │ D · 158 BPM · Capo 0 · Std · 4:10                    │
│ Everlong           │ [Fill from FreqBlog]                                 │
│ Black Hole Sun     ├──────────────────────────────────────────────────────┤
│ Clavado en un Bar  │ [▶] 1:24 ───────────── 4:10       [A–B] [Loop]       │
│                    │ Backing: MP3 · YouTube · Reference files             │
│                    ├──────────────────────────────────────────────────────┤
│                    │ STRUCTURE                                           │
│                    │ Intro 0:00–0:14   Verse 0:14–0:45   Chorus 0:45–1:18 │
│                    │ [Seek] [A–B]      [Seek] [A–B]      [Seek] [A–B]     │
│                    ├──────────────────────────────────────────────────────┤
│                    │ CHORD CHART     [Lyrics] [Free]                      │
│                    │ Verse 1                                             │
│                    │ D           Bm                                       │
│                    │ First line of the verse...                          │
│                    ├──────────────────────────────────────────────────────┤
│                    │ Practice tools          Evaluation                  │
│                    │ Metronome  [On]         ★★★★☆  BPM 158              │
│                    │ Drums      [Off]        Save evaluation              │
└────────────────────┴──────────────────────────────────────────────────────┘
```

---

## 22. Cuestiones menores ya resueltas por defecto

No bloquean la implementación; se documentan para que otra IA no improvise:

1. **Estado inicial:** `learning`.
2. **Dificultad:** `0` = sin puntuar.
3. **Log del día:** upsert; no duplicar.
4. **BPM actual:** se actualiza con el último log guardado.
5. **Primary:** si solo hay un backing, se marca automáticamente; si hay varios,
   el usuario debe elegir uno.
6. **Chart:** `lyrics` por defecto.
7. **Sección sin nombre:** se puede guardar como `Untitled`.
8. **Sección sin tiempos:** válida, pero sin Seek/A-B.
9. **Canción sin backing:** válida para chart/evaluación; no se puede usar como
   recurso `backing`.
10. **YouTube:** se abre en modo preview; no se intenta sincronizar.
11. **Borrar canción:** cascada y confirmación.
12. **Ocultar canción:** reversible; no borra datos.
13. **Ajuste de sección:** `songbook_enabled` por defecto `'1'`.

---

## 23. Resultado esperado

Al terminar, el guitarrista debe poder:

1. Crear una canción con metadatos y varios medios.
2. Elegir el backing principal y cambiar entre backings.
3. Escribir acordes encima de la letra o un chart libre.
4. Definir secciones con tiempos solapados.
5. Practicar con el backing local desde una sección y hacer A-B.
6. Usar el metrónomo/drums existentes sin duplicarlos.
7. Registrar una evaluación diaria reutilizando la anterior.
8. Ocultar la canción de toda la app sin borrar sus datos.
9. Configurar la canción como recurso de un ejercicio:
   - abrir el workspace para estudio;
   - o abrir solo el backing.
10. Activar/desactivar la sección Songbook desde Settings.

---

## 24. Decisiones de la revisión 2026-11-26 (todas cerradas)

Decisiones que el documento no cerraba; cerradas en esta revisión:

1. **Presentación del workspace** (§8.4): **resuelta el 2026-11-26** — opción
   (a): la lista se sustituye por el workspace dentro de la sección fija y se
   vuelve con «Back to Songbook». Sin overlay ni columna doble.
2. **Chart global en modo `lyrics`** (§9.3): **resuelta el 2026-11-26 — opción
   (ii)**. El chart global (`songbook_songs.chart_text`) se muestra como bloque
   **«Whole song»** encima de los bloques de sección; si está vacío no se pinta
   nada. En `free` sigue siendo el único chart. (Descartadas: usarlo solo como
   respaldo cuando no hay secciones, e ignorarlo en `lyrics`.)
3. **Estadísticas y scrobbling de los backings** (§2.5 y §10): **resuelta el
   2026-11-26** — se mantiene **siempre**, con las condiciones actuales: el play
   pasa por el reproductor normal (`media_plays`) y por el scrobbler, sin
   exclusiones para el Songbook.
4. **Clic en sección** (§10.2): **resuelta el 2026-11-26** — seek **con
   autoplay**; si no había backing cargado, se carga el primary antes del seek.
5. **Micro-decisiones de implementación** (cerradas el 2026-11-26):
   - borrar el primary → se promociona el primero por `position`; si no queda
     ninguno, la canción se queda sin primary y la UI avisa (no bloquea guardar)
     (§3.3);
   - timeline sin `duration_seconds` → solo la lista de secciones; con solapes se
     usan lanes (§11.1);
   - `session_id` de la evaluación → getter
     `GPH.practiceAssistant.activeSessionId()` (§14.4);
   - etiquetas de estado: Learning / Polishing / Ready (§3.1);
   - colores de sección: hex fijos por `kind` (§11.3);
   - `songbook_media.meta_json`: vacío por defecto, solo apoyos (§4.2).

---

## 25. Implementación (2026-11-30)

> **Ajustes posteriores al diseño:** FreqBlog vive en la cabecera del editor —hoy
> un solo botón **Fill from FreqBlog** a la derecha de Title/Artist, sin buscador
> propio: sustituye al panel con buscador, candidatos y preview—, **no** dentro de
> Theory, y la sección de práctica de la app **no** lleva FreqBlog: los metadatos
> se rellenan al crear la canción. En el Manager, cambiar el **Capo** recalcula
> **Key (shapes)** a partir de **Key (concert)** cuando esta última tiene valor
> (capo N = shapes N semitonos por debajo de concert); con la tonalidad de
> concierto vacía no se toca. Además: al añadir una sección su inicio se
> rellena con el fin de la anterior (secciones que **se tocan**, sin hueco y sin
> solape; la timeline solo redondea los extremos de la franja), los campos de
> tiempo (`m:ss`) se
> formatean solos al escribir (`245` → `2:45`) y la ficha de la app **no lleva
> reproductor propio**: solo un bloque **Backing Track** con el marco de
> Structure (selector, botón play/pause que arranca ese backing en la barra
> global —nunca en un segundo reproductor— y chip A–B), porque el transporte es
> la barra global del reproductor.
> Y en el pulido final: el tipo
> de sección **`pre_chorus`** (migración que recrea `songbook_sections` con el
> CHECK nuevo, copiando las filas 1:1) y la timeline más alta, con el nombre en
> cada bloque solo cuando cabe. La transposición del chart **abre en el capo**
> de la canción (capo 2 → −2 semitonos sobre el texto escrito) y el botón
> central vuelve a ese valor por defecto, no a 0. Los bloques del chart se
> pliegan por su cabecera (estado recordado por canción), los acordes se pintan
> en negrita con el color de la sección y la cabecera del workspace lleva
> título y artista en la misma línea, con la casita de vuelta al final (el mismo
> `metro-btn` del fretboard, `&#8962;`, tooltip "Back to Songbook"). Mientras
> suena el backing, la sección bajo el playhead se resalta en la timeline
> (`is-playing`) y en su chip de Structure, siguiendo a la última sección que ha
> empezado (un hueco entre secciones no la apaga: sigue la anterior hasta que
> empieza la siguiente); el chart no se
> toca, para no desplegar bloques que el usuario haya plegado.
>
> **BPM target retirado (2026-12-01):** el Songbook no trabaja por objetivos de
> tempo. El editor ya no pide el campo, la app no lo muestra (ni el chip *Target*
> ni el `→ objetivo` de las tarjetas) y la API no lo devuelve
> (`_sb_song_dict` / `_sb_card_dict`). La columna `bpm_target` **sale también de
> la base**: ya no está en el esquema de `db.py` ni en `SONGBOOK_SONG_COLUMNS`, y
> una migración idempotente la borra de las bases antiguas
> (`ALTER TABLE ... DROP COLUMN`; ningún índice, disparador ni vista la usaba).
>
> **El BPM de la evaluación también se fue (2026-12-01):** los logs ya no guardan
> tempo. Fuera el campo `BPM achieved` de los formularios (app y Manager), el chip
> *ACHIEVED* del workspace, la gráfica **BPM progress** y las dos columnas que lo
> sostenían (`songbook_practice_logs.bpm_achieved` y la derivada
> `songbook_songs.bpm_current`), borradas por la misma migración. El `bpm` de la
> canción se queda: es el tempo del tema, no un objetivo ni un logro.
>
> **`Whole song` en el log (2026-12-01):** el formulario abre con un chip
> **Whole song** delante de las secciones. Es el ítem `id 0` de `sections_json` y
> el servidor le fija el nombre (`SONGBOOK_WHOLE_SONG`), así que se guarda y se
> lee como una sección más y puede combinarse con `Solo` (pulido general + trabajo
> fino el mismo día).
>
> **Dificultad del log fuera (2026-12-01):** `songbook_practice_logs.difficulty_score`
> era un valor por sesión que solo se pintaba en el histórico del Manager y no
> tocaba la canción. Se va con la misma migración; la dificultad que manda es
> `songbook_songs.difficulty`, la de la ficha (chip *DIFFICULTY* del workspace).
>
> **Acento propio (2026-12-01):** la sección toma `--accent` del color de su
> cabecera (`--accent: var(--sec-color, #ba68c8)` en `.songbook-section`), como
> Theory, así que estrellas, chips, botones y títulos de bloque usan el morado de
> la sección y no el acento de la app. Ese color es un ajuste
> (`songbook_color`, por defecto `#ba68c8`) editable en **Settings >
> Appearance**, igual que `fretboard_color` (cuyo rótulo pasa a *Theory Section
> color*). En el histórico del log las estrellas van en un `span` propio
> (`.sb-eval-log-stars`), algo más grandes que la fecha.
>
> **Borrar logs (2026-12-01):** `DELETE /api/songbook/songs/<id>/logs/<log_id>`
> (`delete_songbook_song_log`, comprobando que el log es de esa canción). La ✕
> aparece en el histórico de la app y en el del Manager; la respuesta devuelve la
> lista y el último log ya recalculados.
>
> **Editar desde la canción abierta (2026-12-01):** el workspace lleva un botón
> **Edit** a la izquierda de la casita (misma fila, misma familia de botones) que
> llama a `GPH.openManager('songbook', { song: <id> })`; el Manager entiende
> `?song=<id>` y, al mostrar la pestaña, abre esa canción con el panel *Details*,
> sin pasar por la lista. `openManager(view, params)` ya servía para `new=1`.
>
> **Tres modos de chart (2026-12-01):** `chart_mode` = `lyrics` | `chords` |
> `free`, y cada uno guarda su texto: `chart_text` (letras, whole + por sección),
> `chords_text` (acordes, whole + por sección) y `free_text` (texto libre, solo
> whole). `lyrics` y `chords` comparten forma (Whole song + bloques por sección,
> transposición con default capo) y sólo cambia el peso: en `chords` la línea de
> acordes va a 1.35rem en negrita. `free` no se interpreta. El Manager tiene
> *Copy from lyrics* (acción puntual, pregunta antes de pisar). En la app el modo
> se cambia desde un chevron en la cabecera del bloque (PUT parcial con
> `chart_mode`). La migración recrea `songbook_songs` 1:1 para ampliar el CHECK y
> mueve el `chart_text` de las canciones en `free` a `free_text`. El detector de
> líneas de acordes vive en `js/chordLines.js` (app + preview del Manager).
>
> En la lista de la app las tarjetas se reparten la fila (`auto-fit`, así una
> canción suelta o tres ocupan todo el ancho), **la tarjeta entera es el botón que
> abre la canción** (sin `Open` dentro: `<button>` con hijos `span`, hover y
> `:focus-visible`, Enter/Espacio incluidos), los chips de `sb-ws-meta` se
> estiran por igual hasta llenar la franja, y debajo de las tarjetas hay una barra
> **+ New song** a todo el ancho que abre el Manager en
> `manager.html?view=songbook&new=1`: la canción la crea el Manager (con el título
> seleccionado) y avisa por `songbook:changed` + `BroadcastChannel('gph')`, de
> modo que la lista de la app se relee al cerrar el Manager sin F5.

### 25.1 Ficheros

| Fichero | Qué aporta |
|---|---|
| `db.py` | Tablas `songbook_*`, CRUD y validación, logs, `_resource_labels` con `songbook:<id>` y validación del recurso `song`. |
| `server.py` | `/api/songbook/songs` (listado, alta, detalle, edición, borrado), `/visibility`, `/logs` y la comprobación de rutas locales de los medios. |
| `manager.html`, `js/managerSongbook.js` | Pestaña y editor: lista, filtros, `Show hidden`, cabecera con `Fill from FreqBlog`, Details, Theory, Media, Structure, Chart, Tools, Evaluation. |
| `js/manager.js` | Canciones en el picker de recursos, `cfg` del recurso `song`, aviso de canción oculta y refresco del picker al cambiar el Songbook. |
| `js/songbook.js` | Sección fija: tarjetas (con la barra `+ New song`), workspace, backing con play/pause, estructura + timeline, chart (con transposición), evaluación e histórico. |
| `js/songMeta.js` | Cliente de FreqBlog del Manager (`search`, `lookup`, `values`, `describe`); sin UI. |
| `js/players.js` | Adapter `GPH.players.songbook` sobre el `<audio>` y el A-B existentes. |
| `js/practiceAssistant.js` | Recurso `song`: `study` abre el workspace, `backing` carga el primary; avisos de canción oculta/borrada/sin backing. |
| `js/main.js`, `js/settings.js` | `loadSongbookPref()`, `songbook_enabled` (por defecto `'1'`), `openManager(view, params)` para el deep link `new=1` y el refresco de la lista al cerrar el Manager (`GPH.songbook.refresh()`). |
| `css/styles.css`, `css/manager.css` | Estilos de la sección, del editor, del botón/menú de FreqBlog y del aviso de canción no disponible. |

### 25.2 Fases y verificación

| Fase | Contenido | Verificación hecha |
|---|---|---|
| 1 | Modelo y CRUD | Migración probada sobre una copia de `practice.db` (datos idénticos), ~110 comprobaciones de DB y ~30 HTTP en sandbox. |
| 2 | Manager | 40 comprobaciones en Edge headless + capturas de los 7 paneles, cero errores de consola. |
| 3 | Sección principal | 45 comprobaciones + capturas a 1600 y 1920 px. |
| 4 | Audio | 40 comprobaciones con un WAV real servido por `/api/media` (seek, A-B, wrap en B, cambio de backing). |
| 5 | FreqBlog | 49 comprobaciones con la API simulada en el navegador (candidatos, 202, caché, baja confianza, sin key, aplicar). |
| 6 | Recursos | 30 comprobaciones (picker, round-trip de `cfg`, `study`/`backing`, oculta, sin backing) y 5 del cambio de query. |
| 7 | Pulido | Timeline con lanes, transposición de la letra, gráfica de BPM, accesibilidad y rendimiento. |
| 8 | Retoque de FreqBlog | 24 comprobaciones en Edge headless con la API simulada: botón único, un resultado que rellena, menú con varios candidatos que queda dentro del panel del editor, cierre al elegir / al cambiar de canción / con Escape, sin key y sin resultados; cero errores de consola. |
| 9 | Play del backing | 16 comprobaciones en Edge headless sobre el sandbox: botón junto al selector, etiqueta más larga que cabe antes de la flecha, arranque del medio en la barra compartida (con la barra abierta), botón en pausa y reflejo del pausa; capturas de los tres estados y cero errores de consola. |
| 10 | Lista y datos a todo el ancho | 14 comprobaciones en Edge headless sobre el sandbox: tarjetas repartiendo la fila, franja `+ New song` a todo el ancho que abre el Manager en `view=songbook&new=1` y crea la canción con el título seleccionado, lista de la app refrescada al cerrar el Manager sin recargar la página, chips de metadatos del workspace llenando la franja con el mismo ancho, y cero errores de consola. |
| 11 | La tarjeta abre la canción | 11 comprobaciones en Edge headless: la tarjeta es un `<button>` sin controles dentro, `aria-label` `Open …`, cursor y `›` al pasar el ratón, clic en el título abre el workspace, la flecha `←` vuelve a la lista, Tab + Enter abre la canción, el título conserva peso y fuente, y cero errores de consola. |

### 25.3 Desviaciones aceptadas

1. **Sin selector de medio por recurso**: `cfg.media_id` se omite siempre, así
   que el ejercicio sigue al primary actual (el plan lo marcaba como opcional).
2. **Sin `Bars`**: fuera de alcance desde el diseño.
3. **YouTube**: solo preview; sin seek ni A-B.
4. **Scroll del workspace**: se recuerda la canción abierta y la última sección
   (resaltada), no la posición exacta del scroll, para que un reload no salte
   la vista al chart.
5. **Duración**: el workspace muestra la del audio al cargarlo, pero no se
   escribe sola en la canción; la ficha la edita a mano o la rellena FreqBlog.
6. **Timeline**: se dibuja solo si la canción tiene duración y alguna sección
   con inicio y fin; si no, queda la lista de secciones.

## 26. Seguir el backing y plegar el chart (2026-12-01)

Pedido del usuario: que el chart se desplace solo según avanza la canción, con un
chip que se marque/desmarque, y poder plegar la sección *Chord chart* entera sin
ir bloque a bloque.

- **Chip `Follow`** en la cabecera de *Chord chart* (solo en *With lyrics* y
  *Only chords*: en *Free* hay un único bloque sin sección que seguir). Es
  `sb-chip is-toggle` con `aria-pressed`; deshabilitado si la canción no tiene
  backing local, porque sin audio no hay reloj.
- **Qué hace**: al cambiar la sección que suena (`paintPlayhead()` ya lo calcula
  y solo repinta cuando cambia de verdad), marca `is-active` en el bloque de esa
  sección y lo trae al centro con `scrollIntoView` suave (instantáneo con
  `prefers-reduced-motion`). Al encender el chip salta de inmediato.
- **Qué no hace**: no despliega bloques plegados (se plegaron a propósito), no
  recentra de forma continua (solo al cambiar de sección, cada 20–40 s), así que
  un scroll manual no se pelea con nada. Si el chip se enciende con la tarjeta
  plegada, se despliega la tarjeta (seguir algo invisible no sirve).
- **Plegado de la tarjeta**: la cabecera de *Chord chart* pliega/despliega todo
  su contenido (los controles de la cabecera siguen haciendo lo suyo). Se recuerda
  por canción: se guarda con el resto de pliegues en `gphSongbookUi`, con la clave
  reservada `*chart`, que no puede chocar con `whole` ni con un id numérico.
- **Estado del chip**: preferencia de UI global (`ui.follow` en `gphSongbookUi`),
  no por canción.
- **Afecta a**: `js/songbook.js` (estado, `followChip()`, `followTo()`, enganche
  en `paintPlayhead()`, `markActiveBlock()` compartido con el clic de Structure,
  `paintChartSection()`/`setChartSectionFolded()`) y `css/styles.css`
  (`.sb-ws-block.is-collapsed .sb-ws-body`, `.sb-ws-toggle`, chip deshabilitado).
  Sin cambios en la BD, el Manager ni la API.

## 27. Estudio + play (2026-12-01)

El modo híbrido que faltaba: estudiar la canción **y** que el backing arranque
solo, para seguir los acordes sin pulsar play. Pedido con chip en el bloque
*Backing Track*, junto al nombre del backing.

- **Chip `Auto-play`** en la cabecera de *Backing Track*, justo después del
  selector (el nombre del backing). `sb-chip is-toggle` con `aria-pressed`. Solo
  se pinta si el medio activo es audio local: YouTube no se puede gobernar desde
  la app.
- **Qué hace**: con el chip encendido, al abrir la canción **desde el recurso de un
  ejercicio** (modo *study*, al pulsar su Play) se carga el backing en el
  reproductor compartido y arranca. Abrir la canción a mano desde su tarjeta, o
  recargar la página, **no** reproduce nada. Al encender el chip también se enciende
  **Follow** una vez, para que el chart vaya solo (después Follow se puede apagar
  por su cuenta).
- **Persistencia**: por canción, `ui.autoplay[songId]` en `gphSongbookUi`. Una
  canción que se estudia despacio no arranca sola mientras otra sí.
- **Política del navegador**: el autoplay solo se intenta en esa apertura, que nace
  de un clic (el Play del ejercicio), así que el navegador no lo bloquea. Si ya está
  sonando ese mismo medio, no se recarga (no reinicia la canción).
- **Afecta a**: `js/songbook.js` (`autoplayOn`/`setAutoplay`,
  `autostartBacking()`, `autoplayChip()`, `paintFollowChip()` y el parámetro
  `autostart` de `open()`, que sólo pasa a `true` el flujo de recursos) y
  `js/practiceAssistant.js` (`open(songId, true)` en el recurso *study*). Sin BD,
  sin Manager, sin API.

## 28. Cabeceras del chart en *Only chords* (2026-12-01)

El modo resumen se usa para tener las progresiones a la vista rellenando solo
algunas secciones. Con la cabecera de siempre (`Verse 1 · 0:15–0:30`) el número de
ocurrencia y los segundos estorban: son datos de una vuelta concreta, no de la
progresión.

- **Regla por cobertura**, solo en *Only chords*:
  - Si **todas** las secciones tienen `chords_text` → transcripción completa →
    cabecera de hoy (`Verse 1 · 0:15–0:30`), los tiempos son información buena.
  - Si **solo algunas** lo tienen → resumen → cabecera compacta: **etiqueta del
    tipo** (`Verse`, `Pre chorus`, `Chorus`, `Bridge`…) y **sin rango**. El tipo es
    lo general; el nombre con número es la ocurrencia. Si el tipo es `custom` (sin
    etiqueta genérica) se usa el nombre del usuario.
- **En *With lyrics* no cambia nada**: ahí el bloque es una ocurrencia y los
  tiempos sitúan la canción.
- La nota de la cabecera de la tarjeta pasa a `Chords only · summary` cuando la
  regla está activa, para que se entienda por qué no hay tiempos.
- **No cambia**: color del bloque, orden, transposición, Follow y pliegues (van por
  `id` de sección, no por el título).
- **Afecta a**: `js/songbook.js` (`SECTION_LABELS`, `chordsSummary()`,

## 29. Estado *Preview* (2026-12-01)

Las canciones nacían en *Learning*, como si ya estuvieran en estudio. Falta el paso
previo: la canción existe, tiene su ficha y su chart, pero todavía no se ha
empezado con ella.

- **Cuatro estados**: `preview | learning | polishing | performance_ready`, con
  **`preview` por defecto** al crear. Etiqueta **Preview**, en gris neutro
  (`#9e9e9e`), por delante del azul de *Learning* en chips, puntos y filtros.
- **Esquema**: `status` amplía su CHECK y cambia su DEFAULT. SQLite no permite
  `ALTER` de ninguno de los dos, así que `_migrate_songbook_status_preview()`
  reconstruye `songbook_songs` 1:1 (26 columnas, copiando sólo las compartidas) e
  es idempotente (`'preview'` en el SQL guardado → no hace nada). Va **después** de
  la migración de `chart_mode`, para que una base antigua acabe con el DDL bueno.
- **Datos existentes**: ninguna fila se reescribe; cada canción conserva su estado.
  Sólo cambia el default de las nuevas.
- **Verificación**: backup verificado
  (`backups\practice.db.pre-status-preview-20261201-123903.bak`, integrity ok y
  filas idénticas), ensayo en copia (26 → 26 columnas, estado `learning` intacto,
  alta sin estado → `preview`, CHECK rechaza `nope`) y aplicación al arrancar el
  servidor. Probado además por la ruta real de creación
  (`create_songbook_song`): `preview` explícito → ok, sin estado → `preview`,
  inválido → `invalid_status`.
- **Afecta a**: `db.py` (esquema, `SONGBOOK_STATUSES`, migración, defaults de
  `_sb_song_dict`/`_sb_card_dict`), `manager.html` (los dos selects), app y Manager
  (`STATUS_LABELS`, fallbacks), `css/styles.css` (`.sb-chip.is-preview`) y
  `css/manager.css` (`.sb-status-dot.is-preview`).

## 30. Guardar una canción sin recrear sus secciones (2026-12-01)

El selector de sección del panel *Chart* volvía a la primera sección al guardar,
«como si refrescara». La causa no era el refresco: el Manager no enviaba los ids y
el servidor hacía `DELETE` + `INSERT` de todas las secciones, así que cada guardado
les daba ids nuevos y la sección elegida desaparecía.

Arreglado en la causa, no en el síntoma:

- **Manager**: `collectSections()` envía el `id` de cada fila (las nuevas van sin
  id, o con el hueco vacío).
- **Servidor**: `_sb_section_items()` valida ese id (entero ≥ 1, o ausente →
  `invalid_section_id`) y `_sb_replace_sections()` pasa a `_sb_sync_sections()`:
  actualiza las filas que ya existen, inserta las nuevas y **sólo borra** las que
  faltan en el payload. Un id de otra canción no se puede secuestrar: se inserta
  como fila nueva.
- **Efecto de rebote**: se arreglan también la memoria de pliegues del chart en la
  app (`gphSongbookUi.charts` va por id de sección), la última sección visitada
  (`ui.sections`) y los enlaces sección↔log, que quedaban huérfanos con cada
  guardado.
- **Compatibilidad**: un cliente antiguo que no mande ids sigue funcionando (sus
  filas se borran y se recrean, comportamiento anterior); la app manda `PUT`
  parciales sin `sections`, así que no toca la lista.
- **Verificado sobre una copia**: alta (dos secciones) → edición con ids (ids
  conservados y charts actualizados) → quitar una y añadir otra (la superviviente
  mantiene su id, la nueva entra con otro) → id de otra canción (no se reutiliza) →
  id inválido (`invalid_section_id`).

  `chartBlockTitle()` y la nota de `chartEl()`). Sin BD, sin CSS, sin API.
