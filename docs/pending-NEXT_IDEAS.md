# Siguientes ideas: copia completa, práctica fuera de la app, notas por ejercicio y búsqueda global

> **Estado:** ideas sin implementar. Nada de esto está aprobado ni tiene fecha.
> **Fecha:** 2026-12-15. **Base:** `main` en `c922669` (v1.8.0).
> **Origen:** repaso de huecos reales al cerrar la rama `feature/manager-ux`:
> qué le falta a la app que no sea cosmético. Lo descartado está en §5.

Convención de idioma: UI, código, comentarios y commits en inglés; este documento
en español.

Van ordenadas por utilidad. Ninguna es urgente, y las tres primeras no cambian la
arquitectura.

---

## 1. Copia de seguridad completa: descargar, exportar todo y restaurar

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

## 5. Descartado a propósito

- **Objetivos y «racha en peligro»**: la guitarra es un hobby, no una obligación;
  solo diseñarlo estresaba. Las estadísticas actuales (racha, adherencia, días
  practicados) ya cuentan lo que hay sin juzgarlo. El aviso diario, si algún día se
  quiere, ya se puede montar con **Notifications** (cadencia *Every day*).
- **Duplicar ejercicios, paths y secciones**: duplicar una rutina ya existe (botón
  dentro de la rutina; de ahí salió `8x5 practical` desde `8x5 holistic`). El resto
  se configura en segundos o es demasiado específico para que la copia compense.
- **Fuera de alcance estructural** (no es que falte, es que no toca): nube y
  multidispositivo, editor de tablaturas por compases, A-B o seek dentro de
  YouTube, subida de ficheros al servidor.


