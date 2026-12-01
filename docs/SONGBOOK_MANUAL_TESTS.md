# Songbook — Plan de pruebas manuales

Checklist para comprobar el Songbook a mano, en este orden. Cada punto dice
**qué hacer** y **qué debería pasar**. Si algo no coincide, apunta el punto, la
acción exacta y lo que viste (§ *Cómo reportar*).

---

## 0. Antes de empezar

- [ ] **Backup**: `practice.db` se copia solo al arrancar el servidor
  (`backups/practice-backup-YYYYMMDD.db`, se guardan los 7 últimos). Si vas a
  probar el borrado de canciones, haz antes una copia manual y compruébala:
  `backups/practice.db.pre-songbook.…bak` o una nueva con fecha de hoy.
- [ ] **Sandbox primero** para lo destructivo: `IniciarPracticeHubSandbox.vbs`
  (usa `practice_sandbox.db`). Lo de cada día (crear, practicar, evaluar) se
  puede probar ya en la app normal.
- [ ] Abre el Manager (botón **Manage**) y comprueba que existe la pestaña
  **Songbook** entre *Sections* y *Guitars*.
- [ ] En **Settings** > *Songbook* el checkbox **Show Songbook section** está
  marcado.
- [ ] En **Settings** > *Appearance* están **App color (accent)**, **Theory
  Section color** y **Songbook color** (con su *Reset* cada uno). Cambiar el del
  Songbook repinta su cabecera, estrellas, chips y botones al momento.

**No hace falta probar**: móvil ni tablet. La interfaz es solo para PC.

---

## 1. Manager — crear una canción

- [ ] Songbook > **+ New song** → aparece una canción "New song" seleccionada y
  el editor con la pestaña **Details**.
- [ ] Una canción recién creada nace en estado **Preview** (el select de Status
  viene en Preview, y la tarjeta y el workspace muestran el chip *Preview* en
  gris). Es el paso previo a *Learning*; el filtro **Preview** de la lista la
  encuentra.
- [ ] Pon título, artista, duración `4:10`, estado *Learning*, dificultad 3 y
  una nota. **Save song** → el botón deja de estar resaltado y sale el aviso
  "Song saved".
- [ ] Recarga la página (F5): la canción sigue con esos datos y sigue
  seleccionada.
- [ ] Escribe el título vacío y guarda → aviso, no guarda (el título es
  obligatorio).
- [ ] Duración con basura (`abc`) → aviso de formato, no guarda.

## 2. Manager — FreqBlog (cabecera) y Theory

- [ ] **Fill from FreqBlog** es un solo botón a la derecha de *Title* / *Artist*
  (no dentro de Theory) y **no hay buscador aparte**: la consulta es el título y
  el artista ya escritos ("Título - Artista").
  - Sin título ni artista → aviso "Write a title and an artist first".
  - Sin API key en Settings → aviso "No FreqBlog API key saved yet" y salta a la
    pestaña Settings.
  - Con un único resultado → rellena BPM, tonalidad (concert) y duración y avisa
    "Metadata filled — review it and save the song"; el botón recupera su texto.
  - Con varios resultados → se abre un **menú bajo el botón** con
    `track — artista · álbum`; elegir uno lo rellena y el menú se cierra. Clicar
    fuera del menú o pulsar Escape también lo cierra. El menú queda **dentro**
    del panel (no se corta por la derecha).
  - Sin resultados → "Not found in FreqBlog — check the title and the artist".
  - Con BPM / tonalidad / duración ya escritos → **pregunta** antes de
    sobrescribir; cancelar no cambia nada. Si todo coincide → "Nothing to fill".
  - Guarda la canción: en Theory aparece "Metadata source: freqblog (key
    confidence …) · alternate BPM …".
- [ ] Pestaña **Theory**: BPM, Capo, Tuning, Key (concert), Key (shapes) y Time
  signature. **No** hay BPM target ni BPM achieved (el Songbook no trabaja por
  objetivos de tempo ni guarda tempo en los logs).
- [ ] **Capo → Key (shapes)**: con Key (concert) = `A`, pon Capo 2 → Key (shapes)
  pasa a `G` automáticamente; Capo 5 → `E`; vuelve a Capo 0 → otra vez `A`.
  Con Key (concert) vacía, mover el capo **no** rellena Key (shapes).
- [ ] Comprueba que **no** se tocan: estructura, chart ni la evaluación.

## 3. Manager — Media

- [ ] **+ Choose local file** con un MP3 → fila con la ruta, la etiqueta del ID3
  (título — artista) y el rol *Audio / Backing*.
- [ ] Con un solo backing, el radio **Primary** queda marcado solo.
- [ ] Añade un segundo backing: el primary no cambia. Marca el otro → el
  primero se desmarca.
- [ ] Un backing con la URL vacía no puede ser primary (radio deshabilitado).
- [ ] Cambia el rol de un backing a *Reference* → su radio *Primary* se
  deshabilita y se desmarca.
- [ ] **+ YouTube** y **+ External link** piden URL y etiqueta. Elimina una fila
  con la ✕ → desaparece.
- [ ] **Save** y recarga: todo sigue igual, incluido el primary.

## 4. Manager — Structure y Chart

- [ ] **Structure** > **+ Add section**: el **inicio viene relleno** con el fin de
  la sección anterior, sin hueco (la primera empieza en `0:00`). Las secciones se
  **tocan** —el fin de una es el inicio de la siguiente— y eso **no** cuenta como
  solape. Elige tipo *Intro*:
  si el nombre está vacío se rellena solo con "Intro" (y si cambias el tipo
  vuelve a seguirlo hasta que escribas un nombre propio). Fin `0:14`, color y
  notas.
- [ ] Añade "Verse 1" → inicio `0:14` automático (el fin del Intro); escribe el
  fin **`145`** y comprueba que se formatea solo a **`1:45`** mientras escribes.
  Añade "Chorus" (inicio `1:45` automático, sin hueco) y una sin tiempos.
- [ ] En el desplegable de tipo aparece **Pre chorus** (entre *Verse* y *Chorus*)
  y su color por defecto es el amarillo; añade uno y comprueba que se guarda así.
- [ ] El campo **Duration** de Details hace lo mismo: escribir `241` deja `2:41`.
- [ ] Fin menor o igual que el inicio (`1:00`–`0:30`) → al guardar avisa, no
  guarda.
- [ ] Solapes: pon Chorus `0:45–1:30` (empezando **antes** de que acabe el Verse,
  no justo en su fin) → aparece el aviso ámbar "Overlapping sections (allowed)" y
  **sí** se puede guardar.
- [ ] Botones ↑ / ↓ reordenan las secciones; guarda y recarga: el orden se
  mantiene.
- [ ] **Chart** con **With lyrics**: escribe en **Whole song** (p. ej.
  `D           Bm` / `Whole song line`) y, eligiendo "Verse 1" en el selector,
  su bloque. El **preview** muestra "WHOLE SONG" arriba y luego cada sección con
  acordes encima de la letra, en monoespaciado.
- [ ] Con una sección concreta elegida en el selector del **Chart** (p. ej.
  "Chorus"), escribe sus acordes y **Save song**: la sección **sigue elegida**
  (no vuelve a la primera), sus acordes quedan guardados y al recargar sigue ahí.
  Lo mismo si añades o quitas otra sección: la elegida no cambia de identidad.
- [ ] Pega un chart copiado de otra web (suele traer espacios de ancho cero): las
  líneas de acordes deben salir **pintadas con el color de la sección** en *With
  lyrics* y **más grandes** en *Only chords*, y transponerse al pulsar `−`/`+`.
- [ ] Y una línea **entre paréntesis** (`( C#m  A  E  B )`, `(C#m A E B) x2`) o con
  barras (`| D | G |`), que son las partes instrumentales: se pintan y se
  transpiran igual, y los paréntesis/barras se quedan donde están. Una línea de
  letra que empiece por `A` ("A darle vida…") **no** debe pintarse.
- [ ] Cambia a **Only chords**: mismos bloques (Whole song + sección), pero el
  texto es **otro** (el de acordes) y el preview lo enseña **más grande**. El
  botón **Copy from lyrics** rellena esos textos desde los de letras (pregunta
  antes de pisar lo que haya). Escribe una progresión sólo en "Chorus" y guarda:
  al recargar sigue ahí y el chart de letras no se ha tocado.
- [ ] Cambia a **Free text**: un solo textarea, sin selector de sección, y el
  preview muestra solo ese texto, sin interpretar (tabs, notas, lo que sea).
- [ ] Vuelve a **With lyrics** y comprueba que su texto sigue intacto. Guarda.

## 5. Manager — Tools y Evaluation

- [ ] **Tools**: activa el metrónomo (158, 4/4, 8th notes, acento) y el drum
  machine (preset, grid, swing). **Save** y recarga: los valores vuelven.
- [ ] **Evaluation** > **+ Add log**: fecha de hoy, Feel (estrellas),
  secciones practicadas (chips) y notas. El primer chip es
  **Whole song**: se marca como cualquier otro y **se guarda en el log** (puedes
  marcarlo junto a *Solo* si hiciste las dos cosas). **Save evaluation** → el
  log de hoy aparece arriba. No hay dificultad por sesión: la de la canción está
  en su ficha.
- [ ] Vuelve a pulsar el botón (ahora "Edit today's log") → **edita el mismo log**
  (no crea otro). Comprueba el histórico debajo.
- [ ] Cada línea del histórico tiene una **✕**: pide confirmación y borra ese log
  (la ✕ está también en el histórico del Manager). Al borrar el de hoy, el botón
  vuelve a "+ Add log".
- [ ] No hay campo de BPM: los logs no guardan tempo (ni objetivo ni alcanzado).

## 6. Manager — ocultar, mostrar y borrar

- [ ] **Hide** → el botón pasa a **Unhide**, la tarjeta se muestra apagada con
  la etiqueta *Hidden* y, con **Show hidden** desmarcado, desaparece de la lista.
- [ ] Sin **Show hidden**, la canción oculta **no** aparece en la app ni en el
  selector de recursos de un ejercicio.
- [ ] **Unhide** → vuelve a todas partes.
- [ ] **Delete** → pide confirmación y avisa si algún ejercicio apunta a la
  canción. (En sandbox.) Al aceptar, desaparece la canción, sus medios,
  secciones y logs.

## 7. App — lista de canciones

- [ ] Recarga la app (F5): la sección **Songbook** aparece después de *Theory*.
- [ ] Las tarjetas muestran estado, duración, tonalidad (concert → shapes si
  difieren), capo, BPM, backing principal y "N logs · last …". Las
  tarjetas se reparten todo el ancho de la sección (con 1, 2 o 3 canciones se
  estiran; el hueco que sobraba a la derecha no vuelve).
- [ ] **La tarjeta entera abre la canción**: no hay botón *Open*. Al pasar el
  ratón se ilumina el borde y aparece `›` a la derecha; clicar en cualquier punto
  (título, backing, pie) abre el workspace, y con la tarjeta enfocada por teclado
  (Tab) la abre **Enter** o **Espacio**. La vuelta es la flecha `←`.
- [ ] Debajo de las tarjetas, la franja **+ New song** ocupa toda la fila: abre el
  Manager en la pestaña Songbook con una canción nueva ya creada y el título
  seleccionado para escribir encima.
- [ ] Al cerrar el Manager, la lista de la app **se refresca sola** (aparece la
  canción nueva, o los cambios de título/estado): no hace falta F5. Lo mismo al
  guardar, ocultar o borrar una canción desde el Manager.
- [ ] En el workspace, la franja de datos (**DURATION, KEY, CAPO, BPM, TUNING,
  TIME, DIFFICULTY**…) reparte sus tarjetas por todo el ancho, todas del mismo
  tamaño y **en una sola línea**, también con una canción que tenga rellenos
  todos los campos.
- [ ] El buscador filtra por título y artista; el selector por estado; ambos se
  recuerdan tras recargar.
- [ ] En Settings, desmarca **Show Songbook section** → la sección desaparece
  de la app; vuelve a marcarlo → reaparece con los datos intactos.

## 8. App — workspace, backing y A-B

- [ ] **Clic en la tarjeta** → la lista se sustituye por el workspace (sin
  overlay): título, artista y estado **en una misma línea**, con la **casita de
  vuelta al final de esa línea** (misma que el botón *Back* del fretboard;
  tooltip "Back to Songbook"), chips de metadatos, **Backing Track**, Structure,
  Chord chart y Evaluation. Aquí **no** hay FreqBlog: los metadatos se rellenan
  desde el Manager al crear la canción.
- [ ] Botón **Edit** (a la izquierda de la casita) → abre el Manager en la
  pestaña **Songbook** con **esa** canción ya seleccionada y el panel *Details*
  abierto, sin pasar por la lista. Al cerrar el Manager, el workspace se refresca
  con lo que hayas cambiado.
- [ ] **Backing Track**: un bloque con el mismo marco que *Structure* y *Chord
  chart*, con su título y, en la misma línea, el selector de medios (primary
  marcado), el botón **▶** y los chips de los demás medios (un PDF abre otra
  pestaña). El botón **▶** arranca el backing que muestra el selector y cambia a
  **❚❚** mientras suena; también refleja el play/pausa hecho desde la barra.
  **Cambiar** de backing en el selector ya lo carga y lo pone a sonar. El
  selector es ancho de sobra y su flecha no tapa el texto más largo. El resto
  del transporte (seek, tiempo, loop, A-B) sigue en la barra inferior de la app.
- [ ] Clic en una sección con tiempos → salta a su inicio y **reproduce** en la
  barra; su bloque del chart se resalta. Una sección sin tiempos solo hace
  scroll.
- [ ] Botón **A–B** de una sección → el rango de la barra queda en los límites de
  esa sección, el loop se cierra al llegar al final (se oye el salto al inicio)
  y aparece el chip `A–B a–b` junto al selector; la ✕ lo quita.
- [ ] Cambia de backing en el selector → se carga el otro (suena en la barra) y
  **se limpia** el A-B. Vuelve a la lista y abre otra canción → tampoco arrastra
  el A-B.
- [ ] **La casita ⌂ de vuelta** (al final de la línea del título) → lista con el
  buscador y el filtro que tuvieras.
- [ ] Reload (F5) con una canción abierta → se reabre esa canción.

## 9. App — timeline y transposición (fase 7)

- [ ] Con duración y secciones con tiempos, encima de los chips aparece la
  **timeline**: una fila con las secciones proporcionadas y el eje `0:00 … 4:10`.
  Con solapes, una fila por carril y ningún bloque encima de otro. Las secciones
  **se tocan sin rendijas**: solo la primera y la última llevan las esquinas
  redondeadas (los extremos de la franja); las uniones entre barras van a
  escuadra.
- [ ] Cada bloque muestra su nombre si hay sitio; las secciones muy cortas no lo
  muestran (para no quedar cortado) pero al pasar el ratón sale su nombre y su
  rango. La franja es lo bastante alta para leer los nombres.
- [ ] Clic en un bloque de la timeline → igual que clicar la sección (se resalta
  y suena desde su inicio).
- [ ] Dale al **play** del backing: la sección que suena se ilumina sola —la barra
  de la timeline se enciende por dentro y brilla con su propio color, y su chip
  de *Structure* hace lo mismo— y va cambiando al pasar de una a otra (también
  con el loop A–B). Si hay un hueco entre dos secciones (tiempos escritos a mano)
  **no se apaga**: sigue encendida la anterior hasta que empieza la siguiente. Al
  pausar se queda donde estaba; si suena otro audio de la app o un preview de
  YouTube, no se resalta nada.
- [ ] Sin duración (0) o sin secciones con tiempos → no hay timeline, solo la
  lista.
- [ ] En **Chord chart**, cada bloque (Whole song y cada sección) se **pliega**
  pulsando su cabecera: se queda solo el título con la flecha y el texto
  desaparece; se recuerda al recargar la página. Clicar una sección de abajo
  vuelve a desplegar su bloque.
- [ ] Los acordes se ven **en negrita y en el color de la sección** (el bloque
  Whole song usa el color de acento de la app); la letra queda en blanco normal.
- [ ] En **Chord chart**, con el botón `−` / `+` / valor central: los acordes
  cambian de tono (D → E con +2) manteniendo las columnas, y la letra no se
  toca. El valor central vuelve al **valor por defecto, que es el capo de la
  canción** (capo 2 → `-2`, D Bm se ve C Am). Recarga: el chart vuelve a ese
  valor por defecto (la transposición es solo una vista, el texto guardado no
  cambia).
- [ ] En modo *Free* no aparecen los botones de transposición.
- [ ] En la cabecera de **Chord chart** hay un chip **Follow**: con la canción
  sonando, al cambiar de sección el chart se desplaza solo hasta el bloque que
  suena y lo marca con el borde de acento. Respeta los bloques plegados y no
  recentra mientras lees. Sin backing local el chip sale deshabilitado.
- [ ] La cabecera de **Chord chart** pliega la tarjeta entera (un solo clic en el
  título o en la flecha `▾`): desaparecen todos los bloques y se recuerda al
  recargar. Los `−/+`, el chevron del modo y el propio chip **Follow** siguen
  funcionando sin plegar la tarjeta.
- [ ] En **Backing Track**, junto al nombre del backing, hay un chip
  **Auto-play**: al encenderlo se enciende también **Follow**. Cierra la canción y
  vuelve a abrirla **desde la lista** → **no** arranca nada (navegar a mano nunca
  reproduce). Arranca al pulsar **Play** en un ejercicio que tenga la canción como
  recurso en modo *study*. Es por canción: en otra canción el chip está apagado.
  Al recargar la página no arranca; con YouTube el chip no aparece.
- [ ] En la cabecera de **Chord chart** hay un **chevron con el modo** (*With
  lyrics ▾*): al elegir **Only chords** o **Free text** el bloque se repinta al
  momento y el modo queda guardado en la canción (reload y sigue). Cada modo
  tiene su propio texto: cambiar de uno a otro no pisa los demás.
- [ ] **Only chords**: mismos bloques (Whole song + secciones), con las líneas de
  acordes **más grandes**, en negrita y en el color de la sección; la
  transposición `−/+` sigue disponible (default: el capo).
- [ ] **Cabeceras de *Only chords***: con solo **algunas** secciones rellenas (el
  resumen de progresiones), la cabecera del bloque es el **tipo** (`VERSE`,
  `PRE CHORUS`, `CHORUS`, `BRIDGE`…) **sin tiempos**, y la nota de la tarjeta dice
  `Chords only · summary`. Si se rellenan **todas**, vuelve `Verse 1 · 0:15–0:30`.
  En *With lyrics* no cambia nada.

## 10. App — YouTube y documentos

- [ ] Media de tipo **YouTube** en una canción: al elegirla se abre el modal de
  preview y aparece "YouTube preview only"; clicar una sección **no** mueve el
  vídeo y no hay botones A–B.
- [ ] Un medio con rol *Chart* (PDF/imagen) aparece como chip "Other media" y
  abre el documento en otra pestaña.

## 11. App — evaluación

- [ ] Sin log de hoy: **+ Add log** abre el formulario precargado con el último
  log. Estrellas, secciones y notas → **Save evaluation** →
  aviso y el histórico se actualiza.
- [ ] El chip **Whole song** existe siempre (aunque la canción no tenga
  secciones) y, al guardar, el log muestra `Whole song` junto a las secciones
  marcadas; al reabrir el log de hoy aparecen marcadas las mismas.
- [ ] Con log de hoy: el formulario ya está abierto ("Edit today's log") y
  guardar **actualiza** ese log.
- [ ] No hay gráfica de progreso de BPM (el Songbook no registra tempo).

## 12. Recurso de canción en un ejercicio

- [ ] Manager > **Exercises** (catálogo) > abre un ejercicio > **Resources** >
  picker → al final aparecen `Song: Título — Artista` de las canciones
  visibles.
- [ ] Elige una canción → aparece `mode: study | backing`. Elige *study* y
  guarda; recarga y comprueba que el modo sigue.
- [ ] Asigna ese ejercicio a un slot de una rutina (Routines) y dale a
  **Start Practicing** > **Play**:
  - `study` → se revela la sección Songbook, se abre la canción y se hace scroll.
  - `backing` → solo suena el backing principal, sin abrir el workspace.
- [ ] Oculta la canción y vuelve a guardar el ejercicio: la fila se queda con la
  etiqueta "— unavailable" y el aviso "Song hidden or deleted", y **el guardado
  no borra la referencia**.
- [ ] Con la canción oculta, Play en el ejercicio → aviso "Song hidden" y **no**
  se abre la canción.
- [ ] Canción sin backing + recurso en modo *backing* → aviso "This song has no
  backing track".
- [ ] Un ejercicio no puede tener dos audios: si añades un backing normal y una
  canción, solo suena uno.

## 13. Regresión (lo que ya existía)

- [ ] Una rutina normal (sin canciones) arranca, cuenta atrás, cambia de
  ejercicio y termina como siempre.
- [ ] Un ejercicio con backing MP3 normal suena; la barra permite play/pausa,
  seek, loop y A-B a mano.
- [ ] Metrónomo y drum machine arrancan y guardan su configuración.
- [ ] **History** (Manager) sigue mostrando sesiones y estadísticas; los plays
  del Songbook cuentan como audio normal.
- [ ] Scrobbling: si está activo, un backing escuchado desde el Songbook se
  encola como cualquier pista.
- [ ] La app no se rompe si el servidor no responde (`/api/songbook` caído): la
  sección muestra "Could not load the songbook".

## 14. Datos

- [ ] Al arrancar el servidor se crea la copia diaria en `backups/`.
- [ ] Las tablas `songs` / `song_folders` (índice de archivos locales) siguen
  intactas y las listas de *Backing Tracks* funcionan igual.
- [ ] Ocultar una canción no borra nada: al mostrarla otra vez, medios,
  secciones, chart y logs siguen ahí.
- [ ] No hay datos de canciones en `localStorage` (solo preferencias: filtro,
  búsqueda, canción abierta y última sección).

---

## Cómo reportar

Si algo falla, apunta:

1. **Punto del checklist** (por ejemplo "8 — A-B de una sección").
2. **Qué hiciste** exactamente (canción, botones, valores).
3. **Qué esperabas** y **qué pasó**.
4. Si se puede: **captura** de la zona y **mensaje de la consola** (F12 >
   Console) si hay líneas en rojo.

Con eso se puede reproducir sin adivinar.
