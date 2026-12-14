# rusted kinks

performance patch for kinky dungeon 5.5.14 on windows x64 and linux x64 (experimental).

if you remember kd hybrid, same project. i renamed it to rusted kinks and phased out the old setup.

[windows 0.1.7.3](https://github.com/Whyaremax/rusted-kinks/releases/download/v0.1.7.3/Rusted-Kinks-v0.1.7.3-KD-5.5.14-Windows-x64.zip) | [linux 0.1.7.3](https://github.com/Whyaremax/rusted-kinks/releases/download/v0.1.7.3/Rusted-Kinks-v0.1.7.3-KD-5.5.14-Linux-x64.zip) | [release notes](https://github.com/Whyaremax/rusted-kinks/releases/tag/v0.1.7.3)

## how to install

close kd. open the zip and drag the `resources` folder into the folder where `KinkyDungeon.exe` is. windows will replace the files and start kd like usual. just click on override if it ask you duplicate file (should be expected)

on linux drag the `resources` folder into the folder where `kinkydungeon` is and merge it.

updating from 0.1.7, 0.1.7.1 or 0.1.7.2? same thing. you should be able safely override them

## in 0.1.7.3

added vulkan for linux. also did some more work on loading, saving, wardrobe and memory usage when idle.

## in 0.1.7.2

bundling back wasm stuff, rewrote part of the pathfinding that picks which tile to check next. on bigger searches it keeps the tiles in a queue in rust / wasm instead of going through the whole list every time. so less cpu overhead
this is part of **Turn optimizations**.

## where are the settings?

**Mod Configuration > Rusted Kinks**

- **Graphics** lets you switch renderers and change anti-aliasing.
- **Performance** lets you pick a profile and toggle turn optimizations.

if you still see **KD Hybrid** here, those are settings left over from the older version. you don't need to install anything else.

restart kd after changing graphics or performance settings. the `Running` line shows what you're using right now.

since v0.1.7 mod will use folder ish look to seperate out the configs.

## so which renderer do i use?

**PixiJS** on by default since some mods rely on pixi, and dont know if it work on your device. if a mod looks weird or parts of the ui disappear on native, try disabling it.

**Native Vulkan** is experimental on linux. you need x11 or xwayland. no msaa yet.

**Native DX11** replaces pixi. it loads mod images as it needs them to save memory. there's no extra setting for that. you also get MSAA and an option to smooth out the character layers. its like all rounded unless another mod uses pixi

the 16x option tries 16x MSAA first. if your gpu doesn't support it, it tries 4x MSAA with a 2x2 grid.

### if you can't get back into settings because game crashing, press **F8**, pick **Reset graphics** and restart kd. that should fix by using pixi again.

## playing on a laptop?

use **Laptop**. it caps the game at 60 fps and drops to 30 when idle so your lap does not get fried. **Battery** caps it at 30 fps and drops to 15 when idle hoping for more battery efficiency. both use a 2000 x 1000 canvas.

## building it yourself

[linux build instructions](native/kd5514/vulkan/README.md)

the windows patch is in [native/kd5514](native/kd5514). run `Build.cmd` there, then `py package.py` to make the zip in `dist`. for the wasm part you also need rust 1.88 with the wasm32-unknown-unknown target. the build script expects visual studio 2022 community with the c++ tools and node 22.2.0 headers in the node-gyp cache.

the [old manager](native/manager/README.md) and [5.5.6 test results](docs/KD_5_5_6_RELEASE.md) are for earlier builds.

## license

most code are `MIT`. the native module and modified kd code are MPL-2.0, the zip includes the notices and matching native source under `resources/app/rusted-kinks/legal`.

Kinky Dungeon belongs to Strait Laced Games LLC. project not affiliated, support, endorsed, didn't gain a cookie from Strait Laced Games.
