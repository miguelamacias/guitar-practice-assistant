# Reproductor de vídeo nativo — Documento de diseño

> **Estado: cerrado e integrado en `main` (v1.8.1, 2026-12-16).** El reproductor
> está en secciones/tableros, Songbook y recursos de ejercicio, y el usuario lo ha
> revisado en la app: ventana con barra propia, Large y pantalla completa
> respetando el 16:9, acento de la app.
> **Fecha:** 2026-12-16. **Base:** `main` en `d92aa2b` (1.8.0 etiquetada en
> `c922669`).
> **Ámbito:** reproductor flotante nuevo (secciones, Songbook, recursos de
> ejercicio), `server.py`, `db.py`. No toca la UI del Manager salvo los campos y
> etiquetas de los tipos nuevos.

Convención de idioma: UI, código y comentarios en inglés; este documento en
español.

## 1. Decisiones (respuestas del usuario)

| Tema | Decisión |
|---|---|
| Alcance | En los tres sitios del audio: secciones/tableros, Songbook y recursos de ejercicio |
| Formatos | mp4, m4v, webm, mov, mkv, avi, ogv, wmv, mpg, mpeg; si el códec del navegador no va: «Can't play this file» + «Open with system app» |
| Ventana | Misma anchura que el modal de YouTube (400 px) con imagen 16:9, abajo a la derecha; botón que agranda esa misma ventana a 50vw × 50vh (un cuarto de pantalla) y alterna; **barra de controles propia de una fila** al estilo de la barra de audio (play, tiempos, seek con marcas A/B, loop, A-B, velocidad, mute y pantalla completa; el botón de tamaño va a la izquierda de la cabecera, con las flechas hacia arriba-izquierda) |
| Convivencia | Un único reproductor flotante a la vez: abrir vídeo para audio y cierra YouTube, y al revés |
| Paridad | Barra propia (sin `controls` nativos: play, tiempos, seek con marcas A/B, loop, A-B y pantalla completa) + registro de reproducciones (`media_plays` con `kind='video'`). Mute y velocidad no tienen control propio: el menú del vídeo del navegador (clic derecho) los da |
| Carpetas | Tipos separados: `video` («Local video») y `video_folder` («Video folder», solo vídeos, recursivo); «Local folder» pasa a llamarse «Audio folder» (el valor de BD `folder` no cambia) |

## 2. Modelo de datos

- `section_items.kind` (texto libre) gana `video` y `video_folder`. Una carpeta
  de vídeo guarda `meta.videos` (mismo formato que `meta.songs`:
  `{path, rel, title}`), escaneada recursivamente con `os.walk`.
- **`songbook_media.kind` pierde el CHECK**: en vez de añadir `'video'` a la
  lista, la tabla se reconstruye **sin CHECK en `kind`** (los tipos válidos viven
  en `SONGBOOK_MEDIA_KINDS`, en código), para que un tipo futuro no vuelva a
  necesitar migración. Migración `_migrate_songbook_media_kind_free`, 1:1, con los
  dos índices recreados e idempotente (`CHECK (kind IN` en el SQL guardado).
  El CHECK de `role` y el de `is_primary` se conservan.
- `media_plays.kind` admite `'video'` (validaciones de `get_media_stats` y
  `add_media_play`; `_media_ref_variants` trata audio y vídeo igual).
- `_is_media_allowed` acepta `video` (ruta exacta) y `video_folder` (prefijo de
  carpeta), como ya hacía con `song`/`audio`/`folder`.
- `_resource_labels` añade la clave `/api/media?path=…` para los items `video`,
  de modo que un recurso de ejercicio de vídeo tome la etiqueta viva de su
  sección.

## 3. El reproductor (`js/videoPlayer.js`)

- `#videoModal`: misma anchura que `#youtubeModal` (400 px) con la imagen en 16:9
  (como el iframe de YouTube), cabecera (**Large/Small a la izquierda del todo**,
  título, **×**) y una **barra propia de una sola fila** abajo con las clases de
  la barra de audio (`.ap-*`) compactadas para caber en 400 px: **play/pausa**,
  tiempo actual, **seek con las marcas A/B** encima (`--p`, igual que el audio),
  duración, **Loop**, **A / B** + chip de rango (solo ocupa sitio cuando hay
  rango) y **pantalla completa**. **Sin mute ni velocidad propios**: son
  secundarios y quedan en el menú del navegador con clic derecho.
  El icono de tamaño apunta hacia arriba-izquierda, que es hacia donde crece la
  ventana. Borde `var(--accent)` para distinguirlo del modal de YouTube.
- Sin `controls` nativos (se pierden el PiP y los subtítulos del navegador): clic
  en la imagen = play/pausa, doble clic = pantalla completa. La pantalla completa
  se pide sobre el modal (`requestFullscreen`), no sobre el `<video>`; en
  `:fullscreen` la imagen ocupa todo (100vw × 100vh) y la cabecera y la barra
  flotan encima, para que la barra no recorte altura ni salgan bandas laterales.
- El alto de la ventana pequeña sale del contenido: cabecera + 400×225 (16:9) +
  barra; la imagen ocupa lo mismo que el iframe del modal de YouTube. Al agrandar
  (`is-large`) solo cambia el ancho (50vw): el alto lo pide el 16:9, así que la
  ventana crece hacia arriba sin estrechar la imagen.
- El **modal de YouTube** gana el mismo botón Large/Small (`#ytSize`, a la
  izquierda de la cabecera, cableado en `main.js` → `GPH.players.toggleYouTubeSize`):
  también pasa de 400 px a 50vw y su alto sale ahora del iframe 16:9 (el modal
  perdió el alto fijo de 265 px), así que crece igual. Vuelve a pequeño en cada
  apertura/cierre.
- Color: todo el acento de los reproductores es `var(--accent)` (el acento de la
  app), no `--accent-red`: play, seek, A/B marcado, iconos activos, hover del
  chip, botones de cerrar, borde del modal de YouTube y el degradado de la
  carátula de la barra de audio. Los estados semánticos del scrobble
  (verde/naranja/rojo) se quedan como estaban.
- `.video-modal.is-large` → `width: 50vw; height: 50vh`, misma esquina. La ventana
  arranca siempre pequeña (no se recuerda el tamaño).
- A-B loop: mismas reglas que el audio (mínimo 1 s, salto de B a A solo si se llega
  desde abajo con un paso natural, marcas por pista en `localStorage`
  `gph.videoAB:`, y loop normal desactivado mientras A-B está activo).
- Un reproductor a la vez: `videoPlayer.open()` cierra audio y YouTube;
  `GPH.players.playAudio()` y `openYouTube()` cierran el vídeo. El asistente cierra
  el vídeo al cambiar de ejercicio (con `audioCloseOnChange`) y al cambiar de
  material (`stopCurrentExerciseResource`).
- Registro de reproducciones: el módulo envía el mismo registro que el audio
  (`GPH.stats.mediaPlay` + eventos `media_start`/`media_stop`/`ab_loop_set`) con
  `kind='video'`, `ref` = ruta local y el contexto de sesión de
  `GPH.players.context()`.
- Fallback de códec: evento `error` del `<video>` → capa «Can't play this file» +
  «Open with system app» (`POST /api/open`; las extensiones de vídeo se añaden a
  `OPEN_EXTS`).

## 4. Los tres sitios

- **Secciones**: `sections.js` pinta `video` como fila `.video-trigger` (mismas
  reglas CSS que `.audio-trigger`) y `video_folder` como `subfolder-toggle` con
  bandas alternas (`meta.videos`). `videoPlayer.js` atiende cualquier
  `.video-trigger[data-url]` (no usa `.audio-trigger`, que sigue alimentando al
  reproductor de audio). En el Manager: `KIND_LABELS` nuevos, «Audio folder»,
  Browse (carpeta / fichero con filtro de vídeo), botón Rescan y lista de títulos
  editable (clave `videos` en `itemMetaFromRow`) con Preview.
- **Songbook**: `video` en `MEDIA_KINDS` y en `SONGBOOK_MEDIA_KINDS`; el Browse de
  la fila pide filtro de vídeo; «Choose…» de la lista de media deduce el tipo por
  extensión (`.mp4` → `video`, rol `reference`); `selectMedia` abre el reproductor
  flotante; el recurso `song` del asistente también reproduce su media de vídeo;
  `mediaTitle` tiene fallback «Video».
- **Recursos de ejercicio**: `buildResources` y `buildFinishResources` ofrecen los
  items `video` y cada vídeo de `video_folder` como recurso `kind='video'`.
  `applyExerciseResource` lo abre (compite con audio/YouTube por el «solo un
  backing a la vez»), `applyFinishAction` lo abre al terminar la rutina y
  `singleResourceLabel` tiene fallback «Video». Sin columna `used_video`: el
  registro queda en `media_plays`.

## 5. Servidor

- `pick_dialog(mode, audio_only, video_only)` con filtro de vídeo;
  `/api/dialog/file` acepta `{"video": true}`.
- `OPEN_EXTS` += extensiones de vídeo.
- Nada más: `/api/media` ya sirve con `Range` y `Content-Type` por `mimetypes`.

## 6. Verificación hecha

- Copia temporal de `practice.db` (`db.set_db_path`, nunca la real):
  - antes de migrar, un `kind='video'` en `songbook_media` es rechazado por el
    CHECK; después se acepta;
  - filas 1:1 (4 media, 2 canciones), `CHECK (role IN …)` conservado, índices
    `idx_songbook_media_song` y `ux_songbook_media_primary` recreados,
    `integrity_check` ok, segunda pasada de la migración sin cambios;
  - escaneo de carpeta recursivo y solo con extensiones de vídeo
    (`a.mp4`, `d.webm`, `sub/b.mkv`; el `.txt` queda fuera);
  - permisos: fichero suelto permitido solo tras crear su item `video`, fichero
    fuera de items prohibido; `refresh_item_folder` devuelve `videos`;
  - `add_media_play` / `get_media_stats` aceptan `kind='video'` (1 play);
  - SHA-256 de la BD real igual antes y después del test.
- **BD real**: backup verificado
  `backups/practice.db.pre-video-20261216-191741.bak` (831 488 bytes,
  `integrity_check` ok, 4 media / 2 canciones) y después la migración: CHECK de
  `kind` fuera, `role` conservado, índices recreados, filas intactas.
- `node --check` y `python -m py_compile` de todo lo tocado.
- **Revisado por el usuario en la app (2026-12-16)**: barra propia, marcas A/B
  en el seek, Large/Small respetando el 16:9 en ambos reproductores, pantalla
  completa y acento de la app. Fallback de códec probado con un `.avi` antiguo:
  el navegador no lo reproduce, sale «Can't play this file» y «Open with system
  app» lo abre con la aplicación asociada del sistema.

## 7. Ficheros

- Nuevo: `js/videoPlayer.js`.
- `index.html` (markup `#videoModal`, script nuevo, `?v=`), `css/styles.css`
  (`.video-modal`, cabecera, fallback; `.video-trigger` junto a `.audio-trigger`),
  `js/players.js` (cierre cruzado y `context()` exportado), `js/sections.js`,
  `js/songbook.js`, `js/practiceAssistant.js`, `js/manager.js`,
  `js/managerSections.js`, `js/managerSongbook.js`, `manager.html` (`?v=` y
  opciones del tipo), `server.py`, `db.py`.

