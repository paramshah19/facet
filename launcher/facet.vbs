' Facet launcher: starts the Facet server in the background if it isn't running, then opens Facet
' in its own app window (Chrome, else Edge). Runs without a console window. Started by the
' "Facet" Start Menu shortcut that launcher\install.ps1 creates.
Option Explicit

Const PORT = 3001
Dim shell, fso, root, url, logDir, i
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
url = "http://localhost:" & PORT & "/"

Function ServerUp()
  Dim http
  ServerUp = False
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 1000, 1000, 1000, 1000
  http.Open "GET", "http://127.0.0.1:" & PORT & "/api/health", False
  http.Send
  If Err.Number = 0 Then
    If http.Status = 200 Then ServerUp = True
  End If
  On Error GoTo 0
End Function

If Not ServerUp() Then
  logDir = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Facet"
  If Not fso.FolderExists(logDir) Then fso.CreateFolder logDir
  ' Build the web app on first run (or after `git pull` removed it).
  If Not fso.FileExists(root & "\web\dist\index.html") Then
    shell.Run "cmd /c cd /d """ & root & """ && npm run build > """ & logDir & "\build.log"" 2>&1", 0, True
  End If
  shell.Run "cmd /c cd /d """ & root & """ && set PORT=" & PORT & " && npm start > """ & logDir & "\server.log"" 2>&1", 0, False
  For i = 1 To 60
    WScript.Sleep 500
    If ServerUp() Then Exit For
  Next
  If Not ServerUp() Then
    MsgBox "Facet could not start. See " & logDir & "\server.log", vbExclamation, "Facet"
    WScript.Quit 1
  End If
End If

Function FindBrowser()
  Dim candidates, c, local
  local = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%")
  candidates = Array( _
    shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\Google\Chrome\Application\chrome.exe", _
    shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Google\Chrome\Application\chrome.exe", _
    local & "\Google\Chrome\Application\chrome.exe", _
    shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe", _
    shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\Microsoft\Edge\Application\msedge.exe")
  FindBrowser = ""
  For Each c In candidates
    If fso.FileExists(c) Then
      FindBrowser = c
      Exit Function
    End If
  Next
End Function

Dim browser
browser = FindBrowser()
If browser = "" Then
  shell.Run url
Else
  shell.Run """" & browser & """ --app=" & url, 1, False
End If
