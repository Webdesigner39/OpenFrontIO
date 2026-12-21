#version 300 es
precision highp float;

// Lenno War war-room map. RGB is the tile's base colour; A carries the raw
// terrain byte (bit 7 land, bit 6 shoreline, bits 0-4 magnitude), so relief,
// depth lines and surf are worked out here without a second texture.
uniform sampler2D uTerrain;
uniform float uTime;    // seconds
uniform float uRelief;  // 0 = flat base colours, 1 = full relief and sea

in vec2 vUV;
out vec4 fragColor;

const ivec2 MAP_MAX = ivec2(MAP_W - 1, MAP_H - 1);

int terrainByte(ivec2 p) {
  return int(texelFetch(uTerrain, clamp(p, ivec2(0), MAP_MAX), 0).a * 255.0 + 0.5);
}

// Height for shading: 0 at sea, rising inland. Impassable rock counts as flat.
float heightAt(ivec2 p) {
  int b = terrainByte(p);
  if ((b & 0x80) == 0) return 0.0;
  int m = b & 0x1f;
  return m == 31 ? 0.0 : 2.0 + float(m);
}

float hash21(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y);
}

void main() {
  vec2 world = vUV * vec2(float(MAP_W), float(MAP_H));
  ivec2 tc = clamp(ivec2(floor(world)), ivec2(0), MAP_MAX);
  vec3 base = texelFetch(uTerrain, tc, 0).rgb;
  if (uRelief <= 0.0) {
    fragColor = vec4(base, 1.0);
    return;
  }

  int b = terrainByte(tc);
  bool land = (b & 0x80) != 0;
  int mag = b & 0x1f;
  // Tiles per screen pixel: > 1 when zoomed out. Sampling that far apart keeps
  // the relief calm instead of shimmering while the camera moves.
  float px = max(fwidth(world.x), fwidth(world.y));
  float close = 1.0 - smoothstep(0.35, 1.4, px);
  vec3 col = base;

  if (land) {
    if (mag != 31) {
      int s = int(clamp(ceil(px), 1.0, 6.0));
      ivec2 dx = ivec2(s, 0);
      ivec2 dy = ivec2(0, s);
      // Two scales: tile detail plus the shape of the ridge behind it.
      float gx = heightAt(tc - dx) - heightAt(tc + dx)
               + 0.6 * (heightAt(tc - 3 * dx) - heightAt(tc + 3 * dx));
      float gy = heightAt(tc - dy) - heightAt(tc + dy)
               + 0.6 * (heightAt(tc - 3 * dy) - heightAt(tc + 3 * dy));
      // Wide sampling sees bigger steps; flatten to match, or far zoom is noisy.
      vec3 n = normalize(vec3(-gx, -gy, 8.0 + 4.0 * float(s)));
      float light = dot(n, normalize(vec3(0.55, 0.62, 0.75)));
      float shade = clamp(0.42 + 0.78 * light, 0.35, 1.45);
      float grain = 0.95 + 0.10 * hash21(vec2(tc));
      col = base * shade * mix(1.0, grain, close);
    }
  } else {
    // Magnitude at sea is the distance to the coast, so it doubles as depth.
    float depth = float(min(mag, 24)) / 24.0;
    col = mix(base * 1.45 + vec3(0.0, 0.035, 0.045), base * 0.62, sqrt(depth));

    // Chart-style depth lines, faint, fading into open water.
    bool line = mag > 1 && mag % 5 == 0;
    if (line) col += vec3(0.03, 0.07, 0.08) * (1.0 - depth) * (0.4 + 0.6 * close);

    // Slow swell, kept on the tile grid so it matches the pixel map.
    vec2 q = floor(world);
    float swell = valueNoise(q * 0.045 + vec2(uTime * 0.10, uTime * 0.06))
                * valueNoise(q * 0.11 - vec2(uTime * 0.13, 0.0));
    col += vec3(0.02, 0.055, 0.07) * smoothstep(0.28, 0.62, swell);

    // Surf rolling in towards the coast.
    if (mag <= 3) {
      float wave = sin(float(mag) * 2.1 + uTime * 1.3 + valueNoise(q * 0.12) * 6.0);
      float foam = smoothstep(0.35, 1.0, wave) * (1.0 - float(mag) / 4.0);
      col += vec3(0.16, 0.24, 0.26) * foam * (0.35 + 0.65 * close);
    }
  }

  fragColor = vec4(mix(base, clamp(col, 0.0, 1.0), uRelief), 1.0);
}
