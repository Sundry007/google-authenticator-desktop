Option Explicit
' 谷歌验证器 (DeskAuth) 无黑框启动脚本
Dim sh, fso, dir, exe, mainJs
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
exe = dir & "\node_modules\electron\dist\electron.exe"
mainJs = dir & "\dist-electron\main.cjs"

If Not fso.FileExists(exe) Then
  MsgBox "未找到 Electron，请先在项目目录运行 npm install。", 48, "谷歌验证器"
  WScript.Quit 1
End If
If Not fso.FileExists(mainJs) Or Not fso.FileExists(dir & "\dist\index.html") Then
  MsgBox "尚未构建，请先在项目目录运行 npm run build。", 48, "谷歌验证器"
  WScript.Quit 1
End If

sh.CurrentDirectory = dir
sh.Run """" & exe & """ """ & dir & """", 0, False
