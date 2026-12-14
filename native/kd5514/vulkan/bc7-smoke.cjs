// SPDX-License-Identifier: MPL-2.0
'use strict';
const dx = require(require('node:path').resolve(process.argv[2] || 'build/kdvk.node'));
const assert = require('node:assert/strict');
const words = (...v) => Buffer.from(new Float32Array(v).buffer);
const send = (...records) => dx(1, Buffer.concat(records));
const red = Buffer.from([255, 0, 0, 255]);
const blue = Buffer.from([0, 0, 255, 255]);
const solid = Buffer.alloc(128*128*4, red);
const color = Buffer.from(solid);
color.set(blue, color.length-4); // Prevent lossless 1x1 packing.
const target = (id, clear) => words(3, id, 128, 128, 128, 128, clear);
const draw = (id, r=128) => words(12, id, 8, 0, 0, r, 128, 1, 1, 1, 1);
const show = () => { send(target(0,1), draw(1), words(6)); return dx(4); };
const pixel = (image, x, expected, delta) =>
    expected.forEach((c, i) => assert.ok(Math.abs(image[x * 4 + i] - c) <= delta, 'unexpected color'));
for (const request of [0, 1]) {
    const info = dx(0, Buffer.from(new Uint32Array([0,0,128,128,1,0,0,1,request]).buffer));
    const enabled = !!request && !!info.bc7Supported;
    assert.equal(!!info.bc7, enabled);
    const saved = enabled ? 128 * 128 * 3 : 0;
    try {
        send(words(13,1,128,128), color);
        assert.equal(dx(5).bc7Textures, 0, 'mutable uploads must stay lossless');
        assert.ok(show().equals(color));
        send(words(1,1,128,128), color);
        const initial = dx(5);
        assert.equal(initial.bc7BytesSaved, saved);
        assert.equal(initial.bc7Textures, Number(enabled));
        assert.equal(initial.textureBytes - info.textureBytes, solid.length - saved);
        const before = show();
        pixel(before, 80, red, enabled ? 1 : 0);

        // An upload used as a target without a clear must retain the untouched half.
        send(words(1,2,1,1), blue, target(1,0), draw(2,64));
        const after = show();
        pixel(after, 24, blue, 0);
        assert.ok(before.subarray(64*4,128*4).equals(after.subarray(64*4,128*4)));
        assert.equal(dx(5).bc7BytesSaved, 0);
        send(words(2,1,2,2));

        // Transparent black next to opaque red in the same 4x4 block.
        const alternating = Buffer.from(solid);
        for(let i=0;i<alternating.length;i+=8) alternating.fill(0, i, i+4);
        send(words(1,1,128,128),alternating);
        assert.equal(dx(5).bc7BytesSaved, saved);
        const checker = show();
        pixel(checker, 0, [0,0,0,255], 0);
        pixel(checker, 1, red, enabled ? 1 : 0);
        send(words(1,1,129,128), Buffer.alloc(129*128*4,blue));
        assert.equal(dx(5).bc7BytesSaved, 0);
        pixel(show(), 12, blue, 0);
        send(words(2,1));
        assert.equal(dx(5).textureBytes, info.textureBytes);
        console.log('Vulkan BC7 checks passed', {enabled,saved});
    } finally {
        dx(6);
    }
}
