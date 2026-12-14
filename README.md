# rusted kinks

performance patch for kinky dungeon 5.5.14 on windows x64.

if you remember kd hybrid, same project. i renamed it to rusted kinks and phased out the old setup.

[download 0.1.7.2](https://github.com/Whyaremax/rusted-kinks/releases/download/v0.1.7.2/Rusted-Kinks-v0.1.7.2-KD-5.5.14-Windows-x64.zip) · [release notes](https://github.com/Whyaremax/rusted-kinks/releases/tag/v0.1.7.2)

## how to install

close kd. open the zip and drag the `resources` folder into the folder where `KinkyDungeon.exe` is. let windows replace the files and start kd like usual.

updating from 0.1.7 or 0.1.7.1? same thing.

## what's back in 0.1.7.2?

bundling back wasm stuff. i rewrote the part of pathfinding that picks which tile to check next. on bigger searches it keeps the tiles in a queue in rust / wasm instead of going through the whole list every time.

kd still handles movement rules, fog and doors. small searches stay in javascript. this is part of **Turn optimizations** so there's nothing extra to install.

## where are the settings?

**Mod Configuration > Rusted Kinks**

- **Graphics** lets you switch renderers and change anti-aliasing.
- **Performance** lets you pick a profile and toggle turn optimizations.

if you still see **KD Hybrid** here, those are settings left over from the older version. you don't need to install anything else.

restart kd after changing graphics or performance settings. the `Running` line shows what you're using right now.

## so which renderer do i use?

i left **PixiJS / DX11** on by default since some mods rely on pixi. if a mod looks weird or parts of the ui disappear on native, try pixi first.

**Native DX11** replaces pixi. it loads mod images as it needs them to save memory. there's no extra setting for that. you also get MSAA and an option to smooth out the character layers.

the 16x option tries 16x MSAA first. if your gpu doesn't support it, it tries 4x MSAA with a 2x2 grid.

if you can't get back into settings, press **F8**, pick **Reset graphics** and restart kd. that puts you back on PixiJS and Desktop.

## playing on a laptop?

try **Laptop** first. it caps the game at 60 fps and drops to 30 when idle. **Battery** caps it at 30 fps and drops to 15 when idle. both use a 2000 x 1000 canvas.

## building it yourself

the windows patch is in [native/kd5514](native/kd5514). run `Build.cmd` there, then `py package.py` to make the zip in `dist`. for the wasm part you also need rust 1.88 with the wasm32-unknown-unknown target. the build script expects visual studio 2022 community with the c++ tools and node 22.2.0 headers in the node-gyp cache.

the [old manager](native/manager/README.md) and [5.5.6 test results](docs/KD_5_5_6_RELEASE.md) are for earlier builds.

## license

original rusted kinks code is MIT unless marked otherwise. the native module and modified kd code are MPL-2.0. the zip includes the notices and matching native source under `resources/app/rusted-kinks/legal`.

Kinky Dungeon belongs to Strait Laced Games LLC.
