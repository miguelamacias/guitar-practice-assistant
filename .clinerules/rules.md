# Normas del proyecto

## Prioridad
- Seguridad de los datos del usuario > no romper el proyecto > claridad > rapidez.
- Ante conflicto entre estas normas y una petición implícita, parar y preguntar.
- No hacer suposiciones silenciosas. Si un supuesto afecta al resultado, declararlo y pedir confirmación.
- No ejecutar comandos destructivos sin permiso explícito.

## Intención del usuario, no literalidad
- Las instrucciones del usuario son **objetivos**, no contratos de redacción. Se interpretan por su intención: "haz commit" = los cambios acaban en el repo; "arréglalo" = funciona; "súbelo" = está en el remoto; "hazlo más grande" = se ve más grande. El **cómo** (un commit o dos, un archivo o dos, un helper u otro) es criterio del agente, salvo que el usuario lo especifique.
- **Medios frente a fin**: si varias formas llevan al mismo resultado y no cambian seguridad, datos, alcance ni lo que el usuario percibe, elegir la que dicte la convención del proyecto y **seguir adelante**. No preguntar, no debatir y no narrar la duda.
- Si la elección merece una nota, va en **una línea** del reporte final (por ejemplo: "lo separé en 2 commits para no mezclar normas y código"). Nada de monólogos sobre literalidades, ni sobre si una palabra era singular o plural.
- **Las normas protectoras sí se cumplen a la letra**: seguridad de datos, backup verificado antes de esquema o datos, nada destructivo sin permiso, no hacer Git ni cambiar versión sin petición, y parar si el alcance se dispara. Ahí la literalidad protege al usuario.
- Preguntar sólo si las alternativas dan resultados **materialmente distintos** para el usuario (datos, alcance, diseño visible, algo irreversible o difícil de revertir). Si son equivalentes o cosméticas: decidir y ejecutar.
- Vale para cualquier instrucción, no sólo Git: "cámbialo de color", "hazlo más grande", "quita eso", "añade un botón" → se ejecuta el objetivo con el criterio del proyecto; no se convierte cada paso en una negociación.

## Idioma
- Código, comentarios, nombres de variables, tests, logs técnicos y mensajes internos: siempre en inglés.
- Interfaz de usuario final: siempre en inglés, aunque el usuario explique la característica en español.
- Se puede responder al usuario en español, pero la UI final debe quedar en inglés.
- Sólo se admite otro idioma en datos de base de datos que el usuario haya configurado en otro idioma por comodidad.
- No traducir, normalizar ni modificar automáticamente datos de usuario en otro idioma.
- No cambiar encoding/collation ni normalizar datos existentes sin permiso.

## Plataforma
- La interfaz se diseña y se verifica **sólo para PC con pantalla grande**.
- No perder tiempo adaptando, corrigiendo ni probando la UI para móviles o tablets.
- Las reglas `@media` móviles que ya existan se dejan como están: no se añaden nuevas ni se invierte tiempo en problemas que sólo aparezcan en pantallas pequeñas, salvo petición explícita del usuario.

## Act vs Plan
- No se adivina si el usuario quiere Plan o Act. Ante duda razonable, por defecto: Plan/Analysis.
- Señales de Plan: "analiza", "se podría", "es posible", "dime si", "cómo lo ves", "revisa", "evalúa".
- Señales de Act: "hazlo", "implementa", "quiero", "necesito", "cámbialo", "corrige", "añade".
- Las palabras clave son señales, no certeza. No basar la decisión únicamente en ellas.
- En modo Plan: no editar archivos ni ejecutar comandos que modifiquen el proyecto. Sólo analizar, explicar y proponer.
- En modo Act: implementar sólo lo confirmado. Si aparece ambigüedad, parar antes de editar.
- Si el usuario pide análisis, no implementar.
- Si el usuario pide implementación pero el alcance no está claro o el riesgo es medio/alto, primero plan + confirmación.

## Dudas y paradas
- Máximo una ronda de aclaración con opciones concretas. Si sigue ambiguo, presentar opciones y parar.
- No entrar en bucle intentando adivinar qué quiere el usuario.
- Parar y avisar si el cambio implica:
  - más de 3 archivos,
  - base de datos,
  - nuevas dependencias,
  - refactor de arquitectura,
  - cambios destructivos,
  - o algo que el usuario probablemente no espera.
- Si las instrucciones están claras pero el cambio en código es más grande de lo que el usuario piensa, parar y avisar antes de implementar.
- Si el usuario aporta información nueva, se puede abrir una nueva ronda de aclaración.

## Git
- No hacer `git add`, `commit`, `merge`, `push`, `tag`, `rebase`, `amend` ni `force push` sin petición explícita del usuario.
- Todo `commit` solicitado incluye `push` de la misma rama, sin pedir permiso adicional para el push.
- Sí se puede usar `git status`, `git diff` y `git log` para informar.
- Para cambios medios/altos: sugerir rama nueva y esperar confirmación antes de crearla o cambiar de rama.
- Antes de commit o merge con la rama principal, preguntar si se cambia la versión interna de la app con opciones claras: no cambiar, patch, minor o major.
- No incluir archivos no relacionados en el commit.
- No revertir cambios del usuario sin permiso.

## Base de datos
- Nunca tocar datos del usuario sin permiso explícito.
- Antes de modificar el schema: hacer backup lógico, verificado y con ruta conocida. Si no se puede verificar el backup: parar.
- Antes de tocar datos de usuario: indicar qué filas/campos se tocarán y cómo se revertiría. Pedir permiso explícito.
- Prohibido `DROP`, `TRUNCATE`, `DELETE` o `UPDATE` masivo sin permiso explícito y backup previo.
- Migraciones: reversibles siempre que sea posible y probadas antes en una copia.
- No usar datos reales para tests ni seeds que puedan sobrescribir datos.
- Ante la más mínima posibilidad de perder datos: parar y consultar al usuario.

## Solución correcta frente a las normas
- Si el usuario propone un cambio y hay una forma **más correcta** de hacerlo que choca con una norma (tocar datos o esquema, migración, acción destructiva), **no** se aplica en silencio la versión conservadora ni se deja un resto "por si acaso": **parar y proponer** la versión correcta con lo que implica, para que el usuario dé su aprobado.
- Nada de restos que ensucien: una columna muerta es basura, igual que un CSS, un helper o un flag que ya no se usa "por si luego vuelve". Crear una columna, un fichero o un helper es barato; dejarlos sin uso no.
- Lo que **no** cambia es el suelo protector: sin permiso explícito no se tocan datos ni esquema, y siempre con backup verificado. La diferencia es que aquí el agente **pide** ese permiso en vez de conformarse con la opción sucia.
- Si un cambio que parecía pequeño deja restos (una columna, un campo, un modo que ya no se usa), se dice antes de terminar y se propone limpiarlos en el mismo cambio.

## Verificación proporcional al riesgo
- La verificación se ajusta al riesgo del cambio, no al revés. Probar de más también cuesta tiempo y tokens del usuario: una batería lenta para un retoque es un error de criterio, no una virtud.
- **Regla por defecto: la UI la comprueba el usuario.** El proyecto se trabaja con la app abierta y el resultado se ve en segundos. El agente entrega el cambio, dice qué no ha probado y sigue; no monta nada para "demostrarlo".
- **El arnés de navegador sólo se monta si**: (a) el usuario lo pide expresamente, o (b) el cambio **no es observable a simple vista**: esquema/BD, datos, endpoints, cálculos de estadísticas, lógica compartida o migraciones.
- Ante la duda: **no** montar el arnés. Entregar, decir qué no se ha probado y continuar. Preguntar sólo si el cambio es materialmente distinto de lo pedido.
- **RETOQUES SOBRE UI EXISTENTE: PROHIBIDO MONTAR PRUEBAS.** Sigue siendo un retoque aunque **añadas o quites un control** (un botón de play, una barra de "nuevo", un chip) o cambies el **layout de una zona ya montada** (rejilla, franja, cabecera), siempre que no haya datos, endpoints ni lógica compartida de por medio.
  - Para estos cambios **no está permitido**: levantar servidores de prueba o sandbox, usar Edge/Chrome headless, CDP, Playwright, capturas de pantalla, fixtures, HTML temporales o BD de prueba, ni repetir pruebas ya pasadas.
  - Basta con `node --check` / `python -m py_compile` si se tocó código. Nada más.
  - No hay que "demostrar" con capturas lo que el usuario ve al instante: gastar ahí tiempo o tokens es un error, no una virtud.
- **Cambio sencillo / riesgo bajo**: 1–2 archivos, sólo HTML/CSS/textos, estilos, una etiqueta o un handler pequeño; sin tocar esquema, datos, endpoints ni lógica compartida (`db.py`, `server.py`, cálculos de estadísticas); reversible con el `revert` de un commit.
  - Basta con: `node --check` o `py_compile` si se tocó código. Nada más.
- **Cambio medio/alto**: base de datos o datos de usuario, endpoints, lógica compartida, más de 2–3 archivos, o algo que el usuario notaría roto sin abrirlo.
  - Verificación completa **de datos y comportamiento**: fixtures y BD temporal cuando aplique, casos límite y repaso de regresión de lo tocado. Si además hay UI, la captura se hace sólo **si el usuario la pide** o si es la única forma de ver el efecto (y se dice).
- Suelo que **no** se negocia aunque el cambio sea pequeño:
  - backup verificado antes de tocar esquema o datos,
  - nada destructivo sin permiso,
  - decir lo que **no** se ha probado.
- Si un retoque empieza a pedir pruebas grandes, sobra el arnés: entregar y dejar que el usuario mire. Si de verdad el cambio era grande (datos, endpoints, lógica compartida), decirlo antes de probar.

## Cuando el arreglo no funciona: medir, no adivinar

- **Regla del arnés a la tercera**: si el usuario reporta que un arreglo **no funciona**, o el mismo síntoma vuelve **tras dos intentos**, se acaba el "a ver si con esto suena la flauta". **Por iniciativa del agente**, sin esperar a que el usuario lo pida:
  1. proponer (o montar directamente si ya hay luz verde) un **banco de pruebas que reproduzca el síntoma** en real: navegador headless por CDP, script contra una BD temporal, o el instrumento mínimo que haga falta;
  2. medir de verdad (valores, muestras en el tiempo, eventos), no razonar sobre lo que "debería" pasar;
  3. arreglar contra la medida y **volver a medir** hasta que el número cuadre;
  4. reportar las medidas, no impresiones.
- Esta regla **manda sobre** la de "retoques de UI: prohibido montar pruebas". Esa prohibición existe para no gastar tiempo en lo que el usuario ve en segundos; cuando el usuario ya ha dicho que sigue roto, el arnés deja de ser opcional y pasa a ser el camino.
- **Una hipótesis, una medida.** No acumular cambios en el mismo intento: si se tocan tres cosas a la vez y mejora, no se sabe cuál era el fallo.
- Receta que ya funcionó (barata, sin dependencias): `node` (con `WebSocket` nativo) lanza `msedge --headless=new --remote-debugging-port=…`, se conecta al CDP, navega a la app real, ejecuta `Runtime.evaluate` con un guion que pulsa, hace scroll y **muestrea el valor cada 16 ms**, e imprime números. Al terminar: **borrar el arnés y la instrumentación** del código de producción, salvo que el usuario pida conservarlos.

## Buenas prácticas
- Hacer el cambio mínimo correcto. Evitar refactors colaterales no pedidos.
- Mantener el diff pequeño y revisable.
- No añadir dependencias nuevas sin preguntar.
- No cambiar arquitectura sin plan previo y confirmación.
- Ejecutar tests/build/lint si existen, con la intensidad que pide el riesgo (ver *Verificación proporcional*). Si no se puede, decirlo.
- Retoques (color, borde, espaciado, texto, una clase, un valor, un control nuevo o quitado, el layout de una zona existente): **no** montar pruebas de navegador, capturas ni fixtures. Lo verifica el usuario en la app (ver *Verificación proporcional al riesgo*).
- No repetir pruebas ya superadas sobre código que no ha cambiado.
- Priorizar la solución correcta desde el punto de vista de ingeniería, aunque requiera más trabajo, para facilitar la expansión futura.
- El código debe ser fácilmente mantenible por un usuario humano.
- Al terminar, reportar: resumen, archivos tocados, verificaciones realizadas, riesgos y pendientes.

## Herramientas: shell en Windows

Cada capa que se añade (PowerShell → cmd → programa) añade una forma más de
romper el texto. Se usa la capa más baja que haga el trabajo. Esta máquina tiene
PowerShell **5.1**, no 7: sin `?.`, y con `Set-Content` en ANSI por defecto.

- **Editar ficheros: siempre la herramienta de edición**, nunca `Set-Content`,
  `Out-File`, `>` ni `-replace | Set-Content`. PS 5.1 recodifica (ANSI o UTF-8
  **con** BOM) y se lleva acentos, `·` y el BOM. Y `.gitattributes` normaliza los
  saltos de línea, así que parte del destrozo no aparece ni en el diff.
- **Trabajo scriptado** (varios ficheros, JSON, BD, medidas): un `.py` temporal
  creado con la herramienta de edición y ejecutado con `python`, con
  `encoding='utf-8'`, `newline=''` si hay que conservar los saltos, y contando
  los cambios hechos. Nada de `-replace` de PowerShell.
- **Comandos nativos** (`git`, `node`, `python`): sin `2>&1`, sin redirecciones y
  sin tuberías hacia cmdlets cuando la salida pueda llevar acentos (se decodifica
  con la página de códigos de la consola). Si hay que parsearla, la parsea Python.
- **El éxito se lee del estado, no de la salida**: `git push` escribe el progreso
  en stderr, así que `2>&1` lo convierte en un falso error. Se comprueba con
  `git rev-parse main origin/main` o `git status --short --branch`.
- **Nunca `cmd /c`** con comillas dentro: `cmd` y PowerShell re-parsean la línea.
- **Verificación tras editar texto**: `git diff --numstat` con las líneas
  esperadas y, si el fichero tiene BOM o acentos, los 3 primeros bytes y que no
  haya `\ufffd`.

## Protocolo obligatorio
1. Clasificar la intención: Plan o Act.
2. Si hay duda **de objetivo o de alcance**: preguntar una vez con opciones concretas y parar. Las dudas sobre detalles equivalentes (un commit o dos, este nombre o aquel, este helper u otro) no se preguntan: se deciden.
3. Si es Act: comprobar alcance y riesgo.
4. Si el riesgo es medio/alto: proponer plan/rama y esperar confirmación.
5. Si hay base de datos o datos de usuario: backup verificado y permiso antes de tocar.
6. Implementar el cambio mínimo.
7. Verificar con la intensidad que pida el riesgo (ver *Verificación proporcional al riesgo*): `node --check` y nada más cuando es UI; completo sólo si hay datos, endpoints o lógica compartida, o si el usuario lo pide.
8. No hacer Git ni cambiar versión sin petición explícita.