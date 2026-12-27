# Workflow: release (cerrar rama y publicar versión)

Se usa cuando el usuario dice «fin de desarrollo», «cierra la rama», «sube
parche/minor» o similar. Deja la rama mergeada en `main` con su tag, todo
empujado y la rama borrada: el tag es la referencia, la rama no se conserva.

## Paradas obligatorias

- **Versión**: antes de commitear o mergear en `main`, preguntar con opciones
  concretas: no cambiar / patch / minor / major. La versión vive solo en
  `js/settings.js`: `const VERSION = 'X.Y.Z';`. La cabecera de la app
  (`#appVersion`, la pinta `js/main.js`) y el About del Manager (`#aboutVersion`,
  lo pinta `js/manager.js`) la leen de ahí.
- **Sin Git por iniciativa propia**: solo cuando el usuario lo ha pedido.
- No incluir archivos ajenos (p. ej. un doc pendiente sin relación): commit
  aparte o preguntar.

## Pasos

1. **Estado**: `git status --short --branch`, `git branch -vv`,
   `git log --oneline -3`. Todo lo que va en el commit debe estar terminado y
   verificado.
2. **Commit(s) de la rama**: añadir solo los archivos de este trabajo
   (`git add <lista>`; `git add -A` solo si la rama contiene exclusivamente esto).
   Mensaje en inglés, en un fichero temporal creado con la herramienta de edición:
   `git commit -F <temp-file>`; borrar el temporal después. Cuerpo con viñetas
   `- ` a ~80 columnas; explicar el qué y el porqué.
3. **Cerrar el doc del plan** (si existe `docs/pending-<TEMA>_PLAN.md`):
   `git mv docs/pending-<TEMA>_PLAN.md docs/implemented-<TEMA>_PLAN.md` y en la
   cabecera una línea de estado como la de los demás `implemented-*`:
   «**Estado: cerrado e integrado en `main` (vX.Y.Z, YYYY-MM-DD).** …»; pasar a
   «revisado/probado por el usuario» lo que haya confirmado y buscar referencias
   sueltas a `pending-`.
4. **Bump de versión** (si toca): editar solo `VERSION` en `js/settings.js`. Commit
   propio del cierre, p. ej. `Close the <topic> plan: implemented, and version
   X.Y.Z`.
5. **Empujar la rama**: `git push -u origin <rama>` (mirar `$LASTEXITCODE` y
   `git status --short --branch`).
6. **Merge a `main`**: `git checkout main`, `git fetch origin`,
   `git merge --ff-only origin/main`, y
   `git merge --no-ff <rama> -m "Merge branch '<rama>': <resumen> (X.Y.Z)"`.
7. **Tag anotado**: fichero temporal con `vX.Y.Z — YYYY-MM-DD` (guion largo, como
   `v1.7.0`, `v1.8.0`, `v1.8.1`), `git tag -a vX.Y.Z -F <temp-file>`; borrar el
   temporal.
8. **Empujar `main` y el tag**: `git push origin main` y `git push origin vX.Y.Z`.
9. **Verificar por estado** (no por stderr):
   - `git ls-remote origin refs/heads/main refs/tags/vX.Y.Z` → `refs/heads/main`
     y `refs/tags/vX.Y.Z^{}` apuntan al mismo commit;
   - `git cat-file -p vX.Y.Z` → `tag`, tagger y mensaje;
   - `git log --oneline --decorate --graph -6` y `git status --short --branch`
     limpio.
10. **Borrar la rama**: con el merge ya verificado (la rama es ancestro de
    `main`), la rama no se conserva — el tag es la referencia. `git branch -d
    <rama>` (nunca `-D`: si se niega, no está mergeada; parar y revisar) y
    `git push origin --delete <rama>`; después `git fetch --prune` y comprobar
    con `git branch -a` y `git ls-remote --heads origin` que solo queda `main`.
    Si `.git` pesa de más (`git count-objects -vH` con muchos objetos sueltos),
    `git gc --prune=now` (puede pasar de 30 s: lanzarlo en segundo plano y
    esperar a que terminen los procesos `git`).
11. **Reporte**: commits, hash del merge, tag, hashes remotos, peso de `.git` y
    pendientes. El repo queda solo con `main` (local y remoto); las ramas viejas
    ya mergeadas se limpian igual.

## Si es solo documentación en `main`

Mismo flujo sin rama ni tag: commit en `main` (con su pregunta de versión, que
normalmente será «no cambiar») y `git push origin main`.

## Windows / PowerShell 5.1

- Mensajes de commit y del tag: fichero temporal creado con la herramienta de
  edición (UTF-8) y `git commit -F` / `git tag -F`. Nada de tuberías con acentos.
- Sin `2>&1` en `git push`; leer `$LASTEXITCODE` y el estado.
- Nunca `--force`, ni `--amend` sobre algo ya empujado, ni reescribir historia.
