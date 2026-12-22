// SPDX-License-Identifier: MPL-2.0
// Usage: node smoke.cjs ./kdvk.node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dx = require(path.resolve(process.argv[2] || './kdvk.node'));
const grid = Number(process.env.RK_TEST_GRID || 1);
const init = Buffer.alloc(32); // zero parent selects offscreen rendering
init.writeUInt32LE(Number(process.env.RK_TEST_MSAA || 1), 16);
init.writeUInt32LE(grid, 28);
const parent = Number(process.env.RK_TEST_XID || 0);
init.writeUInt32LE(parent, 0);
init.writeUInt32LE(64, 8);
init.writeUInt32LE(64, 12);

// window_test.py reads the X server's actual pixels before allowing the
// next frame. Keep the default offscreen smoke test independent of X11.
function presented(stage) {
    if (!parent) return;
    fs.writeSync(1, 'RK_READY ' + stage + '\n');
    assert.equal(fs.readSync(0, Buffer.alloc(1), 0, 1, null), 1, 'X11 test disconnected');
}
function bounds(...rects) {
    dx(2, Buffer.from(new Int32Array(rects).buffer));
}

const red = [255, 0, 0, 255], green = [0, 255, 0, 255], blue = [0, 0, 255, 255];
const whiteTint = [1, 1, 1, 1];
const screen = clear => [3, 0, 64, 64, 0, 0, clear];
const whole = id => [12, id, 8, 0, 0, 64, 64, ...whiteTint];
const words = values => Buffer.from(new Float32Array(values).buffer);
function send(...chunks) {
    // Pixel payloads must keep their exact bytes, including NaN bit patterns.
    dx(1, Buffer.concat(chunks.map(c => Buffer.isBuffer(c) ? c : words(c))));
}
function capture() {
    const image = dx(4);
    assert.ok(Buffer.isBuffer(image));
    assert.equal(image.length, 64 * 64 * 4);
    return image;
}
function check(image, x, y, expected, label) {
    const i = (y * 64 + x) * 4;
    assert.deepEqual([...image.subarray(i, i + 4)], expected, label);
}

dx(0, init);
try {
    if (parent) bounds(12, 16, 64, 64, 24, 24, 40, 40);
    send([1, 1, 1, 1], Buffer.from(red), [1, 2, 1, 1], Buffer.from(green),
         [1, 3, 1, 1], Buffer.from(blue), screen(1), whole(1), [6]);
    const first = capture();
    check(first, 32, 32, red, 'full frame RGBA');
    check(first, 0, 0, red, 'top left');
    check(first, 63, 63, red, 'bottom right');
    presented('first');

    // The source quad covers the whole frame. Only the dirty area may change.
    send(screen(2), [8, 4, 20, 16], whole(2), [6]);
    const partial = capture();
    check(partial, 8, 4, green, 'inclusive dirty origin');
    check(partial, 19, 15, green, 'last dirty pixel');
    check(partial, 20, 15, red, 'exclusive right edge');
    check(partial, 8, 16, red, 'exclusive bottom edge');
    check(partial, 8, 59, red, 'positive viewport orientation');
    const before = dx(5);
    send(screen(0), [6]);
    const idle = dx(5);
    assert.equal(idle.unchanged, before.unchanged + 1);
    assert.equal(idle.draws, before.draws);
    assert.equal(idle.submissions, before.submissions);
    assert.ok(capture().equals(partial), 'idle retains all screen pixels');
    presented('partial');

    // Convert original sheet texel (0,0) to packed page texel (2,3).
    const offset = 4 + (2048 + 2) + (2048 + 3) * 4096;
    send([10, 4, 2, 3, 1, 1], Buffer.from(blue), screen(1),
         [11, 4, 8, 0, 0, 64, 64, 0, 0, 1 / 2048, 1 / 2048, offset, ...whiteTint, 6]);
    check(capture(), 30, 28, blue, 'packed atlas UV');

    // Green has full alpha and zero red, suppressing blue within the mask.
    // The full record clips the blue layer vertically to the top half.
    send(screen(1), whole(1),
         [7, 2, 1 / 64, 0, 0, 1, 0, 1 / 64, 0, 0, 0, 0, 0.5, 1, 0, 0, 0, 0],
         [4, 3, 0, 0, 0, 0, 0, 0, 64, 0, 0, 64, 64, 64,
          0, 0, 1, 1, ...whiteTint, 0, 0, 64, 32, 1, 0, 1, 0, 0, 1, 1, 1, 6]);
    const masked = capture();
    check(masked, 8, 8, red, 'mask suppresses foreground');
    check(masked, 48, 8, blue, 'outside mask');
    check(masked, 48, 48, red, 'clip suppresses foreground');
    presented('masked');

    // The crop occupies x=[16,32) in a 64px virtual portrait. When
    // mirrored it must occupy [32,48), with the old background intact.
    const plane = (l, r) => [4, 5, 0, 0, 0, 0, l, 0, r, 0, l, 64, r, 64,
        0, 0, 1, 1, ...whiteTint, 0, 0, 64, 64, 0, 0, 1, -1, 0, 1, 1, 1];
    const beforeLayer = dx(5);
    send([8, 5, 64, 64, 64, 64, 1, 16, 16, 16, 32], whole(2), [9],
         screen(1), whole(1), plane(0, 64), [6]);
    const normal = capture();
    check(normal, 16, 16, green, 'cropped portrait origin');
    check(normal, 32, 30, red, 'cropped portrait right edge');
    assert.equal(dx(5).compactBytes, (64 * 64 - 16 * 32) * 4);
    assert.equal(dx(5).textureBytes - beforeLayer.textureBytes, 16 * 32 * 4);
    send(screen(1), whole(1), plane(64, 0), [2, 5, 6]);
    const mirrored = capture();
    check(mirrored, 16, 16, red, 'old portrait cleared');
    check(mirrored, 32, 16, green, 'mirrored portrait origin');
    check(mirrored, 47, 47, green, 'mirrored portrait extent');
    check(mirrored, 48, 47, red, 'exclusive portrait edge');
    assert.equal(dx(5).textureBytes, beforeLayer.textureBytes);
    assert.equal(dx(5).compactBytes, 0);

    // Only draw in the offset part of the original canvas. A viewport
    // shrunk to the backing store would move or shrink the green patch.
    send([8, 5, 64, 64, 64, 64, 1, 16, 16, 16, 32],
         [12, 2, 8, 16, 16, 32, 48, ...whiteTint], [9],
         screen(1), whole(1), plane(0, 64), [2, 5, 6]);
    const cropped = capture();
    check(cropped, 17, 17, green, 'offset viewport top left');
    check(cropped, 30, 46, green, 'offset viewport bottom right');
    check(cropped, 32, 30, red, 'offset viewport outside');

    const beforeBatch = dx(5);
    send(screen(1), whole(2), whole(2), whole(2), [6]);
    const resolve = grid > 1 ? 1 : 0;
    assert.equal(dx(5).quads - beforeBatch.quads, 3 + resolve);
    assert.equal(dx(5).draws - beforeBatch.draws, 1 + resolve);
    dx(7);
    send(screen(0), [6]);
    assert.equal(dx(5).frames - beforeBatch.frames, 2, 'refresh retained surface');

    if (parent) {
        bounds(24, 20, 112, 88, 72, 40, 96, 56);
        send(screen(1), whole(2), [6]);
        presented('resized');
        bounds(0, 0, 0, 0);
        presented('hidden');
    }

    const stats = dx(5);
    assert.ok(stats.frames >= 4 && stats.draws >= 5);
    assert.ok(stats.textureBytes >= 1024 * 1024 * 4);
    assert.ok(stats.adapter);
    console.log('Vulkan smoke passed', stats);
} finally {
    dx(6);
}
