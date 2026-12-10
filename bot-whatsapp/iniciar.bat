@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem ===== TROQUE A SENHA ABAIXO (sem espaços e sem os símbolos & % ^) =====
set ADMIN_TOKEN=troque-esta-senha
set TZ=America/Sao_Paulo

if not exist node_modules (
  echo Instalando dependencias na primeira vez. Aguarde, pode demorar alguns minutos...
  call npm install
)

echo.
echo Iniciando o bot. NAO FECHE ESTA JANELA enquanto quiser que ele envie.
echo O painel vai abrir no navegador em instantes.
start "" cmd /c "timeout /t 10 /nobreak >nul && start http://localhost:3000/?token=%ADMIN_TOKEN%"

node index.js
echo.
echo O bot parou. Aperte uma tecla para fechar.
pause
