@echo off
cd /d "%~dp0"
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 365 -subj "/CN=nous.local"
pause
