# Workflow: arnés de UI (verify-ui)

Cuándo: (a) el usuario lo pide; (b) el cambio no se ve a ojo (esquema/BD, datos,
endpoints, estadísticas, lógica compartida, migraciones); o (c) **arnés a la
tercera**: el usuario dice que un arreglo no funciona o el síntoma vuelve tras
dos intentos. **Nunca** para retoques de UI existente (ver reglas).

Regla de oro: **una hipótesis, una medida**. Se arregla contra números, no contra
impresiones, y se vuelve a medir. Al terminar se borra la instrumentación ad hoc
del código de producción; los pasos temporales no se commitean.

## 1. Servidor desechable

- Para mirar la app en sandbox: `IniciarPracticeHubSandbox.vbs` (puerto 8002,
  `practice_sandbox.db`, badge ámbar «SANDBOX»). El servidor real (8001) no se toca.
- Para medir, un servidor en puerto libre con una copia temporal:

  ```powershell
  $t = Join-Path $env:TEMP 'gph-probe'; New-Item -ItemType Directory -Path $t -Force | Out-Null
  Copy-Item practice.db (Join-Path $t 'copy.db')
  $env:GPH_DB = Join-Path $t 'copy.db'
  Start-Process python -ArgumentList 'server.py','8031' -WorkingDirectory <repo> -WindowStyle Hidden
  $env:GPH_DB = $null
  Invoke-WebRequest http://127.0.0.1:8031/api/ping -UseBasicParsing   # 200
  ```

  Al terminar: matar SOLO ese servidor (filtrar `python.exe` por `server.py` y
  `8031` en `Win32_Process.CommandLine`) y borrar `%TEMP%\gph-probe`.

## 2. Probe CDP reutilizable (`scripts/ui_probe.mjs`)

```powershell
node scripts/ui_probe.mjs --url "http://127.0.0.1:8031/PracticeAssistant/index.html" --steps "<temp>\steps.js"
```

- `--steps` es el cuerpo de una función `async`: se devuelve JSON con `return` y
  se espera con `await wait(ms)`. Ejemplo para muestrear una posición cada 16 ms:

  ```js
  const el = document.querySelector('.selector');
  const samples = [];
  for (let i = 0; i < 30; i++) {
      const r = el.getBoundingClientRect();
      samples.push([Math.round(performance.now()), Math.round(r.top), Math.round(r.height)]);
      await wait(16);
  }
  return { samples, scrollY: window.scrollY };
  ```

- Salida: `RESULT <json>` por stdout; errores de la página por stderr
  (`PAGE ERROR: …`); `PROBE_EXIT 0` si no hubo errores, 1 si los hubo.
- Opciones: `--port 9333`, `--width/--height` (viewport, 1400×900 por defecto),
  `--timeout`, `--settle` (ms tras `load`), `--edge <ruta>` o `EDGE_PATH`.
- Abre Edge headless con perfil temporal, lo cierra y borra al terminar. Node
  ≥ 22 (WebSocket nativo); sin dependencias.

## 3. Leer la medida

- Pulsar/scrollar/hacer lo que el usuario describe dentro de los pasos y devolver
  números; repetir la medida después de cada cambio.
- Reportar las medidas (antes/después), no impresiones; decir qué no se ha medido.
