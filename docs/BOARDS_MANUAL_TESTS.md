# Boards — Plan de pruebas manuales

Checklist para comprobar que el **tablero nuevo** (tira de iconos + un solo board)
funciona y que **no se ha perdido nada** del dashboard anterior. Cada punto dice
**qué hacer** y **qué debería pasar**. Si algo no coincide, apunta el número, la
acción exacta y lo que viste (§ *Cómo reportar*).

Contexto: antes había tres columnas con tarjetas apiladas; ahora hay una **tira
de iconos** arriba y **un board abierto** debajo. Ya no existen el botón
*Reset layout* ni el select *Column*: es a propósito, las columnas se fueron.

---

## 0. Antes de empezar

- [ ] **Arranca el servidor** (`IniciarPracticeHub.vbs`) y abre la app.
- [ ] **Backup**: al arrancar, el servidor guarda `backups/practice-backup-*.db`.
  Antes de esta tanda hay además tres copias puntuales:
  `practice.db.pre-boards-b1-20261201-154655.bak`,
  `practice.db.pre-boards-b4-20261201-155538.bak`,
  `practice.db.pre-boards-b6-20261201-160941.bak` y
  `practice.db.pre-boards-b7-20261201-161601.bak` (esta última es de antes de
  borrar las dos columnas muertas). Para lo destructivo (borrar secciones o
  grupos), usa **`IniciarPracticeHubSandbox.vbs`** (trabaja sobre
  `practice_sandbox.db`).
- [ ] F5 una vez para asegurarte de que cargas el JS/CSS nuevos.

**No hace falta probar**: móvil ni tablet. La interfaz es solo para PC.

---

## 1. Tira de iconos

- [ ] Arriba del todo hay **una tira horizontal** con un icono por panel fijo
  (**Theory**, **Songbook**, **Rhythm**, **Tools**, **Stats**), un separador, y después **Backing
  Tracks** y **Tools** (los dos grupos).
- [ ] Cada icono lleva nombre y, a la derecha, un número pequeño (las filas
  visibles); los paneles fijos no llevan número.
- [ ] Clicar un icono **abre su board** y lo marca como activo (se pinta
  resaltado y `aria-pressed`). Clicar el **mismo** icono lo cierra.
- [ ] Con un board abierto, **Escape** lo cierra (salvo que haya un modal de
  YouTube o el editor de ID3 abiertos, que se cierran primero).
- [ ] Recarga (F5): se recuerda el último board abierto y la subsección abierta.
- [ ] Cada **grupo recuerda su subsección**: abre *Backing Tracks*, abre una
  tarjeta, vete a otro board y vuelve (y también cierra y reabre el grupo, o
  recarga): la misma tarjeta sigue abierta.

## 2. Grupo *Backing Tracks*

- [ ] Al abrir **Backing Tracks** aparece una cabecera con el nombre del grupo,
  el texto *4 subsections* y una rejilla de 4 tarjetas: **Songs**, **Major Key**,
  **Blues**, **Other Keys**.
- [ ] Cada tarjeta lleva punto de color, nombre, número de filas y una flecha
  `▸`. Clicar una la despliega `▾` y muestra su cuerpo a todo el ancho, debajo
  de la rejilla; clicarla otra vez lo pliega.
- [ ] Abrir **una** y luego **otra**: solo se abre la última (una a la vez).
- [ ] Dentro del cuerpo, los ítems se comportan como antes: enlaces externos
  abren en pestaña nueva, audio se reproduce en el reproductor compartido,
  carpetas se pliegan, canciones locales se listan.
- [ ] Los acentos (hover, iconos) usan el **color del grupo** (`#4fc3f7`).

- [ ] El cuerpo va en **dos columnas**: cada bloque (separador + sus pistas) queda
  entero en una columna, la cebra reinicia en cada bloque y el hover ilumina **sólo
  esa fila** (mide la mitad del tablero, no la línea entera). Una lista sin
  separadores se parte por filas (5 → 3 + 2).

## 3. Panel *Tools*

- [ ] **Tools** es un **panel**, no un grupo: al abrirlo salen **cinco cabeceras**
  (*Notes*, *Delay*, *BPM & Key*, *Transposer*, *Strings*) y **una sola abierta**,
  como en Theory; la abierta se marca con el borde de acento.
- [ ] Debajo, separadas por una línea, las filas sueltas del panel:
  **Excel - Practice Calendar** (abre el `.xlsx`) y **Enzeos Studios - In Person
  Lessons** (abre la web en una pestaña).
- [ ] Los widgets montan **una instancia**: Notes escribe y recuerda, Delay calcula,
  BPM & Key responde, Transposer transpone, Strings muestra las guitarras.
- [ ] **BPM & Key**: el icono de historial (reloj con flecha) junto a **Search** abre
  una lista con las últimas 10 canciones consultadas (título y `BPM · tono`);
  pulsar una la recarga al instante sin red; se cierra con otro clic en el icono,
  clic fuera o `Esc`; si no hay ninguna dice `No songs looked up yet`.
- [ ] Cerrar y reabrir el board de Tools: se recuerda qué herramienta estaba
  abierta (también tras F5).
- [ ] En **Manager > Sections > Tools**, el ojo de una fila de widget la quita del
  panel (quedan cuatro cabeceras), arrastrar reordena las cabeceras y el *label* de
  la fila es el nombre que sale arriba.
- [ ] En **Manager > Sections > Tools**, *Add item → Widget* ofrece sólo los cinco
  del panel: nada de metrónomo, batería ni mástil, que tienen su propio panel.

## 4. Paneles fijos (Theory, Songbook, Rhythm, Tools, Stats)

- [ ] Los cinco paneles van **sin tarjeta propia ni título dentro**: el tablero ya es
  la superficie y el icono de la tira ya los nombra. No debe verse un marco ni un
  `h2` repetido dentro del board.
- [ ] **Theory** muestra **cinco cabeceras**: *Fretboard Trainer*, *Scales &
  Chords*, *Chord Analyzer*, *Chords in Key* y *Chord Diagrams*. Se abre **una a la
  vez** y su cuerpo aparece a todo el ancho debajo; la activa se distingue por el
  resaltado (no lleva flecha: son pestañas, no desplegables).
- [ ] No hay barras grises de subcarpeta ni cajas dentro de cajas: la herramienta
  abierta se apoya directamente en el tablero.
- [ ] **Fretboard Trainer**: el mástil y el juego responden; el botón de empezar
  lleva el foco al entrenador y lo deja visible.
- [ ] **Scales & Chords**: el mástil dibuja con sus colores por grado, y los
  selects (root, tipo, pestañas Scales/Chords/Arpeggios/Triads) siguen vivos.
- [ ] **Chords in Key**: al clicar un acorde suena el arpegio. **Debajo de cada
  acorde hay su diagrama**, siempre visible, en la misma rejilla (mismo ancho de
  columna). Al pasar el ratón por un diagrama se agranda en el sitio, sin mover
  nada; al cambiarlo de tonalidad/modo, los diagramas se actualizan solos. Si un
  acorde no tiene imagen, su tarjeta muestra un guion. El botón **Chord Diagrams**
  sigue disponible para buscar por root/calidad a mano.
- [ ] **Chord Analyzer**: marcar notas en el mástil (clic alterna; **una nota por
  cuerda**: pulsar otro traste de la misma cuerda sustituye a la anterior; suena
  cada nota) lista los **posibles acordes** (el mejor primero, con `no 3` / slash
  `C/E` cuando toca); al elegir uno se marcan su raíz y su fórmula (`1 3 5 b7`), y
  con *Intervals* los puntos muestran intervalos en vez de notas. **Clear** vacía,
  **Play** arpegia lo marcado.
- [ ] Con un ejercicio que tenga un recurso de Theory, el botón del recurso abre
  el board de Theory **en esa herramienta concreta**.
- [ ] Cierra y reabre el board de Theory: se recuerda qué herramienta estaba
  abierta (también tras F5).
- [ ] En **Manager > Sections > Theory**, apaga una de las cinco herramientas
  (*Tools shown in the panel*): su cabecera desaparece y, si era la abierta, la
  sustituye otra; nunca queda un cuerpo vacío.
- [ ] **Songbook**: la lista de canciones, filtros y el workspace funcionan igual
  que antes (probar una canción con su backing y el play).
- [ ] **Rhythm**: arriba hay un **bloque Tempo** propio (etiqueta `TEMPO`, BPM
  grande — clic = tap tempo —, slider, `−5 −1 +1 +5` y el compás `4/4 · 3/4 · 2/4 · 6/8`).
  No vive dentro de ninguna de las dos tarjetas, porque manda en las dos.
- [ ] El **metrónomo** queda con sus dots de beat, los patrones de clic y el
  acento, más **su** Play. La **batería**, con su preset, su rejilla, swing y
  **su** Play.
- [ ] Cada **Play** arranca y para **solo** su widget; se pueden tener los dos
  sonando a la vez (mismo tempo) o uno solo sin tocar el otro.
- [ ] Cambiar el compás (incluido **2/4**) cambia los puntos de beat del
  metrónomo **y** la rejilla de la batería: ya no hay ningún modo que uno tenga y
  el otro ignore.
- [ ] Las flechas ←/→ dentro de cualquiera de los dos widgets mueven el **mismo**
  BPM del bloque Tempo.
- [ ] Con un ejercicio que tenga recurso de **metronome** suena sólo el clic; con
  recurso de **drums**, sólo la batería; al cambiar de ejercicio se paran los dos.
- [ ] El metrónomo y la batería miden lo mismo de alto (la columna izquierda ya
  no queda con hueco muerto debajo).
- [ ] Los cuatro paneles **no se duplican**: al cambiar de board, el panel se
  mueve, no se copia. Vuelve a Theory y comprueba que el mástil sigue vivo.
- [ ] En **Manager > Sections**, oculta la sección *Theory* (o *Songbook*, o
  *Rhythm*, *Tools*) con el ojo: el icono desaparece de la tira y, si era el board abierto,
  el board se cierra. Vuelve a mostrarla: el icono regresa.
- [ ] Añade una fila cualquiera (un enlace, un PDF, una carpeta) a la sección
  *Theory*, *Songbook*, *Rhythm* o *Tools*: aparece **debajo** del panel, separada por una
  línea, como una lista más.

**Panel *Stats*** (la práctica entera: antes era la pestaña *History* del Manager, que
ya no existe; aquí también está el log de sesiones).

- [ ] Al abrir **Stats** salen las tarjetas de cifras, los gráficos (*Activity*,
  *Practice per day/week*, *Where the time goes*, *When you practise*), los
  rankings y, debajo, **Last sessions** con 20 por página.
- [ ] El donut **Where the time goes** cambia de dimensión con su selector:
  **area / exercise / slot**. El centro muestra el mayor trozo y la leyenda el
  tiempo y el % de cada uno (los cinco mayores; el resto va junto en *Others*).
- [ ] El rango **30 días / 90 días / 1 año** (el activo se resalta) cambia toda la
  ventana. La tabla **Breakdown** está siempre visible (entre *Rankings* y *Last
  sessions*) y lleva en su propia cabecera **Breakdown by** (area/exercise/slot),
  **área** y **rutina**, que solo afectan a esa tabla.
- [ ] El donut *Where the time goes* lleva sus **propios** filtros de área y rutina
  junto a su selector de dimensión: solo cambian el donut, no la tabla de
  Breakdown, y al revés. **Reset** devuelve todos los filtros de todas las
  secciones a su valor por defecto (rango 30 días, Breakdown por área y sin
  filtrar, donut por área y sin filtrar, rankings por ejercicio, orden del
  servidor).
- [ ] La tabla de Breakdown se ordena al pulsar las cabeceras de sus columnas
  (segundo clic invierte; la columna activa lleva triángulo).
- [ ] *Details* despliega el desglose por ejercicio: tiempo real / plan y, si se
  pasó, el extra en verde. Al pasar el ratón por una fila sale el tooltip con la
  telemetría (metrónomo, herramientas usadas).
- [ ] El icono del gráfico del **welcome** y la tecla **h** abren este panel (ya no
  saltan al Manager).
- [ ] En **Manager > Sections > Stats**, el ojo muestra u oculta el panel en la tira.
- [ ] El panel se **refresca al abrirlo**: termina una sesión, cierra el board,
  vuelve a abrirlo y la sesión nueva está arriba.

## 4b. Extra practice (seguir después de la rutina)

- [ ] **Sin crear otra sesión**: al marcar el último ejercicio, la sesión **no se
  cierra**; el contador añade `· extra practice` y los botones pasan a *Add
  exercise* + *Finish session*.
- [ ] **Add exercise** abre el catálogo: lo que elijas entra como ítem de la misma
  sesión con su propio cronómetro (el contador dice `Extra 1`, `Extra 2`…).
- [ ] *Close this one* cierra el ítem actual; *Finish session* cierra la sesión.
  En el detalle del historial esos ítems salen con la etiqueta **extra practice**,
  con su tiempo, y **no** suman a "Done exercises".
- [ ] Si recargas a media cola, la sesión y los ítems extra siguen ahí.

## 5. Asistente plegable

- [ ] Sin ejercicio en pantalla, el asistente se ve **entero** y **no** hay
  botón de plegar.
- [ ] Elige un ejercicio (que aparezca la tarjeta de ejercicio): arriba a la
  derecha del asistente aparece el botón de plegar, un chevron suelto (sin caja)
  dentro del borde de la tarjeta, que se ilumina al pasar por encima.
- [ ] Plegar → el asistente queda en una franja ancha y baja: el título, la lista
  de ejercicios y la barra de herramientas desaparecen. En una sola línea quedan
  el nombre del slot y el ejercicio (separados por `·`, sin el área ni el
  recurso), el timer, la barra y los tres botones, todos centrados en vertical;
  los textos largos se recortan con `…` en vez de bajar a una segunda línea. La
  franja ocupa solo su alto: no deja un hueco vacío debajo. El mismo chevron gira
  para apuntar hacia abajo; volver a pulsarlo despliega.
- [ ] Practica un rato y recarga: se recuerda si estaba plegado **mientras hay
  ejercicio**; al volver a la pantalla de bienvenida se ve entero otra vez.
- [ ] Con el asistente plegado, todo lo demás (board, tira, ejercicio) sigue
  usando el ancho completo: nada queda cortado ni descentrado.

## 6. Manager — grupos

- [ ] Manager > **Sections**: arriba está el bloque **Groups** y debajo
  **Sections** (separados por una línea).
- [ ] **+ New group** crea *"New group"*, sale el aviso *Group created* y el
  cursor queda en el nombre listo para escribir.
- [ ] Cambiar el nombre y salir del campo (Tab o clic fuera) guarda al momento:
  aviso *Group saved*. F5: el nombre sigue.
- [ ] Cambiar el color del grupo repinta su punto en el Manager y, en la app, el
  icono del grupo en la tira y los acentos de sus tarjetas.
- [ ] `↑` `↓` cambian el orden de los grupos: en la app cambia el orden de los
  iconos de la tira. El primero no puede subir y el último no puede bajar.
- [ ] `✕` pide confirmación (*"Delete the group … Its sections stay, without a
  group."*). Al aceptar, el grupo desaparece, y sus secciones siguen en
  **Sections** con *— No group —*: en la app cada una pasa a tener su propio
  icono en la tira.

## 7. Manager — secciones

- [ ] Cada fila de **Sections** muestra: asa de arrastre, punto de color, nombre,
  ojo (ocultar), `↑` `↓`. Ya **no** hay badge *L1/L2/R*.
- [ ] Las secciones de panel (*Theory*, *Songbook*, *Rhythm*, *Tools*) van **fijas arriba**, en
  ese orden, sin asa de arrastre y con las flechas apagadas. Llevan un chip **`panel`**:
  sus filas se ven dentro del panel, no como icono propio. El ojo sigue ahí y es lo que
  muestra u oculta el panel entero, y su **Group** no se muestra (un panel no va
  en la tira).
- [ ] El **Color** de la cabecera es el de siempre: paleta de 12 colores en una sección
  normal y **selector libre** en *Theory*, *Songbook* y *Rhythm* (guardan en el ajuste
  que pinta el panel, así que cualquier color vale). El punto de la lista usa ese mismo
  color. En *Rhythm* ese color pinta el metrónomo y la batería (BPM, dots, jugadas);
  *Tools* usa la **paleta**, porque su color es el de su propia sección.
- [ ] Seleccionar *Theory* muestra el bloque con las cinco herramientas y el mástil
  (cuerdas y trastes); apagar una herramienta la quita del panel al volver a la app.
- [ ] Arrastrar por el asa reordena; `↑` `↓` también. F5: el orden se mantiene,
  tanto en la lista como en el board de su grupo.
- [ ] Selecciona una sección: la cabecera del editor tiene **Title**, **Color**,
  **Group** y **Save**/**Delete**. El select *Column* ya no está.
- [ ] Cambia el **Group** a otro grupo y pulsa **Save**: la sección aparece en el
  otro grupo del board y el contador de subsections de ambos grupos cambia.
  Ponlo otra vez en *— No group —* y comprueba que se convierte en icono propio.
- [ ] **+ New section** crea una sección y la deja seleccionada; si estabas en
  una sección de un grupo, la nueva nace en ese mismo grupo.
- [ ] **Ocultar** una sección con el ojo: desaparece de la tira y del board de su
  grupo. Si era el board abierto, al volver a la app el board se cierra solo.
- [ ] **Delete** en una sección de prueba: pide confirmación, se va con sus filas
  y no queda nada suelto (comprobado: la base no deja ítems huérfanos).
- [ ] Fila de **ítem**: crear, editar texto/tag/URL, mover arriba/abajo,
  ocultar ítem, borrar y **Save**. F5: todo sigue. Los cambios se ven en el board
  al volver a la app (o al recargarla).
- [ ] **Save** se resalta cuando hay cambios pendientes y vuelve a la normalidad
  al guardar (*All changes saved*).

## 8. Lo que NO debe haber cambiado

- [ ] **Rutinas**: pestaña Routines del Manager y la pantalla de práctica
  (temporizador, siguiente/omitir, finalizar) funcionan como antes.
- [ ] **Estadísticas**: el panel *Stats* sigue pintando sus gráficos y totales
  (la pestaña *History* del Manager ya no existe: todo vive en el panel).
- [ ] **Ejercicios** y sus herramientas: los botones que abren metrónomo o caja
  de ritmos llevan al panel Rhythm con el foco en el widget.
- [ ] **Ajustes**: queda **App color (accent)** con su *Reset*. Los colores de los
  paneles Theory y Songbook están en el **Color** de su sección, en Sections.
- [ ] **Songbook**: crear canción, FreqBlog, secciones, chart y play del backing.
- [ ] **Mástil (Theory)**: dibuja, cambia de escala/acorde y no se rompe tras
  entrar y salir del board varias veces.
- [ ] **Audio**: una canción local y un backing suenan; el reproductor compartido
  sigue abajo y no se corta al cambiar de board.
- [ ] Sin errores en la consola del navegador (F12 > Console) tras recorrer todo.

## 9. Cómo reportar

Para cada fallo: **número del punto**, qué hiciste exactamente, qué esperabas y
qué pasó (captura o texto). Si es visual, indica el ancho de ventana si crees
que influye (la app es solo para PC).

---

## Apéndice — lo que desapareció a propósito

- Las **tres columnas** (lanes) y el drag&drop de tarjetas entre columnas:
  sustituidos por la tira de iconos y los boards.
- La **tarjeta y el título propios de los paneles**, y las **barras de subcarpeta**
  con sus cajas internas en Theory: sus herramientas son ahora cabeceras del board.
- El botón **Reset layout** y el select **Column** del editor de secciones.
- Las columnas de base de datos `lane` y `full_width` de `sections` (sin uso).
- El aviso flotante de layout (`layout-toast`) y las clases CSS de arrastre de
  tarjetas.

Nada de eso hace falta: si algo de lo que usabas dependía de ello, dímelo y lo
revisamos.

