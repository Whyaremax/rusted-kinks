// SPDX-License-Identifier: MPL-2.0
// Decode the stream emitted by scene.js. Pixel payloads occupy one raw
// RGBA8 word per texel and can contain any bit pattern, including float NaNs.
#pragma once
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <stdexcept>
#include <string>

template <class R> void decode(R &r, const float *data, std::size_t count) {
  using std::uint32_t;
  static_assert(sizeof(float) == 4);
  std::size_t at = 0;
  auto check = [&](bool ok, const char *reason) {
    if (!ok)
      throw std::runtime_error(std::string("Graphics packet at word ") + std::to_string(at) + ": " + reason);
  };
  check(data && count && count <= (128u << 20) / sizeof(float), "invalid packet length");
  auto take = [&](std::size_t n) {
    check(n <= count - at, "truncated record");
    const float *p = data + at;
    at += n;
    return p;
  };
  auto integer = [&]() {
    float f = *take(1);
    check(f >= 0 && f < 16777216.f && std::floor(f) == f, "invalid integer");
    return static_cast<uint32_t>(f);
  };
  auto validSize = [](uint32_t w, uint32_t h) { return w && h && w <= 8192 && h <= 8192; };

  float width = 0, height = 0;
  uint32_t current = 0, masks[4]{}, maskCount = 0;
  float maps[64]{};
  bool measuring = false;
  while (at < count) {
    const uint32_t op = integer();
    const bool draw = op == 4 || op == 11 || op == 12;
    check(!maskCount || op == 7 || draw, "expected masked draw");
    if (op == 1 || op == 10 || op == 13) {
      const uint32_t id = integer();
      check(id && id != current, "invalid upload destination");
      uint32_t x = 0, y = 0;
      if (op == 10) {
        x = integer();
        y = integer();
      }
      const uint32_t w = integer(), h = integer();
      check(validSize(w, h), "invalid texture size");
      if (op == 10)
        check(x + w <= 1024 && y + h <= 1024, "invalid page region");
      const void *pixels = take(std::size_t(w) * h);
      if (op != 10)
        r.upload(id, w, h, pixels, op == 13); // Mutable canvas. Exact packing only.
      else
        r.page(id, x, y, w, h, pixels);
    } else if (op == 2) {
      const uint32_t id = integer();
      check(id && id != current, "invalid release");
      r.erase(id);
    } else if (op == 3 || op == 8) {
      current = integer();
      width = *take(1);
      height = *take(1);
      const uint32_t w = integer(), h = integer(), clear = integer();
      check(width > 0 && width < 100000 && height > 0 && height < 100000, "invalid logical size");
      check(validSize(w, h) || (!current && !w && !h), "invalid target size");
      check(clear <= 2 && (clear != 2 || !current), "invalid clear");
      measuring = op == 8;
      uint32_t x = 0, y = 0, cw = w, ch = h;
      if (measuring) {
        x = integer();
        y = integer();
        cw = integer();
        ch = integer();
        check(current && clear == 1 && cw && ch && !(x % 16) && !(y % 16) && x + cw <= w && y + ch <= h,
              "invalid portrait crop");
      }
      float rect[4];
      if (clear == 2) {
        // Physical output pixels, LTRB, already scaled by stageCache().
        // The renderer checks against its actual retained surface size.
        for (auto &v : rect)
          v = static_cast<float>(integer());
        check(rect[0] < rect[2] && rect[1] < rect[3] && rect[2] <= 8192 && rect[3] <= 8192,
              "invalid dirty rectangle");
      }
      r.target(current, w, h, clear, clear == 2 ? rect : nullptr, x, y, cw, ch);
    } else if (op == 9) {
      check(measuring, "unexpected end of portrait");
      measuring = false;
    } else if (op == 7) {
      check(width && maskCount < 4, "unexpected mask");
      const uint32_t id = integer();
      check(id && id != current, "invalid mask source");
      masks[maskCount] = id;
      auto *m = maps + maskCount++ * 16;
      std::memcpy(m, take(16), 16 * sizeof(float));
      m[0] *= width;
      m[1] *= height;
      m[4] *= width;
      m[5] *= height;
      for (int j = 0; j < 16; ++j)
        check(std::isfinite(m[j]), "invalid mask mapping");
    } else if (draw) {
      const uint32_t source = integer();
      check(width && source && source != current, "invalid draw source or missing target");
      uint32_t blend, sampler, light = 0, fog = 0;
      float v[28]{};
      if (op == 4) {
        blend = integer();
        sampler = integer();
        light = integer();
        fog = integer();
        check(blend < 4 && sampler < 2, "invalid draw state");
        check(!current || (current != light && current != fog), "recursive light source");
        std::memcpy(v, take(28), sizeof(v));
      } else {
        const uint32_t flags = integer();
        check(flags < 16, "invalid sprite flags");
        blend = flags & 3;
        sampler = (flags >> 2) & 1;
        const auto *box = take(4);
        v[0] = v[4] = box[0];
        v[1] = v[3] = box[1];
        v[2] = v[6] = box[2];
        v[5] = v[7] = box[3];
        if (op == 11) {
          std::memcpy(v + 8, take(4), 4 * sizeof(float));
          v[23] = *take(1);
          check(v[23] >= 0, "invalid sprite orientation");
        } else {
          v[10] = v[11] = 1;
        }
        std::memcpy(v + 12, take(4), 4 * sizeof(float));
        v[18] = width;
        v[19] = height;
        v[20] = static_cast<float>(flags >> 3);
        v[22] = v[25] = v[26] = v[27] = 1;
      }
      // Normalize quad and clip coordinates to match the mask matrices.
      for (int j = 0; j < 8; j += 2) {
        v[j] /= width;
        v[j + 1] /= height;
      }
      v[16] /= width;
      v[17] /= height;
      v[18] /= width;
      v[19] /= height;
      for (float f : v)
        check(std::isfinite(f), "invalid instance");
      check((v[20] == 0 || v[20] == 1) && v[23] >= -2 && v[23] < 16777216.f, "invalid sampling flags");
      r.draw(source, blend, sampler != 0, light, fog, masks, maps, v);
      if (maskCount) {
        std::memset(maps, 0, maskCount * 16 * sizeof(float));
        std::memset(masks, 0, maskCount * sizeof(uint32_t));
        maskCount = 0;
      }
    } else if (op == 5 || op == 6) {
      check(!current && at == count, "invalid present");
      r.present(op == 5);
    } else {
      check(false, "unknown command");
    }
  }
  check(!maskCount && !measuring, "unfinished draw");
}
