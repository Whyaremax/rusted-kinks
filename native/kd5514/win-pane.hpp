// SPDX-License-Identifier: MPL-2.0
#pragma once
#define NOMINMAX
#include <windows.h>
#include <delayimp.h>
#include <cstdint>
#include <stdexcept>

static FARPROC WINAPI electronHost(unsigned type, PDelayLoadInfo info) {
  if (type == dliNotePreLoadLibrary && !_stricmp(info->szDll, "node.exe"))
    return reinterpret_cast<FARPROC>(GetModuleHandleW(nullptr));
  return nullptr;
}
extern "C" const PfnDliHook __pfnDliNotifyHook2 = electronHost;

namespace rk {
class Pane {
  static LRESULT CALLBACK proc(HWND h, UINT msg, WPARAM w, LPARAM l) {
    if (msg == WM_NCHITTEST) return HTTRANSPARENT;
    if (msg == WM_ERASEBKGND) return 1;
    return DefWindowProcW(h,msg,w,l);
  }
  HINSTANCE module{};
  const wchar_t *name{};
public:
  HWND child{};
  Pane() = default;
  Pane(const Pane&) = delete;
  Pane& operator=(const Pane&) = delete;
  void open(uintptr_t id, const wchar_t *cls) {
    HWND parent = reinterpret_cast<HWND>(id);
    DWORD pid = 0;
    if (!GetWindowThreadProcessId(parent,&pid) || pid != GetCurrentProcessId())
      throw std::runtime_error("Invalid Electron parent window");
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                            reinterpret_cast<LPCWSTR>(&proc), &module))
      throw std::runtime_error("Cannot locate graphics module");
    WNDCLASSW wc{};
    wc.lpfnWndProc = proc;
    wc.hInstance = module;
    wc.lpszClassName = name = cls;
    if (!RegisterClassW(&wc) && GetLastError()!=ERROR_CLASS_ALREADY_EXISTS)
      throw std::runtime_error("Cannot register graphics window");
    child = CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TRANSPARENT,name,L"",WS_CHILD,
                            0,0,1,1,parent,nullptr,module,nullptr);
    if (!child) throw std::runtime_error("Cannot create graphics window");
  }
  bool alive() const {return child && IsWindow(child);}
  void bounds(const int32_t *p, size_t count) {
    if (!alive()) return;
    if (p[2]<=0 || p[3]<=0) {ShowWindow(child,SW_HIDE);return;}
    if (p[2]>32768 || p[3]>32768) throw std::runtime_error("Invalid graphics window dimensions");
    SetWindowPos(child,HWND_TOP,p[0],p[1],p[2],p[3],SWP_NOACTIVATE|SWP_SHOWWINDOW);
    auto region = CreateRectRgn(0,0,p[2],p[3]);
    if (!region) return;
    for (size_t i=4;i<count;i+=4) {
      auto hole=CreateRectRgn(p[i],p[i+1],p[i+2],p[i+3]);
      if (hole) {CombineRgn(region,region,hole,RGN_DIFF);DeleteObject(hole);}
    }
    if (!SetWindowRgn(child,region,TRUE)) DeleteObject(region);
  }
  void close() noexcept {
    if (alive()) DestroyWindow(child);
    child=nullptr;
    if (name) UnregisterClassW(name,module);
    name=nullptr;
  }
  ~Pane(){close();}
};
}
