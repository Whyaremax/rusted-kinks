@echo off
setlocal
cd /d "%~dp0"
call "%ProgramFiles%\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
set "HEADERS=%LOCALAPPDATA%\node-gyp\Cache\22.2.0"
rem Keep finite checks and precise geometry while optimizing across translation units.
cl /nologo /std:c++17 /EHsc /W4 /O2 /Ob3 /Ot /GL /Gy /Gw /fp:precise /MT /LD /DNAPI_VERSION=8 /I"%HEADERS%\include\node" render.cpp /link /LTCG /INCREMENTAL:NO /OPT:REF /OPT:ICF /out:kd11.node "%HEADERS%\x64\node.lib" /delayload:node.exe delayimp.lib user32.lib gdi32.lib d3d11.lib dxgi.lib d3dcompiler.lib
exit /b %errorlevel%
