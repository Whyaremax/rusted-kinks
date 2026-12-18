# Rusted Kinks for browsers

For Kinky Dungeon 5.5.14 with Pixi 7.2.1. Choose one install method.

### Already playing KD in your browser?

Keep the Browser ZIP zipped. Import it in KD's Mods screen, load the mods and open Mod Configuration > Rusted Kinks. Enable Auto Load Mods **before** import if you want KD to remember the ZIP. Remove the previous browser ZIP before updating. Reload the tab after removing a mod.

Use a site that allows KD mods and browser storage. HTTPS or localhost is needed for the checked frame, lighting and turn-area patches. The site controls which scripts and WebAssembly features can run.

### Play your installed copy in a browser

Extract the Browser-Launcher ZIP to its own folder. Install Node.js 24. From that folder run

```sh
node web.cjs "D:\Games\Kinky Dungeon"
```

Use the folder containing `resources/app`. Open http://127.0.0.1:7791/ and keep the terminal open while playing. Press Ctrl+C to stop. Rusted Kinks loads automatically. You can add other ZIP mods in KD as usual.

The launcher serves your copy to this computer only. It leaves installed files alone. Browser saves, mods, costumes and settings stay separate from desktop KD and from other websites. Use the same browser profile, hostname and port each time. Export saves before clearing site data or switching origins.

### Settings

Open Mod Configuration > Rusted Kinks. Click Return to save. Reload after changing the performance profile or Turn optimizations. Laptop and Battery lower resolution and limit frame rates. 2D lighting and Aggresive turn optimization change live. The latter is off by default because pausing distant actors can interfere with other mods.

The browser uses Pixi and WebGL. Native DX11, Vulkan, BC7, native mip uploads and the desktop file loader are unavailable. The local launcher can enable partial screen redraws before Pixi starts. A ZIP imported after startup cannot change the WebGL context. The WebAssembly path queue falls back to JavaScript if unavailable.

For diagnostics inspect `RKBrowser` and `globalThis.KD5514Turns` in the game frame's developer console. Edited or incompatible functions are skipped.
