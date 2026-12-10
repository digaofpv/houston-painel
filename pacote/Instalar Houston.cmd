@echo off
rem Instalador do Houston: dois cliques. Usa o Node que vem junto, em arquivos\node.
chcp 65001 >nul
title Houston - instalador
"%~dp0arquivos\node\node.exe" "%~dp0arquivos\instalador.js" instalar %*
echo.
pause
