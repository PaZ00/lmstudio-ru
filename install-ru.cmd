@echo off
setlocal
cd /d "%~dp0"
title LM Studio Russian Installer

echo.
echo  ============================================================
echo    LM STUDIO - RUSSIAN INSTALLER
echo  ============================================================
echo.

set "NODE_EXE="

if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE if exist "%APPDATA%\npm\node.exe" set "NODE_EXE=%APPDATA%\npm\node.exe"
if not defined NODE_EXE (
  for /f "delims=" %%i in ('where node 2^>nul') do (
    if not defined NODE_EXE set "NODE_EXE=%%i"
  )
)

if not defined NODE_EXE goto NONODE

echo   Node.js: %NODE_EXE%
echo.

set "PATCHER=rusi-lmstudio.js"
if not exist "%PATCHER%" goto NOPATCHER

rem ???????? ????????? ??????? (???????? --check ??? --restore).
"%NODE_EXE%" "%PATCHER%" %*
set "RC=%ERRORLEVEL%"

echo.
if "%RC%"=="0" goto SUCCESS
goto FAILED

:SUCCESS
echo  ============================================================
echo    DONE. Open LM Studio - interface is in Russian.
echo  ============================================================
echo.
echo  (Russian: gotovo, otkroyte LM Studio)
goto END

:FAILED
echo  ============================================================
echo    NOT COMPLETED / code %RC%
echo    LM Studio files were not changed or were restored.
echo  ============================================================
goto END

:NONODE
echo   [!] Node.js not found.
echo.
echo   This installer needs Node.js - free runtime.
echo   Download LTS: https://nodejs.org/
echo   Install with default options and run this file again.
echo.
goto END

:NOPATCHER
echo   [!] rusi-lmstudio.js not found next to this file.
echo       Both files must be in the same folder.
echo.

:END
echo.
echo  Press any key to close.
pause >nul
endlocal