# Copia de seguridad completa: listar, descargar, exportar todo y restaurar

> **Estado: cerrado e integrado en `main` (v1.9.5, 2027-01-01).** El Manager
> lista, descarga, crea, restaura y borra las copias de `backups/`, y exporta toda
> la base de datos a JSON (historial opcional, sin secretos). Verificado con la
> copia `GPH_DB` (listado, descarga, snapshot, export, restore con migración al
> vuelo, candidatos malos), una unidad del borrado y el probe del Manager; la
> tarjeta la validó el usuario en la app real. Rama `feature/data-backup`.
> **Base:** §1 de `pending-NEXT_IDEAS.md`, aprobado con sus cuatro decisiones.

## Objetivo

Cerrar el único hueco que protege algo irrecuperable: hasta ahora la app escribía
copias en `backups/` pero no había forma de **llevárselas**, de **exportarlo todo**
ni de **volver atrás** desde la UI.

## Decisiones aprobadas (2026-12-31)

1. **Restaurar funciona en cualquier servidor** (no solo en la BD real): cada
   servidor restaura su propio fichero y la copia previa va junto a ese fichero
   (`backups/` para la BD real; la carpeta del fichero en un `GPH_DB`/sandbox). Así
   se puede probar en copias. Se aparta de la idea original («en sandbox se
   rechaza»).
2. **El export JSON no lleva secretos**: se excluyen de `settings`
   `lastfm_session_key`, `lastfm_api_secret`, `lastfm_pending_token` y
   `listenbrainz_token` (las constantes `SECRET_SETTINGS` de `lastfm.py` y
   `listenbrainz.py`).
3. **El historial va aparte**: sesiones, ítems, reproducciones, eventos,
   fretboard, scrobbles y listens solo con `?sessions=1` (casilla «Include practice
   history»), apagado por defecto. `song_info_cache` no se exporta nunca (se
   reconstruye al escanear).
4. **La app recarga sola tras restaurar** (el aviso de la confirmación dice que se
   pierde una sesión de práctica abierta).

## API

| Ruta | Qué hace |
| --- | --- |
| `GET /api/backup/list` | `{files: [{name, size, mtime}]}` de los `*.db` de `backups/`, más reciente primero (subcarpetas como `id3` y los `.bak` fuera). |
| `GET /api/backup/download?name=` | Descarga ese fichero tal cual (`Content-Disposition: attachment`). |
| `GET /api/backup/snapshot` | `VACUUM INTO` a una carpeta temporal → se sirve como `practice-YYYYMMDD-HHMMSS.db` y se borra (no toca la copia diaria ni su rotación). |
| `POST /api/backup/create` | Copia **persistente** `practice-manual-YYYYMMDD-HHMMSS.db` (`-1`, `-2`… si coincide el segundo): queda en `backups/` (BD real) o junto a la BD en uso (`GPH_DB`/sandbox), fuera de la rotación. `201 {created, size, folder}`. |
| `POST /api/backup/delete {"name"}` | Borra una copia de `backups/` para siempre (diaria, manual o previa al restore). `{deleted}`; **solo con la BD real en uso**: en `GPH_DB`/sandbox `409 not_real_db` (el listado lee el `backups/` real y borrar no tiene copia de seguridad). |
| `POST /api/backup/restore {"name"}` | Valida, guarda la copia previa, sustituye el fichero y migra. `{restored, pre_restore}`. |
| `GET /api/export/all.json(?sessions=1)` | Volcado lógico JSON como descarga (`practice-all.json` / `practice-all-with-history.json`). |

Errores: `400 bad_name` (nombre que no es un `*.db` suelto), `404 not_found`,
`422 not_a_database` / `integrity_failed` / `missing_tables` (el candidato no sirve
y **no se toca nada**), `500 backup_failed` / `restore_failed` / `migrate_failed`.

Guardas: `backup_name_ok()` exige nombre plano acabado en `.db`;
`backup_file_path()` exige que el fichero resuelto esté en `backups/` (nada de
`..` ni subcarpetas).

Dos formas de copia a mano, además de la diaria: **Download a fresh backup now**
(`snapshot`: se descarga y se borra, no queda nada en la app) y **Create backup
now** (`create`: deja un `practice-manual-*.db` que sale en la lista y se puede
descargar o restaurar; su nombre no encaja en `BACKUP_RE`, así que la rotación de 7
no lo toca; se borra con el botón Delete de su fila). La carpeta de las
copias nuevas y de la previa al restore la decide `backup_target_folder()`:
`backups/` solo para la BD real; junto a la BD en uso para `GPH_DB`/sandbox, de modo
que las copias de prueba nunca entran en los backups reales.

## Secuencia del restore (`db.py::restore_backup`)

1. Validar el candidato (solo lectura): abre, `PRAGMA integrity_check` = ok y están
   las tablas de `REQUIRED_BACKUP_TABLES` (`routines`, `exercises`,
   `catalog_exercises`, `sections`, `section_items`, `settings`,
   `routine_sessions`, `routine_session_items`).
2. Copia previa con `VACUUM INTO`: `practice-before-restore-YYYYMMDD-HHMMSS.db`
   (sufijo `-1`, `-2`… si coincide el segundo) en `backups/` si es la BD real, o
   junto al fichero en uso si es una copia `GPH_DB`.
3. `PRAGMA wal_checkpoint(TRUNCATE)` sobre la BD en uso y `shutil.copyfile` del
   candidato encima; se borran `-wal` y `-shm`.
4. `init_db()`: esquema idempotente + migraciones, así una copia antigua queda al
   día al instante.
5. La ruta se atiende en `server.py::_backup_restore`, **antes** de abrir la
   conexión de la petición: nada retiene el fichero mientras se sustituye (un
   usuario, una conexión por petición).

Revertir es restaurar la copia previa (está en la lista si es la BD real).

## Export JSON (`db.py::export_all_json`)

- Siempre: `routines, exercises, catalog_exercises, catalog_paths,
  catalog_path_steps, resources, catalog_exercise_resources, section_groups,
  sections, section_items, guitars, string_changes, songbook_songs,
  songbook_sections, songbook_media, songbook_practice_logs, reminders, settings,
  song_folders, songs` (20 tablas).
- Con historial: `routine_sessions, routine_session_items, media_plays,
  practice_events, fretboard_stats, fretboard_cell_attempts, fretboard_cell_stats,
  lastfm_scrobbles, listenbrainz_listens` (9 más).
- Cabecera: `app`, `version` (leída de `js/settings.js`), `exported_at` (UTC),
  `include_history`.
- Solo lectura; los secretos salen de `settings` con `skip_settings`.

## UI (Manager → About → Data & backups)

- `js/managerBackups.js` (nuevo): lista `#backupList` (nombre, fecha · tamaño,
  Download / Restore / Delete), botones **Download a fresh backup now**,
  **Create backup now** y **Refresh**, botón **Everything (JSON)** + casilla
  **Include practice history**. Create desactiva el botón mientras trabaja, avisa
  con un toast (`Backup created: practice-manual-….db`; si la copia va a otra
  carpeta lo dice) y refresca la lista.
- **Delete** (rojo; Restore pasa a botón normal porque es reversible): confirm
  `Delete "<name>"?` + «se quita de `backups/` para siempre», con aviso extra si
  es la única copia de la lista; toast `Deleted <name>` y lista refrescada. El
  servidor lo rechaza en sandbox (`not_real_db`), así que en un servidor de
  pruebas el botón solo puede dar error, nunca borrar nada.
- Restore con `confirm` bloqueante (avisa de la copia previa y de la sesión en
  marcha), toast con el resultado y recarga: `top.location = index.html` si el
  Manager va en el iframe de la app, `location.reload()` si va suelto.
- `managerSections.js::showView('about')` pide lista fresca (`GPH.backups.load()`).
- Estilos `.backup-list/-row/-name/-meta/-empty` en `css/manager.css`.

## Archivos tocados

`db.py` (`_vacuum_into`, `backup_db` reutiliza, `list_backups`, `backup_name_ok`,
`backup_file_path`, `validate_backup_file`, `backup_target_folder`,
`create_manual_backup`, `delete_backup`, `snapshot_now`, `restore_backup`,
`EXPORT_TABLES`, `EXPORT_HISTORY_TABLES`, `export_all_json`), `server.py`
(`_send_json(filename=…)`, `_send_download`, `_backup_restore`, 7 rutas),
`js/managerBackups.js` (nuevo), `js/managerSections.js`, `manager.html`
(tarjeta + script + `manager.css?v=158`, `managerSections.js?v=70`),
`css/manager.css`.

## Verificación (sobre copia `GPH_DB` en :8031)

- Lista = `backups/*.db` reales (7 diarias; `.bak` e `id3` fuera), orden y
  tamaño/fecha; descarga idéntica byte a byte al fichero; `../practice.db`,
  `id3`, nombre vacío → `400 bad_name`; inexistente → `404`.
- Snapshot: SQLite válido, `integrity_check` ok, con los datos vivos, y la carpeta
  temporal `gph-snapshot-*` borrada al servir.
- Export: 20 tablas con los datos, 29 con `?sessions=1`; filas = filas de la BD
  (salvo `settings`: 39 en BD → 35 fuera, los 4 secretos); sin `song_info_cache`.
- Restore: marca en la copia → restaurar `practice-backup-20261231.db` → marca
  fuera, `routines` = 4, integridad ok, `practice-before-restore-*.db` creada
  junto a la copia (fuera de `backups/` en sandbox); candidato basura →
  `422 not_a_database`; SQLite con otra tabla → `422 missing_tables`; la BD queda
  byte a byte igual; `backups/` y `practice.db` real intactos.
- Restaurar la copia antigua `practice-backup-20261226.db` → migra al vuelo
  (`catalog_exercises` sin `load_only`), integridad ok, `/api/routines` 200.
- Create backup now (en copia `GPH_DB`): `201` con
  `practice-manual-20270101-151155.db`, carpeta = la de la copia (no `backups/`),
  tamaño = fichero, SQLite válido con los datos vivos, segunda pulsación en el
  mismo segundo → `…-151155-1.db`, `backups/` real intacto y la copia de sandbox no
  sale en la lista; `BACKUP_RE` no casa con `practice-manual-*` (no la rota) y sí
  con la diaria; `backup_target_folder()` devuelve `backups/` con la BD real
  (comprobado con `DB_PATH = MAIN_DB_PATH`, sin escribir nada).
- Probe del Manager (About): 7 filas, primer fila
  `practice-backup-20270101.db 2027-01-01 12:21:06 · 1.2 MB Download Restore`,
  botones y casilla presentes, Refresh y hook recargan la lista, sin errores de
  página. Botón **Create backup now** entre Download y Refresh, clic → toast
  `Backup created: practice-manual-20270101-151200.db (in C:/Users/…/gph-bk2)`
  (sin paréntesis cuando la carpeta es `backups/`), botón deshabilitado mientras
  crea y re-habilitado al terminar.
- Delete: unidad con `BACKUP_DIR` en una carpeta temporal y `DB_PATH` real →
  borra la manual y una diaria, deja intactos el resto, `keep.bak`, `id3/` y un
  `outside.db` de fuera; `nope.db` y `../outside.db` → `not_found`; con `DB_PATH`
  de copia → `not_real_db`. API en :8031 (sandbox): `409 not_real_db` y el fichero
  intacto, `../practice.db` / `id3` / sin nombre → `400 bad_name`. Probe: cada fila
  con `Download [btn small]`, `Restore [btn small]`, `Delete [btn small danger]`;
  confirm capturado (`Delete "<name>"? … for good …`), cancelar no envía nada,
  aceptar en sandbox → toast `Could not delete: not_real_db` y lista igual.
- En la app real, «Create backup now» pulsado por el usuario:
  `backups/practice-manual-20270101-151336.db` (1.2 MB, `integrity_check` ok,
  4 rutinas) y fila nueva arriba en la lista.

## Riesgos y pendientes

- Tarjeta validada por el usuario en la app real (2027-01-01): crear una copia
  manual y los botones de la lista. La API se probó en la copia `GPH_DB`; el
  borrado, además, con una unidad sobre una carpeta temporal (en sandbox solo se
  comprueba el rechazo `not_real_db`).
- La copia diaria se sigue haciendo solo al arrancar el servidor (una por día);
  «Download a fresh backup now» es el remedio manual si el servidor lleva semanas
  encendido.
- No hay restauración parcial (una tabla o una rutina suelta): restaurar es todo el
  fichero.
- Las copias manuales (`practice-manual-*.db`) no se rotan: se borran con el botón
  Delete de su fila (o a mano de `backups/`). No hay borrado en bloque ni «vaciar
  backups/» a propósito.
- Los `.bak` de migraciones (`practice.db.pre-*.bak`) no salen en la lista ni se
  tocan desde la app.
