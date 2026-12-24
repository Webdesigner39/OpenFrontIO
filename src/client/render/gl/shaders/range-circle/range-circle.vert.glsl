#version 300 es
precision highp float;

// Unit quad [0,1]
layout(location = 0) in vec2 aPos;

uniform mat3 uCamera;
uniform vec2 uCenter;   // world-space circle center (tile coords)
uniform float uRadius;  // world-space radius in tiles
uniform vec2 uHalf;     // trench: from the middle to one end, else 0

out vec2 vLocal; // tiles from the center

void main() {

  // Expand quad to cover circle bbox in world space
  // Add 1-tile padding for the stroke
  vLocal = (aPos * 2.0 - 1.0) * (abs(uHalf) + uRadius + 1.0);
  vec2 worldPos = uCenter + 0.5 + vLocal;

  vec3 clip = uCamera * vec3(worldPos, 1.0);
  gl_Position = vec4(clip.xy, 0.0, 1.0);
}
