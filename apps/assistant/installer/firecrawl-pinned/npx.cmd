@echo off
setlocal DisableDelayedExpansion
if not "%~1"=="-y" exit /b 64
if not "%~2"=="firecrawl-mcp@3.41.0" exit /b 64
if not "%~3"=="" exit /b 64
if not "%FIRECRAWL_CLOUD%"=="off" exit /b 65
if not "%npm_config_offline%"=="true" exit /b 65
"%~dp0..\node\node.exe" "%~dp0run.cjs"
exit /b %ERRORLEVEL%
