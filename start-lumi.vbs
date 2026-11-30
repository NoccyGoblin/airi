' Starts the fairy companion without a console window. The Lumi shortcuts in the Start menu and on the desktop run
' this file. To stop her, right-click her and choose Quit AIRI.
'
' It starts the user version: the finished build, without the developer tools. When the code changed since the last
' build, it builds again first. See apps\stage-tamagotchi\scripts\fairy-user-version.mjs.
' start-fairy.cmd still starts the developer version.
'
' What the console window showed goes to fairy-data\logs\companion.log, so a problem can be read afterwards.
' The log of the run before stays in companion.previous.log.
' A second start does nothing: the first one holds port 5173, and a second one on another port would open with
' empty storage.

Option Explicit

Dim shell, fso, root, logs, q, running
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
q = Chr(34)

root = fso.GetParentFolderName(WScript.ScriptFullName)
logs = root & "\fairy-data\logs"

running = shell.Run("cmd /c netstat -ano | findstr " & q & ":5173 " & q & " | findstr LISTENING", 0, True)
If running = 0 Then
  shell.Popup "Lumi is already running, or she is still starting up.", 4, "Lumi", 64
  WScript.Quit
End If

If Not fso.FolderExists(root & "\fairy-data") Then fso.CreateFolder root & "\fairy-data"
If Not fso.FolderExists(logs) Then fso.CreateFolder logs
If fso.FileExists(logs & "\companion.log") Then fso.CopyFile logs & "\companion.log", logs & "\companion.previous.log", True

shell.CurrentDirectory = root
' DevTools stay closed. Daily use does not need them.
shell.Environment("Process")("APP_DEBUG") = "0"
shell.Run "cmd /c " & q & "node " & q & root & "\apps\stage-tamagotchi\scripts\fairy-user-version.mjs" & q & " > " & q & logs & "\companion.log" & q & " 2>&1" & q, 0, False
