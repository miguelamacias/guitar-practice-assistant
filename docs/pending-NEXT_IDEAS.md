# Siguientes ideas: copia completa, práctica fuera de la app, notas por ejercicio, búsqueda global y uso desde la tablet

> **Estado:** ideas sin implementar. Nada de esto está aprobado ni tiene fecha.
> **Fecha:** 2026-12-15. **Base:** `main` en `c922669` (v1.8.0). El §5 (tablet) se
> apuntó el 2026-12-16, tras probar la app desde otro dispositivo. Los §§6 y 7 se
> apuntaron el 2027-01-01 (auditoría de `/api/media` y reintento de scrobbles
> fallidos).
> **Origen:** repaso de huecos reales al cerrar la rama `feature/manager-ux`:
> qué le falta a la app que no sea cosmético. Lo descartado está en §8.

Convención de idioma: UI, código, comentarios y commits en inglés; este documento
en español.

Van ordenadas por utilidad; los §§6 y 7 se añadieron después (endurecimiento) y
van al final. Ninguna es urgente, y las tres primeras no cambian la arquitectura.

---

## 1. Copia de seguridad completa: descargar, exportar todo y restaurar

> **Hecho en v1.9.5** (2027-01-01). Plan y verificación en
> `docs/implemented-DATA_BACKUP_PLAN.md`. Tres diferencias respecto a lo escrito abajo:
> restaurar funciona en cualquier servidor (la copia previa va junto a la BD en
> uso: `backups/` para la real, la carpeta de la copia en un `GPH_DB`), el export
> JSON excluye los secretos de scrobbling y el historial va con `?sessions=1`.

### Utilidad

Es el único hueco que protege algo hoy irrecuperable: `practice.db` guarda todo el
historial de práctica. La app ya hace copias, pero no hay forma de **llevártelas**
ni de **volver atrás** desde la UI.

### Cómo está hoy

- `db.py::backup_db(keep=BACKUP_KEEP)` (`BACKUP_KEEP = 7`) escribe
  `backups/practice-backup-YYYYMMDD.db` con `VACUUM INTO`. Solo se llama desde
  `init_db()`, es decir, **al arrancar el servidor**, y como mucho una vez al día
  (`if os.path.exists(target): return target`). Si el servidor se queda semanas
  encendido no hay copias nuevas; y si el fichero ya estaba corrupto al arrancar,
  siete reinicios rotan las siete copias buenas. Las `-pre-*` hechas a mano no se
  rotan nunca.
- `GET /api/export/sessions.csv` y `GET /api/export/items.csv` (`db.py::export_csv`)
  con los botones `#exportSessionsBtn` / `#exportItemsBtn` de la tarjeta
  **Data & backups** (vista About del Manager). Son de solo lectura para una hoja
  de cálculo: no sirven para reconstruir la app.
- No existe: listado de copias en la UI, descarga, export completo en JSON ni
  restauración.

### Cómo iría

En la tarjeta **Data & backups**:

- **Download backup** → `GET /api/backup/download`: `VACUUM INTO` a un temporal
  (`practice-download-YYYYMMDD-HHMMSS.db`), se sirve con
  `Content-Disposition: attachment` y se borra al terminar. Así la copia incluye lo
  último y no toca la copia diaria ni su rotación (la diaria se salta si ya existe).
- **Lista de copias** → `GET /api/backup/list`: nombre, tamaño y fecha de lo que
  hay en `backups/` (incluidas las `-pre-*`), con Download por fila.
- **Restore** → `POST /api/backup/restore` con `{"name": "<fichero de backups/>"}`.
  Secuencia obligatoria: comprobar que el fichero abre con `sqlite3`, pasa
  `PRAGMA integrity_check` y tiene las tablas esperadas (`routine_sessions`,
  `sections`, `settings`); copiar el `practice.db` actual a
  `backups/practice-before-restore-YYYYMMDD-HHMMSS.db`; sustituir el fichero; borrar
  `practice.db-wal` y `practice.db-shm` si existen; reabrir. En sandbox se rechaza
  (`_sandbox_mode()`): nunca restaura sobre la BD real por accidente.
- **Export all (JSON)** → `GET /api/export/all.json`: volcado lógico de las tablas
  de usuario (rutinas y slots, catálogo y paths, secciones/items/grupos, guitarras
  y cambios de cuerdas, cancionero, `settings`, recordatorios). Legible y portable.
  El historial de sesiones aparte con `?include=sessions`: es la mayor parte del
  peso y no siempre se quiere.

### Decisiones y riesgo

- Restaurar toca datos del usuario: la copia previa obligatoria y una confirmación
  bloqueante («This replaces the current database; a copy of the current one is
  saved first») no son opcionales.
- No hay migración de esquema: se sustituye el mismo fichero, así que la operación
  es reversible con la copia previa.

### Coste

Pequeño-medio: endpoint de descarga y listado, `export_all_json` (mismo patrón que
`export_csv`) y restore con la secuencia de arriba, más dos botones y una lista en
el Manager.

---

## 2. Registro manual de práctica

### Utilidad

Hoy las estadísticas solo miden lo que pasa por el asistente. El ensayo con el
grupo, una clase o un rato sin timer no se pueden apuntar, así que la foto de
«cuánto practico» queda incompleta.

### Cómo está hoy

- Las sesiones nacen solo del asistente (`POST /api/sessions/start`,
  `db.py::start_session`): `routine_sessions` con `kind = 'routine' | 'free'`
  (comentario del esquema, sin CHECK), `routine_id` opcional, `status open |
  finished | abandoned`, y sus `routine_session_items` (`state timed | untimed |
  skipped`, `completed_by = timer | manual | skip`).
- `db.py::session_stats` agrega directamente de `routine_sessions`: totales
  (`practiced_seconds`, `real_seconds`, `wall_seconds`, `planned_seconds`),
  `daily` y heatmap con `status='finished'`, `activity` y `days_practised` con
  `real_seconds > 0`.
- `js/practiceHistory.js::kpiCards` pinta los KPIs: adherencia =
  `finished / sessions`, Practised = `real / planned`.
- El cancionero tiene su log diario por canción, que no suma aquí.

### Cómo iría

- **UI**: botón **Log practice** en la vista de rutinas (o junto al historial) con
  fecha, minutos, rutina opcional (o área) y nota corta.
- **Datos**: una fila en `routine_sessions` con `kind='manual'`, `routine_name` =
  la rutina o `(manual)`, `note` = la nota, `status='finished'`, `started_at` = la
  fecha a medianoche local pasada a UTC, `finished_at = started + minutos`,
  `practiced_seconds = real_seconds = wall_seconds = minutos * 60`,
  `planned_seconds = 0` y contadores `n_*` a 0. **Sin cambio de esquema**: `kind`
  es texto libre. Opcional: añadir un item con `completed_by='manual'` si se quiere
  que aparezca en los rankings por ejercicio o área.
- **Efecto en las stats**: `daily`, `activity`, `days_practised` y el heatmap lo
  recogen solos. Hay que decidir dos cosas al implementar: (a) la adherencia
  `finished/sessions` lo contaría como sesión terminada, que es razonable;
  (b) `Practised vs planned` se iría a 100 % con las manuales, así que ese ratio
  debe calcularse sobre las sesiones no manuales (o la manual debe llevar
  `planned_seconds = practiced_seconds`).
- **Edición**: solo las manuales se pueden editar o borrar; las del asistente no.
  Validación: de 1 minuto a 12 horas y fecha no futura.
- La tabla del historial puede marcarlas con un badge `manual` para distinguirlas.

### Coste

Medio: `db.py` (alta y retoque del ratio en `session_stats`), `server.py`
(`POST /api/sessions/manual` o `/api/sessions` con `kind`), formulario en la app y
un detalle en `practiceHistory.js`.

---

## 3. Notas por ejercicio y por paso de path

> **Nota del ejercicio en el asistente:** implementada en v1.8.2; plan y notas
> de cómo quedó (ajustes de espacio, caja con editor en línea, icono, hover) en
> `docs/implemented-EXERCISE_NOTE_PLAN.md`. La nota por paso de path sigue aquí
> como idea aparte.

### Utilidad

El «en qué estaba trabajando» pegado a la cosa que practicas: «90 bpm, se me va el
cambio a G». Las notas rápidas (widget) son globales y el cancionero tiene su log,
pero un ejercicio no tiene dónde guardar eso.

### Cómo está hoy

- `catalog_path_steps.note` existe en el esquema **sin UI**:
  `docs/implemented-CATALOG_PATHS_PLAN.md` §13 lo dejó fuera de alcance.
- `catalog_exercises` solo tiene `name` y `description` (la descripción larga que
  ya se enseña en el Manager y en el asistente).
- El asistente enseña `exDescription` y, si el slot tiene path, el selector se
  limita a los ejercicios de ese path.

### Cómo iría

- **Nota del ejercicio**: `catalog_exercises.note TEXT NOT NULL DEFAULT ''`
  (columna aditiva por `_migrate`, como las anteriores; antes de tocar el esquema,
  backup verificado y permiso). Campo en la ficha del ejercicio, con autoguardado
  en `change` como el resto del Manager desde F1, y texto corto (p. ej. 500
  caracteres). Es distinta de la descripción: la descripción explica el ejercicio,
  la nota dice «dónde estoy con él».
- **Nota del paso**: usar `catalog_path_steps.note`, editable en el editor del path
  y visible en el Manager. Es texto fijo del usuario, no un estado de maestría (el
  «next step» automático sigue fuera de alcance).
- **En el asistente**: mostrar la nota del ejercicio (y la del paso cuando toque)
  discretamente bajo el nombre o la descripción, sin empujar el timer.
- **No snapshotear** la nota en `routine_session_items`: es texto vivo del
  ejercicio; el historial ya guarda el nombre.

### Coste

Medio-pequeño: una columna con migración y backup, un campo en la ficha y el
render en el asistente.

---

## 4. Búsqueda global

### Utilidad

Con catálogo, paths y cancionero creciendo, «¿en qué pestaña estaba eso?» se vuelve
un ir y venir. Un `Ctrl+K` que encuentre y seleccione la cosa es lo que falta para
moverse rápido.

### Cómo está hoy

- Hay búsqueda dentro de cada lista: `#catSearch` (catálogo de ejercicios) y
  `#sbSearch` (cancionero). Nada en rutinas, secciones, paths, guitarras ni ajustes,
  y nada en la app.
- El Manager ya tiene cargados rutinas, catálogo, paths, secciones e items y
  guitarras; las canciones salen de `GET /api/songbook/songs`.

### Cómo iría

- `Ctrl+K` (o `/` fuera de un input) abre una paleta en el Manager; `Esc` cierra.
- Índice **en cliente** con los datos ya cargados, sin endpoint nuevo en la primera
  fase: rutinas, ejercicios, paths, secciones e items, guitarras, canciones y
  ajustes por nombre. Resultados agrupados, filtrado mientras se escribe, `↑↓` y
  `Enter`.
- Al elegir: cambiar a la pestaña, seleccionar la fila y enfocar el campo de nombre
  (el mismo gesto que los flujos de creación desde F3).
- Fase 2, solo si el índice en cliente se queda corto (notas, artistas, texto de
  las descripciones): `GET /api/search?q=` en `db.py`.

### Coste

Medio: todo front-end en la primera fase; el endpoint, solo si hace falta después.

---

## 5. Uso desde otro dispositivo (tablet)

### Estado

Probado el 2026-12-16: el loop principal (asistente, timer, secciones, widgets)
funciona bien en la tablet y la interfaz de escritorio se ve cómoda en su pantalla.
No se usa a diario: la guitarra y el ampli están junto al PC, así que la app se
queda en el PC. Queda apuntado por si vuelven las ganas.

### Receta que funciona (para probarlo otro día)

El servidor escucha solo en `127.0.0.1:8001` (`server.py`, `main()`), no hay login y
el docroot es la carpeta padre, así que la URL remota es
`http://<IP-del-PC>:<puerto>/PracticeAssistant/index.html`. Se llega con un
`portproxy` a **un puerto externo distinto** más una regla de firewall (PowerShell
como administrador):

```powershell
netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=8002 connectaddress=127.0.0.1 connectport=8001
New-NetFirewallRule -DisplayName "Guitar Practice Hub (LAN)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8002 -Profile Any -RemoteAddress LocalSubnet
```

- **Trampa**: con el mismo puerto (`0.0.0.0:8001` → `127.0.0.1:8001`) el proxy se
  reenvía a sí mismo (bucle, la conexión «termina de forma inesperada») e impide que
  Python reserve su 8001: se pierde también `localhost`. Con puerto externo
  distinto (8002) no pasa.
- `-Profile Any` porque la Wi-Fi de casa estaba en perfil Público;
  `-RemoteAddress LocalSubnet` limita la regla a la red local.
- Deshacer:
  `netsh interface portproxy delete v4tov4 listenaddress=0.0.0.0 listenport=8002` y
  `Remove-NetFirewallRule -DisplayName "Guitar Practice Hub (LAN)"`.
- En la tablet: navegador y `http://<IP-del-PC>:8002/PracticeAssistant/index.html`,
  misma Wi-Fi (sin red de invitados ni aislamiento de clientes).
- **Seguridad**: sin autenticación, cualquier dispositivo de la LAN puede leer y
  escribir la API, descargar ficheros servidos (incluido `practice.db` por
  `/api/media`, hallazgo nº 1 de `docs/AUDIT_2026-12-02.md`) y llamar a
  `/api/shutdown` o `/api/open`. Solo para pruebas puntuales en casa; nunca a
  Internet.

### Qué funciona y qué no en remoto

- Funciona: asistente y timer, secciones y widgets (metrónomo y batería son Web
  Audio en el cliente), audio y PDFs (los sirve el host), Songbook, estadísticas y
  Manager.
- Se nota raro: los ficheros locales (`kind: 'file'`: PDF, `.gp`, `.xlsx`) se abren
  en el PC, porque `POST /api/open` hace `os.startfile` y `winflash` en la máquina
  del servidor; los botones Browse (`/api/dialog/file` y `/api/dialog/folder`)
  abren el diálogo Tk también en el PC.
- `localStorage` es de cada navegador (pestaña activa del Manager, plegados,
  tooltip de última rutina); la sesión en curso sí se recupera con
  `GET /api/sessions/active`.

### Idea: detectar cliente local o remoto y cambiar el comportamiento

Se puede, con matices:

- Señales en el servidor: `self.client_address` (hoy sin usar en `server.py`) y la
  cabecera `Host`. En el cliente: `location.hostname`.
- **Con `portproxy` la IP no sirve**: el proxy conecta desde 127.0.0.1, así que
  todos los clientes llegan como 127.0.0.1. La IP solo distingue si el servidor
  escucha en la LAN directamente (`0.0.0.0`). La cabecera `Host` sí distingue en
  los dos montajes (`localhost:8001` en el PC, `192.168.1.52:8002` en la tablet).
- Regla propuesta: local = `client_address` loopback **y** hostname del `Host` en
  `localhost` / `127.0.0.1` / `[::1]` (el `Host` es falsificable, pero aquí sirve
  para elegir comportamiento, no como control de acceso).
- Si es remoto: `/api/open` no abre nada en el host y devuelve
  `{ok: true, remote: true, url: '/api/media?path=…'}`; el frontend abre esa URL en
  pestaña nueva (PDF, imágenes y texto ya se sirven `inline`; los `.gp` y `.xlsx` se
  descargan en la tablet). Los diálogos responden error y el Manager saca un toast
  en vez de abrir Tk en el PC; opcionalmente `/api/shutdown` solo desde local.
- Puntos de llamada: `js/sections.js::openLocalFile`, `js/songbook.js::openResource`
  y `js/practiceAssistant.js::openLocalFile`; diálogos:
  `js/managerSections.js::choosePath` y `js/managerSongbook.js::pickFile`. Servidor:
  `Handler`, `_open_path`, `/api/dialog/*` y `/api/shutdown`.
- Alternativa mínima: solo cliente (`location.hostname` en esos tres sitios), sin
  tocar el servidor; el PDF se abriría en pestaña igual, pero `/api/open` seguiría
  disponible para clientes remotos.
- Decisiones abiertas: servidor o cliente; si `/api/open` devuelve URL o 403 en
  remoto; qué hacer con los diálogos (toast o botón deshabilitado); si restringir
  `/api/shutdown`.

---

## 6. Endurecer `/api/media` (hallazgo 1 de la auditoría)

### Utilidad

Cerrar el único hallazgo de seguridad de `docs/AUDIT_2026-12-02.md` que sigue
abierto: `/api/media` sirve cualquier fichero de la carpeta padre, con su tipo, sin
preguntar qué es.

### Cómo está hoy

- `_is_media_allowed()` (`db.py`) da por bueno **todo** lo que cuelga de `ROOT`
  («Guitar Resources») sin mirar la extensión; solo consulta `section_items` para
  rutas de fuera. `_serve_media` (`server.py`) no filtra por tipo y se atiende
  antes que el `_is_blocked()` de estáticos (`.db`, `.py`).
- Comprobado el 2027-01-01 contra el servidor real:
  `/api/media?path=PracticeAssistant/db.py` → 200 `text/x-python`;
  `…/practice.db` → 200 con cabecera `SQLite format 3`; `…/js/main.js` → 200.
  `/api/cover` sí está cerrado (exige `.mp3`).
- Hoy el riesgo es bajo (el servidor escucha en local), pero cualquier página del
  navegador puede pedir `127.0.0.1:8001/api/media?path=…`; si algún día se usa en
  remoto (§5) deja de ser teórico.

### Cómo iría

- En `_serve_media`, lista blanca de extensiones: audio y vídeo que reproduce la
  app + `OPEN_EXTS` (`server.py`, lo que el cancionero abre); el resto, 403/415.
- Hallazgo 5 de la misma auditoría: cada petición a `/api/media` (cada `Range` al
  buscar en el audio) abre conexión y lee entera `section_items`; cachear la lista
  permitida e invalidarla cuando cambie `section_items`.
- De paso, hallazgo 13: `datetime.utcnow()` (`server.py`) está deprecado desde
  Python 3.12 → `datetime.now(timezone.utc)`.

### Coste

Pequeño: una tupla de extensiones y una comprobación en `_serve_media`, más el
`utcnow`. La caché de rutas permitidas es aparte y opcional.

---

## 7. Reintentar scrobbles fallidos

### Utilidad

Que un fallo definitivo de Last.fm o ListenBrainz no pierda listens para siempre.

### Cómo está hoy

- Colas en `lastfm_scrobbles` y `listenbrainz_listens` con `status` `pending`,
  `sent`, `ignored`, `failed`, `needs_auth`.
- Un fallo transitorio vuelve a `pending` con backoff creciente y pasa a `failed`
  a la 5ª (`lastfm.py::_transient`); un error permanente va a `failed` directo
  (`lastfm.py::_permanent`, `listenbrainz.py` 4xx). Token o sesión caducados son
  `needs_auth` y sí vuelven solos al re-autenticar.
- Los workers solo piden `pending` y `needs_auth` (`db.lastfm_pending`,
  `db.lb_pending`): **`failed` no se reintenta nunca**. La tarjeta del Scrobbler
  cuenta «N failed» en la cola, pero no hay botón ni ruta para reenviarlos.
- En la BD el 2027-01-01: 259 scrobbles de Last.fm y 48 listens de ListenBrainz,
  todos `sent`; 0 `failed` (es prevención, no una pérdida en curso).

### Cómo iría

- Botón **Retry failed** en cada tarjeta de scrobbling →
  `POST /api/lastfm/retry_failed` y `POST /api/listenbrainz/retry_failed`: ponen
  esos `failed` en `pending` con `attempts=0, next_attempt_at=0` y despiertan el
  worker (`_wake_scrobblers`).
- Solo `failed`; `ignored` (rechazo de Last.fm: pista sin metadatos, etc.) no se
  toca.

### Coste

Pequeño: dos funciones en `db.py`, dos rutas y un botón junto al estado de la cola.

---

## 8. Descartado a propósito

- **Objetivos y «racha en peligro»**: la guitarra es un hobby, no una obligación;
  solo diseñarlo estresaba. Las estadísticas actuales (racha, adherencia, días
  practicados) ya cuentan lo que hay sin juzgarlo. El aviso diario, si algún día se
  quiere, ya se puede montar con **Notifications** (cadencia *Every day*).
- **Duplicar ejercicios, paths y secciones**: duplicar una rutina ya existe (botón
  dentro de la rutina; de ahí salió `8x5 practical` desde `8x5 holistic`). El resto
  se configura en segundos o es demasiado específico para que la copia compense.
- **Fuera de alcance estructural** (no es que falte, es que no toca): nube y
  sincronización multidispositivo (usar la app desde otro equipo de la misma Wi-Fi
  es otra cosa: ver §5), editor de tablaturas por compases, A-B o seek dentro de
  YouTube, subida de ficheros al servidor.


