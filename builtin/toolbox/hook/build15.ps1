$ErrorActionPreference = "Continue"
Set-Location "H:\Tools\DaLiTools\modules\screen\hook"
$gcc = 'C:\Users\Administrator\AppData\Local\Microsoft\WinGet\Packages\BrechtSanders.WinLibs.POSIX.UCRT_Microsoft.Winget.Source_8wekyb3d8bbwe\mingw64\bin\gcc.exe'
$src = 'H:\Tools\DaLiTools\temp\uitrans\injectA'
& $gcc -shared -O2 -Wall -I"$src" -o dali_hook_new.dll hook15.c "$src\minhook_src\buffer.c" "$src\minhook_src\hook.c" "$src\minhook_src\trampoline.c" "$src\minhook_src\hde\hde32.c" "$src\minhook_src\hde\hde64.c" -lgdi32 2>&1 | Out-File -Encoding ascii build15.log
Write-Output "exit=$LASTEXITCODE"
if (Test-Path dali_hook_new.dll) { Get-Item dali_hook_new.dll | Select-Object Name,Length | Format-List | Out-String }
Get-Content build15.log -TotalCount 40
