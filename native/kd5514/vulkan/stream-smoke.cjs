// SPDX-License-Identifier: MPL-2.0
// Exercise submission order without a readback fence between uploads and draws.
'use strict';
const assert = require('node:assert/strict');
const dx = require(require('node:path').resolve(process.argv[2] || 'build/kdvk.node'));
const words = (...v) => Buffer.from(new Float32Array(v).buffer);
const send = (...data) => dx(1, Buffer.concat(data));
const draw = (id, x, y, right, bottom) => words(12, id, 8, x, y, right, bottom, 1, 1, 1, 1);
const square = (id, x) => draw(id, x, 0, x+1, 32);
const upload = (id, side, color) => [words(1, id, side, side), Buffer.alloc(4 * side * side, color)];
const screen = clear => words(3, 0, 32, 32, 0, 0, clear);
const color = x => Buffer.from([x * 7 + 1, 255 - x * 8, 72, 255]);
const expected = Buffer.concat(Array.from({length: 32}, (_, x) => color(x)));
function checkImage() {
    const pixels = dx(4);
    for (let y = 0; y < 32; ++y)
        assert.ok(expected.equals(pixels.subarray(y*128, y*128+128)), 'stale upload or descriptor');
}

let msaaOnly=false;
for (const grid of [1, 3]) {
    if(grid>1 && msaaOnly) break;
    dx(0, Buffer.from(new Uint32Array([0, 0, 32, 32, 1, 0, 0, grid]).buffer));
    try {
        const start = dx(5);
        msaaOnly=start.maxGrid===1;
        for (let x = 0; x < 32; ++x) {
            const data = upload(1, x%4 < 2 ? 64 : 128, color(x));
            send(...data);
            send(screen(x === 0 ? 1 : 0), square(1, x), words(6));
            if (x%5 === 2) send(words(2, 1)); // Release without submitting GPU work.
            assert.ok(dx(8) <= 2, 'submission queue must stay bounded');
        }
        send(words(2, 1));
        checkImage();
        assert.equal(dx(8), 0, 'readback must wait for earlier submissions');
        assert.equal(dx(5).textureBytes, start.textureBytes);

        const uploadPair = [...upload(1, 1, color(0)), ...upload(2, 1, color(1))];
        const a = square(1, 0), b = square(2, 1);
        const beforePair=dx(5);
        send(...uploadPair, screen(0), a, b, a, b, a, b, words(6));
        checkImage();
        const stats = dx(5);
        if (stats.batchSlots === 16) {
            assert.equal(stats.draws-beforePair.draws,1,'DX12 should batch both textures in order');
            assert.equal(stats.spriteDraws-beforePair.spriteDraws,1,'DX12 sprite fast path');
            assert.equal(stats.quads-beforePair.quads,6);
        } else {
            assert.ok(stats.descriptorHits >= 4, 'source descriptors were rebuilt');
            assert.ok(stats.spriteDraws >= 38, 'ordinary quads took the effects path');
        }
        const before = dx(5).submissions;
        for (let i = 0; i < 100; i++) send(screen(0), words(6));
        assert.equal(dx(5).submissions, before, 'unchanged frames submitted');
        checkImage();

        // Replace a texture under the same ID while an earlier descriptor
        // references it in the same command buffer. Blend order matters here.
        send(screen(1), square(1,0), ...upload(1, 2, color(2)), square(1,2), square(2,1), words(6));
        assert.ok(expected.subarray(0,12).equals(dx(4).subarray(0,12)));
        send(...upload(1, 128, color(0))); // Shutdown while a transfer may be pending.
    } finally {
        dx(6);
    }
}
console.log('GPU upload ordering, texture batching, and idle checks passed');
