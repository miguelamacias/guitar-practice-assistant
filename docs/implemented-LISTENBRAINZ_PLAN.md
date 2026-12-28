# ListenBrainz junto a Last.fm — Documento de diseño

> **Estado: cerrado e integrado en `main` (v1.9.2, 2026-12-28).** ListenBrainz
> funciona junto a Last.fm (cada uno activable por separado, o los dos); probado
> con el stub del worker, los endpoints en copia y el probe de UI; el scrobble
> real a los dos servicios lo validó el usuario. Rama `feature/listenbrainz`.
> **Fecha:** 2026-12-27. **Base:** `main` en `81dbbaa` (v1.9.1).
> **Ámbito:** `listenbrainz.py` (nuevo), `scrobbling.py` (nuevo), `db.py`,
> `server.py`, `js/scrobbler.js`, `js/widgets.js`, `js/managerListenbrainz.js`
> (nuevo), `manager.html`, `index.html`. **Esquema: una tabla nueva
> (`listenbrainz_listens`); no se tocan tablas ni datos existentes.**
> Extiende y sustituye la parte de fuentes/estado del widget y del reproductor
> descrita en `docs/implemented-SCROBBLE_WIDGET_PLAN.md`.
> **Origen:** Last.fm ya no da confianza; los datos se están llevando a
> ListenBrainz. Durante la migración se quieren los dos servicios, cada uno
> activable por separado, o los dos a la vez.

Convención de idioma: UI, código, comentarios y commits en inglés; este documento
en español.

## 1. Decisiones (confirmadas)

- **Dos servicios independientes**: Last.fm y ListenBrainz, cada uno con su
  configuración, su cola y su interruptor (`enabled`). Se puede activar uno, el
  otro, o los dos; el usuario decide en el Manager.
- **Un solo punto de entrada en el servidor** (fan-out): la escucha confirmada
  por el reproductor o el widget se valida una vez y se encola en cada servicio
  activo y conectado.
- **Widget renombrado a «Scrobbler»** (`db.WIDGETS`: `{'key': 'scrobble',
  'name': 'Scrobbler'}`). La clave `scrobble` y el label del item en Tools no
  cambian: el label es dato del usuario.
- **Recent**: con ListenBrainz conectado, el historial real de LB
  (`GET /1/user/<user>/listens`, público, incluye lo scrobbleado desde otros
  clientes); si no, el registro propio de la app (`lastfm_scrobbles` en `sent`)
  como hasta ahora.
- **Mismas reglas para los dos**: MP3 local, ID3 completo, **≥ 2:00** (LB no lo
  exige; es el filtro que evita scrobblear loops de práctica) y umbral de
  escucha mitad del track o 4 min, lo que sea menor (LB lo pide igual que
  Last.fm).
- **Fuera**: `playing_now`, love/hate, MBID mapping, importar el historial de
  Last.fm a ListenBrainz, importaciones masivas.

## 2. API de ListenBrainz (verificada 2026-12-27)

Docs oficiales + pruebas en vivo contra `https://api.listenbrainz.org` (solo
HTTPS).

- **Autenticación**: *user token* (no hay OAuth ni firma). Cabecera
  `Authorization: Token <token>`. El token se copia de
  `https://listenbrainz.org/settings/` (se puede resetear allí).
- **User-Agent obligatorio** con nombre/versión/contacto; sin él pueden
  bloquear las peticiones. El formato que piden:
  `App/<versión> (<url>)` → `GuitarPracticeHub/<versión> (https://github.com/miguelamacias/guitar-practice-assistant)`.
- **Rate limit**: máximo **1 llamada por segundo** por cliente; cabeceras
  `X-RateLimit-Limit/Remaining/Reset-In` (30/min sin token; más con token);
  `429` si se supera.

### 2.1 `GET /1/validate-token`

- Sin cabecera → `400 {"code":400,"error":"You need to provide an Authorization token."}`
- Token inválido → `401 {"code":401,"error":"Invalid authorization token."}`
- Token válido → `{"code":200,"message":"Token valid","valid":true,"user_name":"<user>"}`
  (el username sale de aquí; no hay que teclearlo).

### 2.2 `POST /1/submit-listens`

Cuerpo JSON:

```json
{"listen_type": "single" | "import",
 "payload": [
   {"listened_at": 1798381828,
    "track_metadata": {
      "artist_name": "Green Day",
      "track_name": "Basket Case",
      "release_name": "Dookie",
      "additional_info": {
        "duration_ms": 182000,
        "media_player": "Guitar Practice Hub",
        "submission_client": "Guitar Practice Hub",
        "submission_client_version": "1.9.1"}}}]}
```

- `single` = exactamente **1** listen; `import` = **1–1000**. (`playing_now` va
  sin `listened_at` y queda fuera.)
- Límites: ≤ 1000 listens por petición, ≤ 10 240 bytes por listen; `listened_at`
  ≥ 1033430400 (oct-2002) y como mucho ~1 h en el futuro; ni `single` ni
  `import` tienen tope de antigüedad.
- Respuesta OK: `{"status":"ok"}`. Errores: `{"code":400|401|500,"error":"…"}`;
  `429` con `X-RateLimit-Reset-In`.
- **Deduplica en servidor** por `(listened_at, user_id, recording_msid)` (el
  msid es la huella de los metadatos) → **reenviar el mismo payload no duplica**.
- Regla de escucha (su doc): mitad del track o 4 minutos, lo que sea menor.

### 2.3 `GET /1/user/<user_name>/listens?count=25`

- **Público, sin token**. `count` (defecto 25, máx. 1000), `max_ts` / `min_ts`
  (no ambos), orden descendente.
- Respuesta: `{"payload": {"count", "latest_listen_ts", "listens": [
  {"inserted_at", "listened_at", "recording_msid",
   "track_metadata": {"artist_name", "track_name", "release_name",
                      "additional_info": {…}}}]}}`.

## 3. Datos y backend

### 3.1 `db.py`

- **Tabla nueva** `listenbrainz_listens`, calcada de `lastfm_scrobbles` (mismas
  columnas: `id`, `path`, `artist`, `track`, `album`, `duration`, `started_at`,
  `played_seconds`, `status`, `attempts`, `next_attempt_at`, `last_error`,
  `created_at`, `sent_at`) + índice `(status, next_attempt_at)`. En `SCHEMA`
  (`CREATE TABLE IF NOT EXISTS`), sin migración de datos.
- Helpers espejo: `lb_enqueue_listen(conn, item)`, `lb_pending(conn, limit,
  now=None)`, `lb_update_listen(conn, sid, status, error='', attempts=None,
  next_attempt_at=0)`, `lb_queue_counts(conn)`, `lb_get_listen(conn, sid)`,
  `lb_recent_sent(conn, limit)`.
- `scrobble_timestamp_taken(conn, ts)` **sustituye** a `lastfm_timestamp_taken`:
  mira las dos colas (`pending`/`needs_auth`) para que el `started_at` elegido
  sirva a los dos servicios.
- `WIDGETS`: `{'key': 'scrobble', 'name': 'Scrobbler'}` (antes «Last.fm
  Scrobbler»).

### 3.2 `listenbrainz.py` (nuevo, espejo de `lastfm.py` en lo que hace falta)

- Constantes y ajustes: `API_URL = 'https://api.listenbrainz.org'`,
  `USER_AGENT` con la versión real (ver `scrobbling.app_version()`), y settings
  `listenbrainz_token` (**secreto**: añadir a la lista que hace que
  `/api/settings/<key>` responda 403), `listenbrainz_username`,
  `listenbrainz_enabled`, `listenbrainz_last_error`.
- `_call(method, path, body=None, token=None, timeout=15)` → `(code, json)`;
  añade `User-Agent`, `Accept: application/json` y `Authorization: Token …`
  cuando toca; red caída → `(0, {'error': 'network', …})`.
- `status(conn)` → `{'configured': bool(token), 'token_set', 'username',
  'enabled', 'queue': lb_queue_counts, 'last_error'}`.
- `set_config(conn, data)` → `{token?, clear_token?, enabled?}`; si el token
  cambia se limpian `username` y `last_error` (como `set_config` de Last.fm).
- `disconnect(conn)` → limpia token, username y last_error.
- `validate_token(conn)` → `GET /1/validate-token`; 200 y `valid` → guarda
  `username`, borra `last_error`; 401 → lo anota; devuelve
  `{'ok': bool, 'valid': bool, 'username': str, 'error': str}`.
- `submit_listens(token, rows)` → `POST /1/submit-listens`:
  - `listen_type`: `'single'` si `rows` trae 1, `'import'` si trae varios
    (`LB_MAX_BATCH = 50`).
  - Por fila: `listened_at = started_at`; `track_metadata`: `artist_name`,
    `track_name`, `release_name` (solo si `album`), `additional_info`:
    `duration_ms` (solo si `duration > 0`), `media_player`, `submission_client`
    (`Guitar Practice Hub`), `submission_client_version`.
- `recent_listens(conn, limit=25)` → `GET /1/user/<username>/listens?count=N`
  (sin token; `N` acotado 1–50, defecto 25); salta entradas sin `listened_at`;
  devuelve `{'ok': True, 'tracks': [{'artist', 'track', 'album',
  'played_at'}]}` o `{'ok': False, 'error': …}`.
- `class ListenBrainzWorker(threading.Thread)` — mismo patrón que
  `LastfmWorker` (`_stop_event`, `_wake`, `tick` de 30 s, `wake()` al encolar):
  - `lb_pending(conn, 50)`; si no hay filas → 30 s.
  - Lote → `submit_listens`; lectura del resultado:
    - `200` → todas las filas `sent`.
    - `401` → `needs_auth` con el mensaje (no se borra el token; el Manager lo
      muestra y al corregirlo se limpia);
    - `429` → `pending` con `next_attempt_at = now + max(1, Reset-In)`;
    - `400`/`422` → `failed` con el mensaje (permanente, como los errores
      permanentes de Last.fm);
    - red (`code == 0`) o `5xx` → `pending` con backoff (sin quemar intentos
      cuando `code == 0`, igual que `LastfmWorker._transient`).
  - Tras un envío, espera ≥ 1 s antes de la siguiente llamada (límite 1 rps).

### 3.3 `scrobbling.py` (nuevo coordinador)

- `app_version()` → lee `VERSION` de `js/settings.js` una vez (regex), con
  `'0'` de reserva; `user_agent()` = `GuitarPracticeHub/<versión> (<url>)`.
  `lastfm.USER_AGENT` pasa a usar también esta versión (hoy tiene `1.5.6` a
  fuego).
- `active_services(conn)` → subconjunto de `['lastfm', 'listenbrainz']`:
  - `lastfm`: `lastfm_enabled` ≠ `'0'` y hay `api_key`, `api_secret` y `session`;
  - `listenbrainz`: `listenbrainz_enabled` ≠ `'0'` y hay `token`.
- `prepare_play(conn, data)` — lo mismo que hace hoy `lastfm.prepare_scrobble`
  (MP3 local permitido, ID3 con artist/title/album, duración ≥
  `MIN_DURATION` 120 s, `played_seconds` ≥ mitad o 4 min, `started_at` en el
  pasado y no más de 14 días) → un único `started_at` (con
  `scrobble_timestamp_taken`) y el mismo `id` (`play_id`) en cada cola activa.
  Respuesta: `{'queued': {'lastfm': bool, 'listenbrainz': bool}, 'ids': {…},
  'reason': 'no_service'}` (con `no_service` si no hay ninguno activo, y el
  resto de `reason` actuales si la escucha no vale).
- `queue_manual(conn, data)` — validación de hoy (`artist`/`title`
  obligatorios, `album`, `duration`, `path` opcionales; `id = 'manual-' +
  uuid4().hex`) y fan-out a las colas activas; 422 `missing_fields` si faltan.
- `status_of(conn, sid)` → `{'id', 'lastfm': {'status','last_error'}|None,
  'listenbrainz': {'status','last_error'}|None}`.

### 3.4 `server.py`

Workers: `LASTFM_WORKER` (como hoy) + `LB_WORKER = listenbrainz.ListenBrainzWorker()`
arrancado y parado en los mismos sitios (`main`, `/api/shutdown`).

Rutas **de escucha** (sustituyen a las de `/api/lastfm/*` que usaban el
reproductor y el widget; sus únicos clientes en el repo son `js/scrobbler.js` y
`js/widgets.js`):

| Ruta | Respuesta |
|---|---|
| `GET /api/scrobble/status` | `{'services': {'lastfm': <lastfm.status>, 'listenbrainz': <lb.status>}, 'active': ['lastfm', …], 'min_duration': 120}` |
| `GET /api/scrobble/track-meta?path=&duration=` | igual que hoy `/api/lastfm/track-meta` |
| `POST /api/scrobble` | play del reproductor → fan-out; `wake()` de los workers con fila nueva; `{'queued': {'lastfm': …, 'listenbrainz': …}, 'ids': …}` (200) o `reason` en `queued: False` |
| `POST /api/scrobble/manual` | `{artist, title, album?, duration?, path?}` → fan-out; 200 `{queued, ids}` o 422 `missing_fields` |
| `GET /api/scrobble/recent?limit=25` | `{'ok': True, 'source': 'listenbrainz'|'app', 'tracks': [...]}`: LB si hay `username` (público, sin token); si no, `lastfm.recent_tracks` actual |
| `GET /api/scrobble/status?id=` | `{'id', 'lastfm': {status, last_error}|None, 'listenbrainz': {…}|None}` (404 si el id no está en ninguna cola) |

Rutas **del Manager** para ListenBrainz (nuevas, junto a las `/api/lastfm/*` de
configuración que se quedan como están):

| Ruta | Respuesta |
|---|---|
| `GET /api/listenbrainz/status` | `listenbrainz.status(conn)` |
| `POST /api/listenbrainz/config` | `{token?, clear_token?, enabled?}` → status |
| `GET /api/listenbrainz/validate` | `listenbrainz.validate_token(conn)` |
| `POST /api/listenbrainz/disconnect` | limpia y devuelve status |

Se **retiran** `/api/lastfm/scrobble`, `/api/lastfm/scrobble-manual`,
`/api/lastfm/scrobble-status`, `/api/lastfm/track-meta`, `/api/lastfm/mp3s`,
`/api/lastfm/recent` (no quedan clientes). Se quedan `/api/lastfm/status`,
`/api/lastfm/config`, `/api/lastfm/auth/start`, `/api/lastfm/auth/status`,
`/api/lastfm/disconnect`.

### 3.5 Esquema y backup

Esquema (`CREATE TABLE IF NOT EXISTS` de `listenbrainz_listens`): por la norma
de BD, **permiso, backup lógico verificado y copia de prueba** antes de tocar la
BD real, con el workflow `db-migrate`:

```
python scripts/db_migrate.py backup listenbrainz
# probar en una copia (GPH_DB) y comprobar la tabla
python scripts/db_migrate.py migrate listenbrainz
```

No hay migración de datos: las filas existentes de `lastfm_scrobbles` se quedan
como están; la tabla nueva nace vacía.

## 4. Manager: tarjeta ListenBrainz

En `manager.html`, junto a la tarjeta «Last.fm scrobbling» (que se queda igual;
su texto añade una línea: los dos servicios son independientes y se activa el
que se use):

- `<h2>ListenBrainz</h2>` + texto: «Scrobbles to your ListenBrainz profile with
  your **user token** (no API key): copy it from
  `listenbrainz.org/settings`. The token is stored in the local database and is
  never returned to the browser.»
- Campos y botones (ids nuevos): `#lbToken` (password) + `#lbTokenShow`
  (Show), `#lbSaveBtn` (Save), `#lbValidateBtn` (Test token),
  `#lbDisconnectBtn` (Disconnect), `#lbEnabled` (checkbox «Enable
  scrobbling»), `#lbStatus` (estado).
- `js/managerListenbrainz.js` (nuevo, espejo de `managerLastfm.js` sin el
  sondeo de OAuth): carga status, guarda config, **Test token** llama a
  `/api/listenbrainz/validate` y muestra `Token valid · user: <name>` o el error
  (401 → «Invalid token»), Disconnect limpia; Enable guarda al cambiar.
- Estado (`#lbStatus`): `Token saved · <username> · <N> sent · <N> pending ·
  last error: …` (solo lo que haya).
- Guardar el token dispara también `validate` para rellenar el username sin
  tener que pulsar Test (si falla, se muestra el error y no se guarda el
  username).

## 5. Widget «Scrobbler» y reproductor

### 5.1 Widget (`js/widgets.js`, `initScrobbleWidget`)

La interfaz no cambia (pestañas **App songs / Recent / Manual**, filtro, lista,
formulario, `↻`, estilos y medidas del `implemented-SCROBBLE_WIDGET_PLAN.md`);
cambian las fuentes de datos y los textos de estado:

- Al montar: `GET /api/scrobble/status` → si `active` está vacío:
  - ninguno configurado (`!services.lastfm.configured && !services.listenbrainz.configured`):
    `No scrobbler is configured — Manager → Settings → Last.fm or ListenBrainz.`
  - configurado pero ninguno activo (sin conexión/sesión o apagado):
    `No scrobbler is active — connect or enable Last.fm / ListenBrainz in Manager → Settings.`
  - con al menos uno en `active`: se muestra el cuerpo y se cargan
    `/api/scrobble/mp3s` y `/api/scrobble/recent?limit=25`.
- **Recent**: `GET /api/scrobble/recent?limit=25` (el servidor decide la fuente:
  LB si hay username; si no, registro propio). Sin cambios visibles; mismo texto
  de vacío (`No recent scrobbles.`) y de error.
- **Scrobble** y `↻`: `POST /api/scrobble/manual` → `{queued: {lastfm,
  listenbrainz}, ids: {…}}`; se sondea `GET /api/scrobble/status?id=` hasta que
  cada servicio con `id` esté en estado terminal o se agote la espera:
  - todos `sent` → `Scrobbled: Artist — Track (Last.fm, ListenBrainz)` (solo los
    servicios en los que se encoló), clase `is-ok`;
  - alguno `ignored`/`failed`/`needs_auth` → mensaje de error con el nombre del
    servicio y su `last_error`: `ListenBrainz: <error>` (clase `is-err`);
  - agotado el sondeo → `Still queued — it will be sent when Last.fm / ListenBrainz answers`.
- Validación del formulario igual (`Artist and title are required`).
- El `aria-label`/títulos no mencionan Last.fm: `Scrobble again — <Artist> — <Track>`.

### 5.2 Reproductor (`js/scrobbler.js`, icono `#apScrobble`)

- `refreshStatus` → `GET /api/scrobble/status`; el servicio está «activo» si
  `active.length > 0`; `min_duration` sale del mismo payload.
- Mensajes del icono:
  - activo: `Scrobbling (Last.fm, ListenBrainz): active — "A — T" will scrobble after 2:31`
  - sin servicio activo: `Not scrobbling — no scrobbler active (Manager → Settings)`
  - el resto igual que hoy (MP3 local, tags, duración, umbral).
- `POST /api/scrobble` con `{play_id, url, duration, played_seconds,
  started_at}`; `queued.lastfm || queued.listenbrainz` (o `duplicate`) →
  `on`/`Scrobble queued`; si no, el `reason` de siempre.
- `GET /api/scrobble/track-meta` en lugar de `/api/lastfm/track-meta`.
- **Glifo del icono** (`index.html` + `css/styles.css`): fuera el logo de Last.fm;
  un símbolo genérico **broadcast** (punto + dos pares de ondas, trazo 1.8) en
  la caja de 30 px y con el icono de 20 px, a juego con `.ap-icon-btn`; los
  colores de estado y los tooltips con los servicios activos no cambian.

## 6. Archivos y versiones

- `listenbrainz.py`, `scrobbling.py`, `js/managerListenbrainz.js`: nuevos.
- `db.py`: tabla + helpers `lb_*`, `scrobble_timestamp_taken`, `WIDGETS` →
  «Scrobbler».
- `lastfm.py`: `USER_AGENT` con la versión real; `recent_tracks` se queda (lo
  usa `/api/scrobble/recent` como fallback); `prepare_scrobble` y
  `queue_manual_scrobble` se retiran (los sustituye `scrobbling.py`).
- `server.py`: rutas nuevas y retiradas, `LB_WORKER`, `listenbrainz_token` en
  los secretos de `/api/settings/<key>`.
- `js/widgets.js`, `js/scrobbler.js`: fuentes y textos.
- `manager.html`: tarjeta ListenBrainz + `<script src="js/managerListenbrainz.js?v=1">`.
- `index.html`: bumps de `widgets.js`, `scrobbler.js` (y de los assets que
  toque al implementar; `styles.css` solo si hace falta).
- Al cerrar: este doc pasa a `implemented-LISTENBRAINZ_PLAN.md`.

## 7. Verificación (al implementar)

### 7.1 Esquema

- `python scripts/db_migrate.py backup listenbrainz` (verificado, ruta anotada)
  y `migrate`; probar antes en una copia (`GPH_DB`) comprobando que la tabla
  nueva existe y que `lastfm_scrobbles` queda intacta (209 `sent`).

### 7.2 Endpoints y worker contra copia temporal (servidor 8031, `GPH_DB`)

- `/api/listenbrainz/status` sin token → `configured: false`; `config` guarda el
  token; `validate` con token falso → `{ok: false, valid: false}` con el mensaje
  de LB (401); sin token → error de «falta Authorization».
- **Stub HTTP local** (script temporal, `listenbrainz.API_URL` apuntando a un
  `http.server` de prueba) para el worker sin tocar internet:
  - captura del cuerpo: `listen_type` (`single` con 1 fila, `import` con varias),
    `listened_at`, `track_metadata` (`artist_name`, `track_name`,
    `release_name` solo con álbum, `additional_info.duration_ms` solo con
    duración, `submission_client`/versión), cabeceras (`Authorization: Token …`,
    `User-Agent` con la versión real);
  - `200 {"status":"ok"}` → `sent`; `401` → `needs_auth`; `429` con
    `X-RateLimit-Reset-In: 5` → `pending` y `next_attempt_at ≈ now+5`; `400` →
    `failed` con el mensaje; conexión caída → `pending` con backoff y sin subir
    `attempts`.
- **Fan-out**: con las dos colas activas, `POST /api/scrobble/manual` crea una
  fila en cada tabla con el mismo id; con solo LB, `lastfm_scrobbles` no cambia;
  con solo Last.fm, `listenbrainz_listens` no cambia; con ninguno activo → sin
  filas y `reason: 'no_service'`; `timestamp` repetido → `+1 s` en ambas.
- `GET /api/scrobble/recent`: sin username → `source: 'app'`; con username →
  `source: 'listenbrainz'` y filas parseadas (lectura real, es público).
- `GET /api/scrobble/status?id=` → estados de los dos servicios; id desconocido →
  404.

### 7.3 Probe de UI (copia + 8031, `fetch` simulado para `/api/scrobble/*`)

- Con `active: []` y ambos configurados → nota «No scrobbler is active…», cuerpo
  oculto; sin ninguno configurado → nota «No scrobbler is configured…».
- Con un solo servicio activo (p. ej. solo ListenBrainz) → cuerpo visible,
  mismas medidas que el doc del widget (sin regresiones: alturas, alineación,
  solapes, desbordes) y mensaje `Scrobbled: A — T (ListenBrainz)`.
- Con los dos → mensaje `(Last.fm, ListenBrainz)`; si uno falla → error con el
  nombre del servicio.
- Reproductor: con el stub de `/api/scrobble/status`, comprobar los títulos del
  icono (activo con uno / con los dos / ninguno).

### 7.4 Prueba del usuario (lo que necesita su cuenta)

1. Manager → pegar el token de ListenBrainz → **Test token** → `Token valid ·
   user: <name>`; Enable.
2. Widget → **Scrobble** → aparece en `listenbrainz.org/user/<name>`.
3. Con los dos activos, un scrobble llega a Last.fm y a ListenBrainz.
4. Apagar Last.fm → los nuevos solo van a ListenBrainz.
5. Recent muestra el historial de ListenBrainz.

## 8. Riesgos y casos límite

- **1 llamada/s**: el worker espacia los envíos (≥ 1 s) y en `429` espera el
  `Reset-In`; lotes de 50 (muy por debajo de 1000).
- **Reintentos**: LB deduplica por `(listened_at, user, msid)` → reenviar el
  mismo payload no duplica. Dos manuales del mismo tema en el mismo segundo se
  colapsarían en LB → el `started_at` único entre colas lo evita.
- **Token**: guardado en la BD local como los secretos de Last.fm; bloqueado en
  `/api/settings/<key>` (403); nunca se devuelve al navegador.
- **Token revocado**: las filas quedan `needs_auth`, el Manager y el widget
  muestran el error; Last.fm sigue funcionando (y al revés). Al corregir el
  token se limpia `last_error` y se despierta el worker.
- **User-Agent**: LB puede bloquear sin UA informativo; la versión sale de
  `js/settings.js` (no hardcodear).
- **Recent sin username** (token guardado pero sin validar): fallback al
  registro propio.
- **Datos**: nada retroactivo; lo que ya está en `lastfm_scrobbles` se queda y
  desde la activación de LB se encola en los dos.
- **Retirada de rutas `/api/lastfm/scrobble*`**: hacerlo en el mismo commit que
  `js/scrobbler.js` y `js/widgets.js`.
- El nombre del widget (`WIDGETS`) no renombra el label de un item ya añadido
  (dato del usuario): si se quiere «Scrobbler» en Tools, se renombra en el
  Manager.

## 9. Fuera de alcance

- `playing_now` (subidas «sonando ahora»).
- Love/hate feedback (`/1/feedback`).
- MBID mapping / `recording_mbid` (se envía solo lo que hay: artist, track,
  release, duración).
- Importar a LB el historial de Last.fm o de la cola antigua.
- Importaciones masivas (`import` de más de 50), subida de escuchas desde la app
  de escritorio.
- Cambios en el widget más allá de textos/fuentes (la UI no cambia).




