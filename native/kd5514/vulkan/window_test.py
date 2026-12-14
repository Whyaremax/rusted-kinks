# SPDX-License-Identifier: MPL-2.0
"""Run with xvfb-run -a python3 window_test.py build/kdvk.node."""

import ctypes as c
import os
from pathlib import Path
import select
import subprocess
import sys
import time


def bind(lib, name, result, *args):
    function = getattr(lib, name)
    function.restype = result
    function.argtypes = args
    return function


x = c.CDLL("libX11.so.6")
ext = c.CDLL("libXext.so.6")
ptr, xid, i, u = c.c_void_p, c.c_ulong, c.c_int, c.c_uint
open_display = bind(x, "XOpenDisplay", ptr, c.c_char_p)
root_window = bind(x, "XDefaultRootWindow", xid, ptr)
create = bind(x, "XCreateSimpleWindow", xid, ptr, xid, i, i, u, u, u, xid, xid)
show = bind(x, "XMapRaised", i, ptr, xid)
sync = bind(x, "XSync", i, ptr, i)
get_image = bind(x, "XGetImage", ptr, ptr, xid, i, i, u, u, xid, i)
pixel = bind(x, "XGetPixel", xid, ptr, i, i)
destroy_image = bind(x, "XDestroyImage", i, ptr)
tree = bind(x, "XQueryTree", i, ptr, xid, c.POINTER(xid), c.POINTER(xid),
            c.POINTER(c.POINTER(xid)), c.POINTER(u))
shape = bind(ext, "XShapeGetRectangles", ptr, ptr, xid, i, c.POINTER(i), c.POINTER(i))
free = bind(x, "XFree", i, ptr)
close = bind(x, "XCloseDisplay", i, ptr)

BG, RED, GREEN, BLUE = 0xFF00FF, 0xFF0000, 0x00FF00, 0x0000FF
W, H = 160, 128
# Coordinates are relative to the test parent at (0, 0) on a clean Xvfb screen.
checks = {
    "first": {(11, 16): BG, (12, 16): RED, (75, 79): RED, (76, 80): BG,
              (35, 40): RED, (36, 40): BG, (51, 55): BG, (52, 55): RED},
    "partial": {(20, 20): GREEN, (31, 31): GREEN, (32, 31): RED,
                (20, 32): RED, (20, 75): RED, (44, 48): BG},
    "masked": {(20, 24): RED, (60, 24): BLUE, (60, 64): RED, (44, 48): BG},
    "resized": {(12, 16): BG, (24, 20): GREEN, (44, 48): GREEN,
                (95, 60): GREEN, (96, 60): BG, (119, 75): BG, (120, 75): GREEN,
                (135, 107): GREEN, (136, 108): BG},
    "hidden": {(24, 20): BG, (44, 48): BG, (135, 107): BG},
}


def check_pixels(display, root, stage, expected):
    # FIFO presentation can become visible after vkQueueWaitIdle returns.
    deadline = time.monotonic() + 3
    while True:
        image = get_image(display, root, 0, 0, W, H, -1, 2)  # AllPlanes, ZPixmap
        if not image:
            raise RuntimeError("XGetImage failed")
        try:
            actual = {p: pixel(image, *p) & 0xFFFFFF for p in expected}
        finally:
            destroy_image(image)
        if actual == expected:
            return
        if time.monotonic() >= deadline:
            errors = [f"{p} got {actual[p]:06x}, expected {color:06x}"
                      for p, color in expected.items() if actual[p] != color]
            raise AssertionError(f"{stage}: " + ", ".join(errors))
        time.sleep(0.01)


def check_input(display, parent):
    children, count = c.POINTER(xid)(), u()
    if not tree(display, parent, c.byref(xid()), c.byref(xid()),
                c.byref(children), c.byref(count)):
        raise RuntimeError("XQueryTree failed")
    try:
        if count.value != 1:
            raise AssertionError(f"expected one Vulkan child, got {count.value}")
        n = i(-1)
        rects = shape(display, children[0], 2, c.byref(n), c.byref(i()))  # ShapeInput
        if rects:
            free(rects)
        if n.value != 0:
            raise AssertionError("Vulkan child would intercept clicks")
    finally:
        if children:
            free(children)


def run(display, module):
    root = root_window(display)
    parent = create(display, root, 0, 0, W, H, 0, 0, BG)
    show(display, parent)
    sync(display, 0)
    check_pixels(display, root, "parent", {(0, 0): BG, (W - 1, H - 1): BG})
    command = ["node", str(Path(__file__).with_name("smoke.cjs")), str(module)]
    child = subprocess.Popen(command, env=dict(os.environ, RK_TEST_XID=str(parent)),
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0)
    try:
        for stage, expected in checks.items():
            if not select.select([child.stdout], [], [], 30)[0]:
                raise TimeoutError(f"No frame for {stage}")
            line = child.stdout.readline().decode().strip()
            if line != "RK_READY " + stage:
                raise RuntimeError(f"Expected {stage}, got {line!r}")
            check_pixels(display, root, stage, expected)
            if stage in ("first", "resized"):
                check_input(display, parent)
            print(f"X11 {stage} passed", flush=True)
            child.stdin.write(b"1")
        output, _ = child.communicate(timeout=30)
        print(output.decode(), end="")
        if child.returncode:
            raise subprocess.CalledProcessError(child.returncode, command)
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()


if __name__ == "__main__":
    display = open_display(None)
    if not display:
        raise SystemExit("No X display. Run under xvfb-run -a.")
    try:
        run(display, Path(sys.argv[1]).resolve())
    finally:
        close(display)
