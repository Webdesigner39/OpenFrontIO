#version 300 es
precision highp float;

in vec2 vLocal; // tiles from the center

uniform float uRadius;
uniform vec2 uHalf;
uniform vec3 uColor;

out vec4 fragColor;

void main() {
  // Distance from the center, or from a trench's line.
  float len2 = dot(uHalf, uHalf);
  float along = len2 > 0.0 ? clamp(dot(vLocal, uHalf) / len2, -1.0, 1.0) : 0.0;
  float dist = length(vLocal - along * uHalf);
  float edge = uRadius;

  // Smooth fill: inside the circle at 20% white
  float fill = 1.0 - smoothstep(edge - 0.5, edge + 0.5, dist);

  // Stroke: 1-tile-wide ring at the edge
  float strokeInner = edge - 1.0;
  float strokeOuter = edge;
  float stroke = smoothstep(strokeInner - 0.5, strokeInner + 0.5, dist)
               * (1.0 - smoothstep(strokeOuter - 0.5, strokeOuter + 0.5, dist));

  float ditch = len2 > 0.0 ? 1.0 - smoothstep(0.8, 1.6, dist) : 0.0;

  float alpha = min(0.9, fill * 0.2 + stroke * 0.5 + ditch * 0.7);
  if (alpha < 0.001) discard;

  fragColor = vec4(uColor, alpha);
}
