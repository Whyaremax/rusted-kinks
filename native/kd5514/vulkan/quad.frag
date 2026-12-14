#version 450
// SPDX-License-Identifier: MPL-2.0
// Per-pipeline constants let the driver drop masks, lighting and adjustments
// from ordinary sprite draws, and specialize SSAA for the selected grid.
layout(constant_id = 0) const int shaderMode = 0;
layout(constant_id = 1) const int gridSide = 1;

layout(location = 0) in vec2 pos;
layout(location = 1) in vec2 uv;
layout(location = 2) flat in vec4 tint;
layout(location = 3) flat in vec4 clipBox;
layout(location = 4) flat in vec4 effect;
layout(location = 5) flat in vec4 adjust;
layout(location = 6) flat in vec2 atlasOffset;
layout(location = 0) out vec4 color;

layout(set = 0, binding = 0) uniform sampler2D source;
layout(set = 0, binding = 1) uniform sampler2D lights;
layout(set = 0, binding = 2) uniform sampler2D fog;
layout(set = 0, binding = 3) uniform sampler2D maskTex[4];
struct Mask { vec4 u; vec4 v; vec4 rect; vec4 disp; };
layout(std140, set = 0, binding = 4) uniform Layers { Mask maps[4]; };

void applyMask(Mask m, sampler2D image, inout vec2 st, inout float visibility) {
    if (m.u.w <= 0.0) return;
    vec3 point = vec3(pos, 1.0);
    vec2 p = vec2(dot(m.u.xyz, point), dot(m.v.xyz, point));
    if (any(lessThan(p, m.rect.xy)) || any(greaterThan(p, m.rect.zw))) return;
    vec4 z = textureLod(image, p, 0.0);
    vec2 premult = m.v.w > 0.0 ? z.xy : z.xy * z.a;
    if (m.u.w < 1.5) {
        visibility *= clamp(1.0 - z.a + premult.x, 0.0, 1.0);
    } else if (m.u.w < 2.5) {
        vec2 delta = premult - 0.5 * z.a;
        st += vec2(dot(m.disp.xy, delta), dot(m.disp.zw, delta));
    }
}

void main() {
    if (shaderMode == 2) {
        int n = gridSide;
        ivec2 origin = ivec2(gl_FragCoord.xy) * n;
        vec4 sum = vec4(0.0);
        for (int y = 0; y < n; ++y)
            for (int x = 0; x < n; ++x)
                sum += texelFetch(source, origin + ivec2(x, y), 0);
        color = sum / float(n*n);
        return;
    }
    vec2 st = uv;
    float visibility = 1.0;
    if (shaderMode == 0) {
        if (any(lessThan(pos, clipBox.xy)) || any(greaterThan(pos, clipBox.zw))) discard;
        // Constant sampler indices work without descriptor indexing features.
        applyMask(maps[0], maskTex[0], st, visibility);
        applyMask(maps[1], maskTex[1], st, visibility);
        applyMask(maps[2], maskTex[2], st, visibility);
        applyMask(maps[3], maskTex[3], st, visibility);
    }

    // Select the texel on the original sheet before moving to the packed page.
    if (effect.w >= 4096.0)
        st = (clamp(floor(st * 2048.0), 0.0, 2047.0) + 0.5 + atlasOffset) / 1024.0;
    vec4 c = textureLod(source, st, 0.0);
    if (effect.x > 0.5) c.rgb *= c.a;
    if (shaderMode == 1) {
        color = c * tint;
        return;
    }
    if (effect.y > 0.0) {
        vec4 light = textureLod(lights, uv, 0.0);
        if (light.a > 0.0) c.rgb *= light.rgb;
        if (textureLod(fog, uv, 0.0).a > 0.0) {
            float luma = dot(c.rgb, vec3(0.2125, 0.7154, 0.0721));
            c.rgb = vec3(mix(0.5, luma, 1.03) * c.a);
        }
    }
    if (c.a > 0.0 && effect.z != 1.0)
        c.rgb = pow(clamp(c.rgb, 0.0, 1.0), vec3(1.0 / max(0.01, effect.z)));
    if (adjust != vec4(0.0, 1.0, 1.0, 1.0)) {
        const vec3 axis = vec3(0.57735027);
        float cs = cos(adjust.x);
        vec3 rgb = c.rgb * cs + cross(axis, c.rgb) * sin(adjust.x)
                 + axis * dot(axis, c.rgb) * (1.0 - cs);
        rgb = mix(vec3(dot(rgb, vec3(0.2125, 0.7154, 0.0721))), rgb, adjust.y);
        c.rgb = clamp(((rgb - 0.5 * c.a) * adjust.w + 0.5 * c.a) * adjust.z, 0.0, c.a);
    }
    color = c * tint * visibility;
}
