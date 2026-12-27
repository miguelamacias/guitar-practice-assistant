# Maximiza la ventana de la app (Edge --app) en cuanto aparece.
# El flag --start-maximized de Edge no se aplica de forma fiable cuando su
# proceso ya estaba vivo: la ventana sale a media pantalla. ShowWindow
# (SW_MAXIMIZE) si funciona siempre. Lo llama IniciarPracticeHubApp.vbs.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class GphWindow {
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
}
"@
for ($i = 0; $i -lt 40; $i++) {
    $w = Get-Process msedge -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowTitle -eq 'Guitar Practice Hub' } |
        Select-Object -First 1
    if ($w) {
        $h = $w.MainWindowHandle
        if ($h -ne [IntPtr]::Zero -and -not [GphWindow]::IsZoomed($h)) {
            [GphWindow]::ShowWindow($h, 3) | Out-Null
        }
        exit 0
    }
    Start-Sleep -Milliseconds 250
}
exit 0
