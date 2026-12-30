' Launch the check-in server with no visible window (called by Windows Task Scheduler).
'
' Usage: wscript.exe start-hidden.vbs [port] [nodeExe]
' Running node directly from a scheduled task flashes a console window, so this
' launcher starts it with window style 0 and appends stdout/stderr to logs/service.log.
' nodeExe priority: 2nd CLI arg > CHECKIN_NODE env var > node from PATH
' NOTE: keep this file ASCII-only; classic WSH does not read UTF-8 without BOM reliably.
Option Explicit

Dim fso, shell, scriptDir, projectRoot, port, logsDir, nodeExe, envNode, cmd

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

' This file lives in <project root>\scripts\service\
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
projectRoot = fso.GetParentFolderName(fso.GetParentFolderName(scriptDir))

port = "3000"
If WScript.Arguments.Count > 0 Then port = Trim(WScript.Arguments(0))
If port = "" Then port = "3000"

' node path: can be passed via install.ps1 -NodePath (handles nvm/nvmd PATH changes)
nodeExe = ""
If WScript.Arguments.Count > 1 Then nodeExe = Trim(WScript.Arguments(1))
If nodeExe = "" Then
  envNode = shell.ExpandEnvironmentStrings("%CHECKIN_NODE%")
  If envNode <> "%CHECKIN_NODE%" Then nodeExe = Trim(envNode)
End If
If nodeExe = "" Then nodeExe = "node"

logsDir = fso.BuildPath(projectRoot, "logs")
If Not fso.FolderExists(logsDir) Then fso.CreateFolder logsDir

' Rotate the log at startup so a long-running service cannot fill the disk:
' once service.log passes 5 MB it is renamed to service.log.1 (previous .1 replaced).
logFile = fso.BuildPath(logsDir, "service.log")
If fso.FileExists(logFile) Then
  If fso.GetFile(logFile).Size > 5242880 Then
    backup = fso.BuildPath(logsDir, "service.log.1")
    If fso.FileExists(backup) Then fso.DeleteFile backup, True
    fso.MoveFile logFile, backup
  End If
End If

cmd = "cmd /c set PORT=" & port & "&& cd /d """ & projectRoot & """ && """ & nodeExe & """ server.js >> """ & logsDir & "\service.log"" 2>&1"

' 0 = hidden window, False = do not wait for the process to exit
shell.Run cmd, 0, False
