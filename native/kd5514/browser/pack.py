# SPDX-License-Identifier: MIT
"""Create a self-contained KD mod and a loopback kit without any game files."""
import hashlib
import io
import json
import subprocess
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

here = Path(__file__).resolve().parent


def read(file):
    return file.read_text(encoding='utf-8')


def replace(text, key, value):
    if text.count(key) != 1:
        raise ValueError('Browser source marker changed: ' + key)
    return text.replace(key, value)


def section(text, start, end):
    if text.count(start) != 1 or text.count(end) != 1:
        raise ValueError('Browser source boundaries changed: ' + start)
    return text.split(start)[1].split(end)[0]


def bundle(src, wasm):
    # Carry the desktop transforms (not the game functions) into the browser.
    # Extract only pure JS, leaving the Node byte-buffer planner on the host.
    turns = read(src / 'turn-view.js')
    rules = section(turns, "if(typeof window==='undefined'&&typeof module!=='undefined'&&module.exports){",
                    '  return;\n }\n\n if(globalThis.RKTurnView)return;')
    rules = replace(rules, 'module.exports={changes:', 'return {changes:')
    frames = section(read(src / 'frame-patches.cjs'), "const {createHash}=require('node:crypto');",
                     'function plan(source,nested=[]){')
    frames = replace(frames, "...require('./turn-view.js').changes,", '')
    client = replace(read(here / 'client.js'), '/* TURN RULES */', rules)
    client = replace(client, '/* FRAME RULES */', frames)
    client = replace(client, '/* TURN VIEW */', section(turns, '  return;\n }\n\n', '\n})();'))
    for name in ['KDPlay5514', 'power', 'models', 'texture-pool', 'atlas-lifetime',
                 'mod-compat', 'path-light', 'shadows', 'kd5514-turns']:
        script = read(src / (name + '.js'))
        if name == 'kd5514-turns':
            script = replace(script, '__RK_PATH_WASM__', wasm.decode('ascii'))
        if name == 'power':
            script = replace(script, 'globalThis.KDLabPower', 'profile')
        client = replace(client, '/* ' + name + ' */', script)
    subprocess.run(['node', '--check'], input=client.encode(), check=True)
    return client.encode()


def archive(entries):
    buf = io.BytesIO()
    with ZipFile(buf, 'w') as z:
        for name, data in sorted(entries.items()):
            z.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(buf) as z:
        if z.namelist() != sorted(entries) or any(z.read(k) != v for k, v in entries.items()):
            raise ValueError('Browser archive verification failed')
    return buf.getvalue()


def build(base, dest, wasm, edge):
    root = base.parents[1]
    src = base / 'overlay/app/rusted-kinks'
    tag = 'edge' if edge else 'dev'
    prefix = f'Rusted-Kinks-{tag}-KD-5.5.14-Browser'
    client = bundle(src, wasm)
    legal = {
        'LICENSE': (root / 'LICENSE').read_bytes(),
        'MPL-2.0.txt': (root / 'LICENSES/MPL-2.0.txt').read_bytes(),
        'path.rs': (base / 'path.rs').read_bytes(),
        'NOTICE.txt': read(here / 'NOTICE.txt').encode(),
    }
    manifest = dict(modname='Rusted Kinks Browser', author='Whyaremax', modbuild=tag,
                    moddesc='Pixi rendering, turn and pathfinding optimizations and optional 2D lighting.',
                    gamemajor=5, gameminor=5, gamepatch_min=14, gamepatch_max=14,
                    priority=10000, fileorder=['RustedKinks.ks'])
    # KD ignores dot-prefixed entries instead of registering them as art.
    mod = archive({'RustedKinks.ks': client, 'mod.json': (json.dumps(manifest, indent=2)+'\n').encode(),
                   **{'.legal/'+k: v for k, v in legal.items()}})
    kit = archive({'web.cjs': read(here / 'web.cjs').encode(),
                   'README.md': read(here / 'README.md').encode(),
                   'regions.js': read(src / 'KDRegions5514.js').encode(),
                   'browser.js': client, **legal})
    dest.mkdir(parents=True, exist_ok=True)
    for name, data in [(prefix+'.zip', mod), (prefix+'-Launcher.zip', kit)]:
        (dest / name).write_bytes(data)
        print(name, len(data), hashlib.sha256(data).hexdigest())
