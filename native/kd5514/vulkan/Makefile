# SPDX-License-Identifier: MPL-2.0
# Build an x86-64 Node-API module without linking to a specific Electron ABI.
NODE_INCLUDE ?= /usr/include/node
GLSLANG ?= glslangValidator
CXXFLAGS ?= -O2 -g0
LDLIBS += -l:libvulkan.so.1 -lX11 -lXext
.PHONY: all test test-window
all: build/kdvk.node

build:
	mkdir -p $@

build/%.inc: quad.% | build
	$(GLSLANG) -V --target-env vulkan1.1 --vn $* -o $@ $<

build/kdvk.node: renderer.cpp packets.hpp window.hpp ../bc7.h ../texture-storage.h build/vert.inc build/frag.inc
	$(CXX) $(CPPFLAGS) $(CXXFLAGS) -Wall -Wextra -Wno-missing-field-initializers \
		-std=c++17 -fPIC -fvisibility=hidden -shared -DNAPI_VERSION=8 \
		-I$(NODE_INCLUDE) -Ibuild $< $(LDFLAGS) $(LDLIBS) -o $@

test: all
	node smoke.cjs build/kdvk.node
	node aa-smoke.cjs build/kdvk.node
	node stream-smoke.cjs build/kdvk.node
	node bc7-smoke.cjs build/kdvk.node
	RK_TEST_HWND=0 RK_TEXTURE_DLL=build/kdvk.node node --test ../texture-storage.test.cjs

test-window: all
	xvfb-run -a python3 window_test.py build/kdvk.node
