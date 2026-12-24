# rusted kinks

performance patch for kinky dungeon 5.5.14 on windows x64, linux x64 and web browsers. linux and browser support are experimental.

if you remember kd hybrid, same project. i renamed it to rusted kinks and phased out the old setup.

[windows 0.1.7.8](https://github.com/Whyaremax/rusted-kinks/releases/download/v0.1.7.8/Rusted-Kinks-v0.1.7.8-KD-5.5.14-Windows-x64.zip) | [linux 0.1.7.3](https://github.com/Whyaremax/rusted-kinks/releases/download/v0.1.7.3/Rusted-Kinks-v0.1.7.3-KD-5.5.14-Linux-x64.zip) | [release notes](https://github.com/Whyaremax/rusted-kinks/releases/tag/v0.1.7.8)

**[Download edge for Windows x64](https://github.com/Whyaremax/rusted-kinks/raw/refs/heads/edge/edge/Rusted-Kinks-edge-KD-5.5.14-Windows-x64.zip)** · The latest experimental build for KD 5.5.14. This link follows the latest push to `edge`.

**[Browser mod ZIP](https://github.com/Whyaremax/rusted-kinks/raw/refs/heads/edge/edge/Rusted-Kinks-edge-KD-5.5.14-Browser.zip)** · [Local browser launcher](https://github.com/Whyaremax/rusted-kinks/raw/refs/heads/edge/edge/Rusted-Kinks-edge-KD-5.5.14-Browser-Launcher.zip) · [Browser instructions](native/kd5514/browser/README.md)

## browser install

keep the browser mod zipped and load it from the game's Mods screen. enable Auto Load Mods before importing if you want it to stick after a reload. settings are under Mod Configuration → Rusted Kinks. the browser version uses pixi and webgl.

if you want to run your installed copy in a browser, use the local launcher instead. it uses separate browser saves.

## desktop install

close kd. open the zip and drag the `resources` folder into the folder where `KinkyDungeon.exe` is. windows will replace the files and start kd like usual. just click on override if it ask you duplicate file (should be expected)

on linux drag the `resources` folder into the folder where `kinkydungeon` is and merge it.

updating from an older 0.1.7 build? same thing.

## in 0.1.7.8

less pathfinding work during crowded turns and less redraw work when sprites move. shadows only update when the light, view or a relevant shadow caster changes.

to try native DX12 or Vulkan on windows, pick the renderer under Mod Configuration → Rusted Kinks and restart the game. both are experimental. DX11 still has portrait AA, and DX12 uses MSAA only.

Deep idle under Performance skips redraws of still inventory and pause screens.

wall torches now light the bricks next to them in both ray and path mode. the wall still blocks light behind it.

native dx11 automatically caches smaller versions of images like character layers when kd draws them at half size or less on both axes. pixel art using nearest filtering and masks keep their original resolution.

run `KDNative.mipStats()` in the game console to see uploads and cache hits. for a comparison, run `KDNative.mipmaps = false` and redraw the character. set it back to `true` or restart kd to turn it back on.

## in 0.1.7.7

fixed stale clothing layers and the black player placeholder during portrait updates. improved native support for mod textures, masks and animated meshes.

new option under performance called Aggresive turn optimization. pauses distant enemies and effects outside your view plus one tile on each side. party members still follow you. off by default because some mods need offscreen updates.

## in 0.1.7.6

fixed the maid gag hiding itself. the straps and hardware were covering the panel they needed to show up lol

## in 0.1.7.5

bundled kd legacy compat. keep your regular mod zips in Mods like usual. you don't need the separate legacy compat zip with this build.

fixed some mods trying to load their images before kd got to them. this includes rika's custom restraints, appendix and ring gags. also fixed some native pixi calls for loading images and sprite sheets. if you're making a mod you can keep using kd's normal mod api.

tested with 24 mods together on windows. some old items only have art for the old avatar system. i used similar kd models where i could, so some look different and a few still have no portrait layer. mods that need custom webgl shaders should stick to pixi.

## in 0.1.7.3

added vulkan for linux. also did some more work on loading, saving, wardrobe and memory usage when idle.

## in 0.1.7.2

bundling back wasm stuff, rewrote part of the pathfinding that picks which tile to check next. on bigger searches it keeps the tiles in a queue in rust / wasm instead of going through the whole list every time. so less cpu overhead
this is part of **Turn optimizations**.

## where are the settings?

**Mod Configuration > Rusted Kinks**

- **Graphics** lets you switch renderers, change anti-aliasing and turn on BC7 textures.
- **Performance** lets you pick a profile and toggle turn optimizations.

on native dx11, **Low memory UI** is on by default. kd still runs on the gpu. chromium uses the cpu to put its overlays together. if a mod's ui acts weird you can turn it off here and restart.

if you still see **KD Hybrid** here, those are settings left over from the older version. you don't need to install anything else.

restart kd after changing graphics or performance settings. the `Running` line shows what you're using right now.

### native dx11 in 0.1.7.4

press **F9** to see fps or click **Frame meter** under Performance. press it again to close it. this one works right away.

fps counts frames sent to the display. updates/s is how often kd runs. so if you're staring at your inventory and it says 0 fps while updates are still going, thats fine. the game is reusing the last frame.

**Frame limit** on Desktop defaults to 60. click through 90, 120 and 144 to get to **Display**, which follows your display refresh rate. higher limits also run kd and mods more often, so expect more power usage.

**Idle menus** is off by default. turn it on to check inventory and pause less often once the picture stops changing. input wakes it up. a mod that changes something on its own might take about a tenth of a second to show up. if you're writing one, `window.KDNative?.wake?.()` asks for a check on the next frame.

**Experimental native lighting uploads** are off by default. with Native and 2D lighting on, run `KDNative.directLighting = true` in the game console to send shadow pixels straight to the native upload queue. set it to `false` to switch back. it resets when you restart.

for mods generating their own pixels, check for `window.KDNative?.createRGBA` first and keep your usual canvas path for PixiJS. `const layer = KDNative.createRGBA(width, height)` gives you a `layer.texture` for your sprite. write straight RGBA bytes into `layer.image.data` and call `layer.commit()` after each change. reading `layer.texture.baseTexture.resource.source` switches that texture to canvas so edits from other mods still show up.

since v0.1.7 mod will use folder ish look to seperate out the configs.

## so which renderer do i use?

**PixiJS** on by default since some mods rely on pixi, and dont know if it work on your device. if a mod looks weird or parts of the ui disappear on native, try disabling it.

**Native Vulkan** is experimental on linux. you need x11 or xwayland.

**Native DX11** replaces pixi. it loads mod images as it needs them to save memory. there's no extra setting for that. you also get MSAA and an option to smooth out the character layers. its like all rounded unless another mod uses pixi

restart with native on and click **Anti-aliasing**. once you go past the highest MSAA your gpu supports it switches to SSAA. 4x is a 2x2 grid, 9x is 3x3 and so on. click past the last one to turn it off. the limit depends on your profile and available gpu memory. probably dont max it out on battery.

**BC7 textures** is off by default. on native dx11 or vulkan it can save some vram, but the image can get noisy and the first load can take longer. depends on what textures you have. the lossless stuff is already on either way.

### if you can't get back into settings because game crashing, press **F8**, pick **Reset graphics** and restart kd. that should fix by using pixi again.

## playing on a laptop?

**Laptop** caps the game at 60 fps and drops to 30 when idle. both laptop profiles use a 2000 x 1000 canvas.

on windows 0.1.7.5 go to **Mod Configuration > Rusted Kinks > Performance > Profile**, click through to **Battery saver** and restart kd. it aims for 30 fps in game and 10 when idle or tabbed out. moving the mouse or pressing a key wakes it back up. loading still runs at full update speed.

this turns off native aa and pixi canvas aa while on battery saver. pixi also asks for the low power gpu. your driver decides which gpu it actually uses. switch profiles and restart to get your aa settings back.

## building it yourself

[linux build instructions](native/kd5514/vulkan/README.md)

for the two browser zips, run `python native/kd5514/package.py --browser --edge` from the repository root with node 24 and rust 1.88 (`wasm32-unknown-unknown` target) on your path. both files go in `edge/`. the build doesn't need a game install.

to run the browser tests, extract the launcher and set `RK_WEB_KIT` to its directory and `KD_GAME_JS` to your 5.5.14 `resources/app/out/main.js`. run `node --test native/kd5514/browser.test.cjs`. for the chrome smoke test, install playwright, set `RK_BROWSER_GAME` to the game folder and run `node native/kd5514/browser/smoke.cjs zip`. use `manual` for default game settings or `launcher` for the local server.

the windows patch is in [native/kd5514](native/kd5514). run `Build.cmd` there, then `py package.py` to make the zip in `dist`. for the wasm part you also need rust 1.88 with the wasm32-unknown-unknown target. the build script expects visual studio 2022 community with the c++ tools and node 22.2.0 headers in the node-gyp cache.

add `--compact` if you want smaller scripts. you'll need node and esbuild for that. the readable copies are in `legal/source/scripts` so the zip itself gets a bit bigger.

the [old manager](native/manager/README.md) and [5.5.6 test results](docs/KD_5_5_6_RELEASE.md) are for earlier builds.

## license

most code are `MIT`. the native module and modified kd code are MPL-2.0, the zip includes the notices and matching native source under `resources/app/rusted-kinks/legal`.

Kinky Dungeon belongs to Strait Laced Games LLC. project not affiliated, support, endorsed, didn't gain a cookie from Strait Laced Games.
