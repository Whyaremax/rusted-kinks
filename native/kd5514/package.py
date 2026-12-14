# SPDX-License-Identifier: MIT
"""Build the manual Windows overlay after Build.cmd. No game installation is read."""
import hashlib, base64, subprocess
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

base = Path(__file__).resolve().parent
root = base.parents[1]
source = base / 'overlay' / 'app'
files = {n: source / n for n in ('package.json', 'rk5514.html')}
for name in ('main.cjs', 'bridge.cjs', 'options.cjs', 'archives.cjs','archives.js','loader.cjs', 'page.js', 'settings.js',
             'game-source.cjs', 'frame-patches.cjs', 'save-queue.cjs', 'texture-pool.js', 'atlas-lifetime.js',
             'reports.js', 'scene.js', 'power.js', 'models.js', 'KDPlay5514.js', 'KDRegions5514.js', 'kd5514-turns.js'):
    key = 'rusted-kinks/' + name
    files[key] = source / key
files['rusted-kinks/kd11-aa.node'] = base / 'kd11.node'
files['rusted-kinks/legal/LICENSE'] = root / 'LICENSE'
files['rusted-kinks/legal/MPL-2.0.txt'] = root / 'LICENSES/MPL-2.0.txt'
files['rusted-kinks/legal/NOTICE.txt'] = base / 'NOTICE.txt'
# This build changes the native graphics protocol. Ship the matching source
# beside the existing notices and keep the original release archive intact.
for name in ('path.rs', 'Build.cmd', 'render.cpp', 'portrait.inl', 'coverage.h'):
    files['rusted-kinks/legal/source/' + name] = base / name
out = base / 'dist' / 'Rusted-Kinks-v0.1.7.3-KD-5.5.14-Windows-x64.zip'
out.parent.mkdir(exist_ok=True)
payload = {'resources/app/' + name: file.read_bytes() for name, file in files.items()}
wasm = out.parent / 'path.wasm'
subprocess.run(['rustc', '--target', 'wasm32-unknown-unknown', '--crate-type', 'cdylib',
                '-C', 'opt-level=3', '-C', 'strip=symbols', '-C', 'link-arg=-zstack-size=65536',
                str(base / 'path.rs'), '-o', str(wasm)], check=True)
turns = 'resources/app/rusted-kinks/kd5514-turns.js'
assert payload[turns].count(b'__RK_PATH_WASM__') == 1
payload[turns] = payload[turns].replace(b'__RK_PATH_WASM__', base64.b64encode(wasm.read_bytes()))
binary = payload['resources/app/rusted-kinks/kd11-aa.node']
pe = int.from_bytes(binary[60:64], 'little')
if binary[:2] != b'MZ' or binary[pe:pe+6] != b'PE\x00\x00\x64\x86':
    raise ValueError('Expected a Windows x64 native module')
with ZipFile(out, 'w', compression=ZIP_DEFLATED) as archive:
    for name, data in sorted(payload.items()):
        archive.writestr(name, data)
with ZipFile(out) as archive:
    if archive.namelist() != sorted(payload) or any(archive.read(k) != v for k, v in payload.items()):
        raise ValueError('Archive verification failed')
print(out.name, len(payload), hashlib.sha256(out.read_bytes()).hexdigest())
