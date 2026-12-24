#version 300 es
precision highp float;
precision highp usampler2D;

// Writes 0.7 into the coverage texture for every tile within `uRange` of the
// trench being stamped, and 1.0 for the ditch itself, if the tile is owned by
// that post's owner. The texture is cleared to 0 first, so a tile no post
// touches stays 0. Overlapping stamps from the same owner keep the higher value
// (MAX blending); stamps from other owners discard and leave it untouched.

uniform usampler2D uTileTex;  // R16UI — tile state per cell
uniform vec2 uMapSize;
uniform float uRange;

flat in vec2 vPostCenter;
flat in float vOwner;
flat in vec2 vHalf;

out vec4 fragColor;

void main() {
  ivec2 tc = ivec2(gl_FragCoord.xy);
  if (tc.x >= int(uMapSize.x) || tc.y >= int(uMapSize.y)) discard;

  // Distance to the line from one end of the trench to the other.
  vec2 p = vec2(tc) - vPostCenter;
  float len = length(vHalf);
  float along = len > 0.0 ? clamp(dot(p, vHalf) / (len * len), -1.0, 1.0) : 0.0;
  vec2 off = p - along * vHalf;
  if (dot(off, off) > uRange * uRange) discard;

  // The ditch zigzags around that line.
  bool ditch = false;
  if (len > 0.0) {
    vec2 dir = vHalf / len;
    float a = dot(p, dir);
    float side = p.x * -dir.y + p.y * dir.x;
    float zig = mod(floor((a + 64.0) / 5.0), 2.0) * 2.0 - 1.0;
    ditch = abs(a) <= len && abs(side - zig) < 1.05;
  }

  // Same-owner test: only the tile's own owner's posts defend it.
  uint owner = texelFetch(uTileTex, tc, 0).r & uint(OWNER_MASK);
  if (owner != uint(vOwner)) discard;

  fragColor = vec4(ditch ? 1.0 : 0.7);
}
