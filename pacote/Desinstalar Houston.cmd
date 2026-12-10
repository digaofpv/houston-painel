@echo off
rem Desinstalador do Houston: desfaz o que o instalador fez (atalhos, início com o Windows, hooks, firewall).
rem Código de saída do instalador.js: 3 = apagar a pasta inteira; 4 = apagar o programa e manter a pasta dados.
chcp 65001 >nul
title Houston - desinstalar
cd /d "%~dp0"
"%~dp0node\node.exe" "%~dp0instalador.js" desinstalar %*
set "SAIDA=%errorlevel%"
if "%SAIDA%"=="3" goto tudo
if "%SAIDA%"=="4" goto programa
echo.
pause
exit /b %SAIDA%

:tudo
echo.
echo  Apagando a pasta do Houston...
cd /d "%TEMP%"
if not "%~1"=="--sim" pause
(goto) 2>nul & rmdir /s /q "%~dp0."
exit /b 0

:programa
echo.
echo  Desinstalado.
cd /d "%TEMP%"
if not "%~1"=="--sim" pause
(goto) 2>nul & rmdir /s /q "%~dp0node" & del /q "%~dp0Desinstalar Houston.cmd"
exit /b 0
