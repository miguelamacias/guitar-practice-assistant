# Workflow: migración de esquema o de datos (db-migrate)

Se usa cuando hay que cambiar el esquema (`db.py`: `SCHEMA`, `_migrate*`) o tocar
datos. El suelo no se negocia: **permiso explícito del usuario** y **backup
verificado antes de tocar nada**. Si el backup no verifica: parar.

## Pasos

1. **Permiso**: pedir confirmación antes de tocar esquema o datos; decir qué
   tablas/columnas se tocan y cómo se revierte.
2. **Escribir la migración en `db.py`**:
   - aditiva cuando se pueda (`add_cols`), **idempotente** siempre: mirar el
     estado real (`PRAGMA table_info`, `sqlite_master.sql`) y no repetir trabajo;
   - si hay que tocar un CHECK o reconstruir una tabla, copiar 1:1 las columnas
     y filas y recrear sus índices (patrones: `_migrate_songbook_media_kind_free`,
     `_migrate_songbook_section_kinds`);
   - registrarla en `_migrate(conn)`.
3. **Probar en copia temporal** (nunca la BD real): copiar `practice.db` a
   `%TEMP%`, y desde un `.py` temporal `db.set_db_path(copy)` + `db.init_db()`.
   Comprobar: filas 1:1 por tabla, `PRAGMA integrity_check == 'ok'`, índices
   presentes, segunda pasada sin cambios (idempotencia) y que lo nuevo se acepta
   (p. ej. INSERT con el tipo nuevo). La copia temporal se borra al terminar.
4. **Backup verificado de la BD real**:
   `python scripts/db_migrate.py backup <tag>` → imprime `BACKUP_OK <ruta>` y
   crea `backups/practice.db.pre-<tag>-YYYYMMDD-HHMMSS.bak` (VACUUM INTO +
   integridad + contadores + hash de esquema). Si el código de salida no es 0:
   **parar**.
5. **Migrar**: `python scripts/db_migrate.py migrate <tag>`. Comprueba que el
   backup de hoy sigue íntegro, ejecuta `db.init_db()` y compara esquema y
   contadores antes/después. Esperado: `MIGRATE_OK`; con una migración de datos,
   solo cambian las tablas tocadas.
6. **Reiniciar el servidor** para que cargue el código nuevo:
   `IniciarPracticeHub.vbs`, o matar ese `python server.py` y arrancarlo de nuevo;
   `Invoke-WebRequest http://127.0.0.1:8001/api/ping` → 200.
7. **Reportar**: ruta y hash del backup, qué migró, filas antes/después y qué no
   se ha probado.

## Volver atrás (solo con permiso explícito)

1. Parar el servidor.
2. Copiar `backups/practice.db.pre-<tag>-…bak` sobre `practice.db`.
3. Borrar `practice.db-wal` y `practice.db-shm` si existen.
4. Arrancar y comprobar `/api/ping`.
