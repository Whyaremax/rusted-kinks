#version 450
// SPDX-License-Identifier: MPL-2.0
// One 28-float instance per four-vertex triangle strip. Positions and clip
// bounds are normalized to the target before any viewport offset.
layout(location = 0) in vec4 corners01;
layout(location = 1) in vec4 corners23;
layout(location = 2) in vec4 uvRect;
layout(location = 3) in vec4 inTint;
layout(location = 4) in vec4 inClip;
layout(location = 5) in vec4 inEffect;
layout(location = 6) in vec4 inAdjust;

layout(location = 0) out vec2 pos;
layout(location = 1) out vec2 uv;
layout(location = 2) flat out vec4 tint;
layout(location = 3) flat out vec4 clipBox;
layout(location = 4) flat out vec4 effect;
layout(location = 5) flat out vec4 adjust;
layout(location = 6) flat out vec2 atlasOffset;

void main() {
    int n = gl_VertexIndex & 3;
    pos = n == 0 ? corners01.xy : n == 1 ? corners01.zw :
          n == 2 ? corners23.xy : corners23.zw;
    // Vulkan's positive-height viewport already maps -1 to the top.
    gl_Position = vec4(2.0 * pos - 1.0, 0.0, 1.0);
    vec2 corner = vec2(n & 1, n >> 1);
    if (inEffect.w > 0.0 && inEffect.w < 4096.0)
        corner = vec2(1.0 - corner.y, corner.x);
    uv = mix(uvRect.xy, uvRect.zw, corner);
    tint = inTint;
    clipBox = inClip;
    effect = inEffect;
    adjust = inAdjust;
    atlasOffset = vec2(0.0);
    if (inEffect.w >= 4096.0) {
        uint offset = uint(inEffect.w) - 4u;
        atlasOffset = vec2(offset & 4095u, offset >> 12) - 2048.0;
    }
}
