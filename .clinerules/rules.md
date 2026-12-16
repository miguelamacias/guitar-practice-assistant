# Normas del proyecto

## Prioridad
- Seguridad de los datos del usuario > no romper el proyecto > claridad > rapidez.
- Ante conflicto entre estas normas y una petición implícita, parar y preguntar. Nada de suposiciones silenciosas: si un supuesto afecta al resultado, declararlo y confirmar.
- Nada destructivo sin permiso explícito.

## Intención del usuario, no literalidad
- Las instrucciones se interpretan por su **objetivo**: "haz commit" = los cambios acaban en el repo; "arréglalo" = funciona; "hazlo más grande" = se ve más grande. El **cómo** (uno o dos commits, un helper u otro) es criterio del agente salvo que el usuario lo fije.
- Si varias formas llevan al mismo resultado sin cambiar seguridad, datos, alcance ni lo percibido: elegir según la convención del proyecto y seguir. Si merece nota, una línea en el reporte final.
- Preguntar sólo si las alternativas dan resultados **materialmente distintos** (datos, alcance, diseño visible, irreversible).
- **Las normas protectoras se cumplen a la letra**: seguridad de datos, backup verificado antes de esquema o datos, nada destructivo sin permiso, no hacer Git ni cambiar versión sin petición, parar si el alcance se dispara.

## Idioma
- Código, comentarios, nombres, tests, logs y mensajes internos: inglés.
- La UI final: siempre en inglés aunque el usuario hable en español (se le puede responder en español).
- Datos del usuario en otro idioma no se traducen ni normalizan. No cambiar encoding/collation sin permiso.

## Plataforma
- La UI se diseña y verifica **sólo para PC con pantalla grande**. Los `@media` móviles existentes se quedan como están: no se añaden nuevos ni se persiguen fallos que sólo salgan en pantallas pequeñas, salvo petición explícita.

## Act vs Plan
- Ante duda razonable: Plan. Señales de Plan: "analiza", "revisa", "cómo lo ves", "se podría". De Act: "hazlo", "implementa", "corrige", "añade". Las palabras clave orientan; el contexto decide.
- Plan: sólo analizar, explicar y proponer; no editar ni ejecutar nada que modifique el proyecto.
- Act: implementar sólo lo confirmado. Alcance poco claro o riesgo medio/alto → plan + confirmación.

## Dudas y paradas
- Máximo una ronda de aclaración con opciones concretas; si sigue ambiguo, presentar opciones y parar. No adivinar en bucle; información nueva del usuario permite otra ronda.
- Parar y avisar si el cambio implica más de 3 archivos, base de datos, dependencias nuevas, refactor de arquitectura, algo destructivo o algo que el usuario no espera; también si el código necesario es bastante más grande de lo que el usuario cree.

## Git
- Nada de `add`, `commit`, `merge`, `push`, `tag`, `rebase`, `amend` ni `force push` sin petición explícita. `status`, `diff` y `log` sí, para informar.
- Todo `commit` solicitado incluye `push` de la misma rama.
- Cambios medios/altos: sugerir rama nueva y esperar confirmación antes de crearla o cambiar.
- Antes de commit o merge con la rama principal: preguntar la versión con opciones (no cambiar / patch / minor / major).
- No incluir archivos no relacionados en el commit. No revertir cambios del usuario sin permiso.
- Cierre de versión (bump del About, doc, merge `--no-ff`, tag, push): seguir `.clinerules/workflows/release.md`.

## Base de datos
- Nunca tocar datos del usuario sin permiso explícito; antes de tocar datos, decir qué filas/campos y cómo se revierte.
- Antes de modificar el esquema: backup lógico, verificado y con ruta conocida. Si no se puede verificar: parar.
- Prohibido `DROP`, `TRUNCATE`, `DELETE` o `UPDATE` masivos sin permiso explícito y backup previo.
- Migraciones reversibles en lo posible y probadas antes en una copia. No usar datos reales en tests ni seeds. Ante la mínima posibilidad de perder datos: parar y consultar.
- Procedimiento y script: `.clinerules/workflows/db-migrate.md` (`scripts/db_migrate.py`).

## Solución correcta frente a las normas
- Si hay una forma **más correcta** que choca con una norma (datos, esquema, migración, acción destructiva), no aplicar en silencio la versión conservadora ni dejar un resto "por si acaso": **parar y proponer** la correcta con lo que implica, para que el usuario dé el permiso.
- Sin restos: una columna, CSS, helper o flag sin uso es basura (crearlos es barato; dejarlos no). Si un cambio deja uno, decirlo y proponer limpiarlo en el mismo cambio.
- El suelo protector no cambia: sin permiso no se tocan datos ni esquema, y siempre con backup verificado.

## Verificación proporcional al riesgo
- La verificación se ajusta al riesgo del cambio; probar de más cuesta tiempo y tokens del usuario.
- **Regla por defecto: la UI la comprueba el usuario.** El agente entrega el cambio, dice qué no ha probado y sigue.
- **Retoques sobre UI existente: prohibido montar pruebas** (estilos, textos, un control añadido o quitado, el layout de una zona ya montada) si no hay datos, endpoints ni lógica compartida: nada de servidores de prueba, headless, CDP, capturas, fixtures, HTML temporales ni BD de prueba. Basta `node --check` / `python -m py_compile` si se tocó código.
- **Cambio sencillo** (1–2 archivos, HTML/CSS/textos, un handler pequeño): lo mismo, `node --check`/`py_compile` y nada más.
- **Cambio medio/alto** (BD/datos, endpoints, lógica compartida, más de 2–3 archivos, algo que se notaría roto): verificación de datos y comportamiento en copia temporal (`GPH_DB`), casos límite y regresión de lo tocado. Captura sólo si el usuario la pide o si es la única forma de ver el efecto (y se dice).
- **El arnés de navegador sólo se monta** si (a) el usuario lo pide o (b) el cambio no se ve a ojo (esquema/BD, datos, endpoints, estadísticas, lógica compartida, migraciones). Ante la duda: no montarlo.
- **Suelo no negociable**: backup verificado antes de tocar esquema o datos, nada destructivo sin permiso, decir lo que no se ha probado.

## Si el arreglo no funciona: medir, no adivinar
- **Arnés a la tercera**: si el usuario dice que un arreglo no funciona o el mismo síntoma vuelve tras dos intentos, por iniciativa propia —sin esperar a que lo pida— montar un banco que reproduzca el síntoma (navegador headless por CDP, script contra una BD temporal), medir valores reales, arreglar contra la medida y volver a medir hasta que el número cuadre. Esta regla manda sobre la prohibición de arneses en UI.
- **Una hipótesis, una medida**: no acumular cambios en el mismo intento. Reportar medidas, no impresiones.
- La instrumentación ad hoc se borra del código de producción al terminar, salvo que el usuario pida conservarla. Procedimiento y probe reutilizable: `.clinerules/workflows/verify-ui.md` (`scripts/ui_probe.mjs`).

## Buenas prácticas
- Cambio mínimo correcto; diff pequeño y revisable. Sin dependencias nuevas ni cambios de arquitectura sin preguntar.
- Tests/build/lint si existen, con la intensidad del riesgo; si no se pueden, decirlo. No repetir pruebas ya superadas sobre código sin cambios.
- Priorizar la solución correcta de ingeniería y fácil de mantener por un humano.
- Al terminar, reportar: resumen, archivos tocados, verificaciones, riesgos y pendientes.

## Shell en Windows (PowerShell 5.1)
Esta máquina tiene PowerShell **5.1**: sin `?.` y con `Set-Content` en ANSI. Se usa la capa más baja que haga el trabajo.
- **Editar ficheros: siempre la herramienta de edición**; nunca `Set-Content`, `Out-File`, `>` ni `-replace | Set-Content` (PS 5.1 recodifica a ANSI o UTF-8 con BOM).
- **Trabajo scriptado** (varios ficheros, JSON, BD, medidas): `.py` temporal creado con la herramienta de edición y ejecutado con `python` (`encoding='utf-8'`, `newline=''` si hay que conservar los saltos). Nada de `-replace` de PowerShell.
- **Comandos nativos** (`git`, `node`, `python`): sin `2>&1`, sin redirecciones y sin tuberías a cmdlets si la salida puede llevar acentos.
- **El éxito se lee del estado, no de la salida**: `git push` escribe en stderr; comprobar con `git status --short --branch` o `git ls-remote`.
- **Nunca `cmd /c`** con comillas dentro.
- **Tras editar texto**: `git diff --numstat` y, si hay BOM o acentos, primeros bytes y que no aparezca `\ufffd`.

## Protocolo obligatorio
1. Clasificar la intención: Plan o Act.
2. Duda de objetivo o alcance: preguntar una vez con opciones concretas y parar. Detalles equivalentes: decidir.
3. Act: comprobar alcance y riesgo; medio/alto → proponer plan/rama y esperar confirmación.
4. BD o datos de usuario: backup verificado y permiso antes de tocar.
5. Implementar el cambio mínimo.
6. Verificar con la intensidad que pida el riesgo.
7. Sin Git ni cambio de versión sin petición explícita.
8. Reportar: resumen, archivos, verificaciones, riesgos y pendientes.