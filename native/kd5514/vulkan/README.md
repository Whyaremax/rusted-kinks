# Rusted Kinks for Linux x86-64

This build targets the supported Kinky Dungeon 5.5.14 Electron bundle. Merge the ZIP's `resources` folder into a copy of the Linux game and restart. Open **Mod Configuration → Rusted Kinks → Graphics**, select **Native Vulkan**, and restart again. Use **Performance → Laptop** for a 2000 × 1000 canvas. Desktop uses 4000 × 2000.

PixiJS remains the default. F8 offers a reset for the next launch. The patch checks the game bundle before installing the renderer. A different version can leave the stock game running without the Rusted Kinks menu.

## Requirements

The Node-API module `kdvk.node` uses Vulkan 1.1, X11 with the SHAPE extension, and the Vulkan swapchain extension. XWayland requires a working X11 display. Without one the game falls back to PixiJS.

After restarting with Native Vulkan, click **Anti-aliasing** to cycle through the supported MSAA levels, then square SSAA grids, then Off. A 3×3 grid is 9× SSAA. The upper limit depends on the canvas size, GPU image limits and available memory at startup. Large grids can substantially increase GPU time and power consumption. If allocation fails the game can lower AA or disable it. Check the Running line after restarting. Native Wayland, the separate Portrait AA control and DLSS are unavailable on this backend.

Vulkan packs uniform, grayscale, and black alpha textures losslessly when possible. Optional BC7 compresses eligible color textures to one byte per texel. It can change fine details and adds CPU work during upload. Mutable canvas uploads and atlas updates skip BC7. If a packed image later becomes a render target, Vulkan expands it on the GPU before drawing.

## Build and test

From `native/kd5514/vulkan`, run `make` with a C++17 compiler, Node development headers, the Vulkan loader and headers, X11 and Xext development libraries, and glslangValidator. Use `NODE_INCLUDE` to override `/usr/include/node`. The output is `build/kdvk.node`. Node-API version 8 allows the module to load in compatible Node and Electron versions.

- `make test` renders offscreen and checks readback, dirty rectangles, idle reuse, atlas coordinates, masks, portrait cropping, mirroring, batching, upload ordering, texture packing and release.
- `RK_AA_MAX=1 node aa-smoke.cjs build/kdvk.node` also allocates and verifies the largest supported grids on both full-size canvases.
- `make test-window` uses Python 3, Xvfb, and xauth to verify presented pixels, resizing, input transparency, and HTML cutouts.
- In the parent directory run `python3 package.py --linux` with the Rust target `wasm32-unknown-unknown`. The result in `dist/` includes the graphics module, scripts, embedded pathfinding WASM, sources and licenses.
- In the same parent directory run `node --test ./*.test.cjs`. Set both `KD_GAME_JS` and `RK_ATLAS_BUNDLE` to the absolute path of the stock 5.5.14 `resources/app/out/main.js` to include the game-specific checks.

## Counters

`textureBytes` counts live texture payloads after packing. `storageSaved` and `bc7BytesSaved` measure the logical savings from lossless packing and BC7 respectively. `imageMemory` counts live image allocations including block padding and images awaiting release. `stagingMemory` counts retained mapped buffers. `compactBytes` measures unused portrait areas omitted by the renderer. These counters exclude the swapchain, Chromium, driver overhead and other processes.

The GPU can process uploads and draws while the CPU prepares the next packet. `pending` counts submissions in flight (up to two). `fenceWaits` counts blocking waits for slot reuse or readback. `descriptorHits` counts reused texture bindings within one submission. `spriteDraws` counts draws using the simpler sprite shader.

`unchanged` counts retained frames. `submissions` counts renderer command buffers, including uploads and readbacks. A dirty rectangle limits drawing on the retained image. A changed frame still blits the complete image to the window. Desktop and laptop results depend on the scene, hardware and presentation environment.
