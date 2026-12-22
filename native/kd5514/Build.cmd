@echo off
setlocal
cd /d "%~dp0"
call "%ProgramFiles%\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
if not defined HEADERS set "HEADERS=%LOCALAPPDATA%\node-gyp\Cache\22.2.0"
if not defined GLSLANG set "GLSLANG=%VULKAN_SDK%\Bin\glslangValidator.exe"
rem Keep finite checks and precise geometry while optimizing across translation units.
set "CXX=/nologo /std:c++17 /EHsc /W4 /O2 /Ob3 /Ot /GL /Gy /Gw /fp:precise /MT /LD /DNAPI_VERSION=8"
set "LINKARGS=/LTCG /INCREMENTAL:NO /OPT:REF /OPT:ICF /delayload:node.exe delayimp.lib user32.lib gdi32.lib"
if not exist dist\windows mkdir dist\windows
if /i "%~1"=="vulkan" goto vulkan
if /i "%~1"=="dx12" goto dx12
cl %CXX% /I"%HEADERS%\include\node" render.cpp /link %LINKARGS% /out:kd11.node "%HEADERS%\x64\node.lib" d3d11.lib dxgi.lib d3dcompiler.lib || exit /b 1
if /i "%~1"=="dx11" exit /b 0
:dx12
cl %CXX% /I"%HEADERS%\include\node" /Fo"dist\windows\dx12.obj" dx12.cpp /link %LINKARGS% /implib:dist\windows\kd12.lib /out:dist\windows\kd12.node "%HEADERS%\x64\node.lib" d3d12.lib dxgi.lib d3dcompiler.lib || exit /b 1
if /i "%~1"=="dx12" exit /b 0
:vulkan
if not exist vulkan\build mkdir vulkan\build
for %%s in (vert frag) do (
 "%GLSLANG%" -V --target-env vulkan1.1 --vn %%s -o vulkan\build\%%s.inc vulkan\quad.%%s || exit /b 1
)
cl %CXX% /I"%HEADERS%\include\node" /I"%VULKAN_SDK%\Include" /Ivulkan\build /Fo"dist\windows\renderer.obj" vulkan\renderer.cpp /link %LINKARGS% /implib:dist\windows\kdvk.lib /out:dist\windows\kdvk.node "%HEADERS%\x64\node.lib" "%VULKAN_SDK%\Lib\vulkan-1.lib"
exit /b %errorlevel%
