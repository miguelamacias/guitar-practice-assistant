' Lanza Guitar Practice Hub como ventana de app (Edge en modo --app: sin
' pestanas ni barra de direcciones, maximizada).
' - Si el servidor no responde en el puerto 8001, lo arranca oculto y espera al ping.
' - Despues abre la interfaz en la ventana. Si el servidor no llega a levantar, avisa.
' Usa http://localhost:8001 (mismo origen que IniciarPracticeHub.vbs) para no perder
' el estado guardado en localStorage (preferencias de UI, sesion en pausa...).
' El ping va a 127.0.0.1 para no depender de como resuelva localhost.
'
' Icono nitido en la barra de tareas: la ventana --app solo da un icono de 32 px
' (borroso al 125%), asi que el acceso directo de escritorio / Menu Inicio que
' lanza este .vbs lleva el icono favicon.ico y el AppUserModelID de la ventana
' (MSEdge.localhost_/Pracstant/index.html): al fijarla, Windows usa el del acceso
' directo. Si cambia la URL, el AUMID cambia y hay que leerlo de la ventana
' (SHGetPropertyStoreForWindow, PKEY_AppUserModel_ID) y ponerlo en el acceso directo.
Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
APP_URL = "http://localhost:8001/PracticeAssistant/index.html"
PING_URL = "http://127.0.0.1:8001/api/ping"

Function ServerUp()
    ServerUp = False
    On Error Resume Next
    Set req = CreateObject("MSXML2.ServerXMLHTTP.6.0")
    If Err.Number = 0 Then
        req.setTimeouts 400, 400, 400, 400
        req.open "GET", PING_URL, False
        req.send
        If Err.Number = 0 Then
            If req.status = 200 Then ServerUp = True
        End If
    End If
    On Error GoTo 0
End Function

If Not ServerUp() Then
    WshShell.CurrentDirectory = scriptDir
    WshShell.Run "python server.py 8001", 0, False
    For i = 1 To 40
        WScript.Sleep 250
        If ServerUp() Then Exit For
    Next
End If

If Not ServerUp() Then
    MsgBox "The Practice Hub server did not answer on port 8001." & vbCrLf & _
           "Start IniciarPracticeHub.vbs once to see the error.", _
           vbExclamation, "Guitar Practice Hub"
    WScript.Quit 1
End If

edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
If Not fso.FileExists(edge) Then edge = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
If Not fso.FileExists(edge) Then
    edge = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Microsoft\Edge\Application\msedge.exe"
End If
If fso.FileExists(edge) Then
    WshShell.Run """" & edge & """ --app=" & APP_URL & " --start-maximized", 1, False
    ' El flag --start-maximized no es fiable si Edge ya tenia proceso vivo (la
    ' ventana sale a media pantalla). PracticeHubMaximize.ps1 espera a la ventana
    ' y la maximiza con ShowWindow: ahi viven el video y el cronometro auxiliar.
    WshShell.Run "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & _
        scriptDir & "\PracticeHubMaximize.ps1""", 0, False
Else
    ' Sin Edge: el navegador predeterminado, como hasta ahora.
    WshShell.Run APP_URL
End If
