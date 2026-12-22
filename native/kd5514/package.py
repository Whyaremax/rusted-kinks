# SPDX-License-Identifier: MIT
"""Package the Windows or Linux overlay, or the browser mod and launcher."""
import argparse, hashlib, base64, json, subprocess
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--browser', action='store_true', help='build the browser Mods ZIP and localhost launcher')
parser.add_argument('--edge', action='store_true', help='write the rolling experimental build under edge/')
parser.add_argument('--linux', action='store_true',
                    help='package vulkan/build/kdvk.node instead of the Windows DX11 build')
parser.add_argument('--compact', action='store_true',
                    help='compact overlay scripts with esbuild and include readable source')
args = parser.parse_args()
linux = args.linux
base = Path(__file__).resolve().parent
root = base.parents[1]
source = base / 'overlay' / 'app'
def path_wasm():
    wasm = base / 'dist' / 'path.wasm'
    wasm.parent.mkdir(exist_ok=True)
    subprocess.run(['rustc', '--target', 'wasm32-unknown-unknown', '--crate-type', 'cdylib',
                    '-C', 'opt-level=3', '-C', 'strip=symbols', '-C', 'link-arg=-zstack-size=65536',
                    str(base / 'path.rs'), '-o', str(wasm)], check=True)
    return base64.b64encode(wasm.read_bytes())

if args.browser:
    if linux or args.compact:
        parser.error('--browser is a separate source distribution')
    from browser.pack import build
    build(base, root / 'edge' if args.edge else base / 'dist', path_wasm(), args.edge)
    raise SystemExit

files = {n: source / n for n in ('package.json', 'rk5514.html')}
for name in ('main.cjs', 'bridge.cjs', 'options.cjs', 'archives.cjs','archives.js','loader.cjs', 'page.js', 'settings.js', 'mod-compat.js',
             'game-source.cjs', 'frame-patches.cjs', 'save-queue.cjs', 'texture-pool.js', 'atlas-lifetime.js',
             'reports.js', 'scene.js', 'upload-worker.js', 'power.js', 'meter.js', 'models.js', 'KDPlay5514.js', 'KDRegions5514.js', 'kd5514-turns.js', 'turn-view.js',
             'path-light.js', 'shadows.js'):
    key = 'rusted-kinks/' + name
    files[key] = source / key
native = 'rusted-kinks/' + ('kdvk.node' if linux else 'kd11-aa.node')
files[native] = base / ('vulkan/build/kdvk.node' if linux else 'kd11.node')
files['rusted-kinks/legal/LICENSE'] = root / 'LICENSE'
files['rusted-kinks/legal/MPL-2.0.txt'] = root / 'LICENSES/MPL-2.0.txt'
files['rusted-kinks/legal/NOTICE.txt'] = base / 'NOTICE.txt'
# This build changes the native graphics protocol. Ship the matching source
# beside the existing notices and keep the original release archive intact.
sources = 'rusted-kinks/legal/source/'
for name in ('path.rs', 'bc7.h', 'texture-storage.h', 'texture-storage.test.cjs'):
    files[sources + name] = base / name
vk = base / 'vulkan'
files[sources + 'vulkan/Makefile'] = vk / 'Makefile'
for file in vk.iterdir():
    if file.is_file() and file.suffix in {'.hpp', '.cpp', '.vert', '.frag', '.cjs', '.py'}:
        files[sources + 'vulkan/' + file.name] = file
if not linux:
    for name in ('Build.cmd', 'render.cpp', 'portrait.inl', 'coverage.h', 'Test-TextureStorage.ps1',
                 'dx12.cpp', 'sprite-shader.h', 'win-pane.hpp'):
        files[sources + name] = base / name
    for name in ('kd12.node', 'kdvk.node'):
        files['rusted-kinks/' + name] = base / 'dist' / 'windows' / name
platform = 'Linux' if linux else 'Windows'
out = base / 'dist' / f'Rusted-Kinks-v0.1.7.8-rc.3-KD-5.5.14-{platform}-x64.zip'
if args.edge:
    out = root / 'edge' / f'Rusted-Kinks-edge-KD-5.5.14-{platform}-x64.zip'
out.parent.mkdir(exist_ok=True)
payload = {'resources/app/' + name: file.read_bytes() for name, file in files.items()}
binary = payload['resources/app/' + native]
if args.edge:
    notice = 'resources/app/rusted-kinks/legal/NOTICE.txt'
    payload[notice] = b'Experimental edge build. Base version follows.\n' + payload[notice]
if linux:
    # ELF64, little-endian, ET_DYN, EM_X86_64.
    if len(binary) < 64 or binary[:7] != b'\x7fELF\x02\x01\x01' or binary[16:20] != b'\x03\x00\x3e\x00':
        raise ValueError('Expected a Linux x64 ELF shared object')
    notice = 'resources/app/rusted-kinks/legal/NOTICE.txt'
    text = payload[notice].decode('utf-8').replace('\r\n', '\n')
    windows = ('The matching source for kd11-aa.node and its build command are in the source\n'
               'directory beside this notice.\n'
               'Build.cmd produces kd11.node, which the packager names kd11-aa.node.')
    if text.count(windows) != 1:
        raise ValueError('Update the Linux build instructions for the current NOTICE.txt')
    payload[notice] = text.replace(windows, 'The matching source and Makefile for kdvk.node are in source/vulkan/ '
                                   'beside this notice.').encode('utf-8')
else:
    for name in ('kd11-aa.node', 'kd12.node', 'kdvk.node'):
        module = payload['resources/app/rusted-kinks/' + name]
        pe = int.from_bytes(module[60:64], 'little')
        if module[:2] != b'MZ' or module[pe:pe+6] != b'PE\x00\x00\x64\x86':
            raise ValueError('Expected a Windows x64 native module ' + name)
    payload['resources/app/rusted-kinks/legal/NOTICE.txt'] += (
        b'\nNative DX12 and Windows Vulkan are experimental. Their matching sources are in '
        b'source/dx12.cpp and source/vulkan/. Build.cmd builds all three renderers with '
        b'Visual Studio 2022, Node 22.2.0 headers and the Vulkan SDK.\n')
turns = 'resources/app/rusted-kinks/kd5514-turns.js'
assert payload[turns].count(b'__RK_PATH_WASM__') == 1
payload[turns] = payload[turns].replace(b'__RK_PATH_WASM__', path_wasm())
if args.compact:
    scripts = {name: data.decode('utf-8') for name, data in payload.items() if name.endswith('.js')}
    result = subprocess.run(['node', str(base / 'compact.cjs')], check=True, capture_output=True,
                            input=json.dumps(scripts).encode())
    compact = json.loads(result.stdout)
    if compact.keys() != scripts.keys():
        raise ValueError('Incomplete script output')
    for name, text in compact.items():
        payload['resources/app/' + sources + 'scripts/' + Path(name).name] = payload[name]
        payload[name] = text.encode('utf-8')
    print('Overlay JS bytes', sum(len(s.encode()) for s in scripts.values()), '->',
          sum(len(payload[k]) for k in scripts))
with ZipFile(out, 'w', compression=ZIP_DEFLATED, compresslevel=9) as archive:
    for name, data in sorted(payload.items()):
        archive.writestr(name, data)
with ZipFile(out) as archive:
    if archive.namelist() != sorted(payload) or any(archive.read(k) != v for k, v in payload.items()):
        raise ValueError('Archive verification failed')
print(out.name, len(payload), hashlib.sha256(out.read_bytes()).hexdigest())
