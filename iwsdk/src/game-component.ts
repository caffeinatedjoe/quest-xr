// Game state exposed in ECS so it can be read/changed via CLI/MCP:
// speed, grab state, catches, heading, snitch/bludger state and the
// render counters the perf gate samples. Declared in this system-free
// module (see components.ts) so the editor manifest includes it.
import { createComponent, Types } from '@iwsdk/core';

export const GameState = createComponent('GameState', {
  speed: { type: Types.Float32, default: 0 },
  grabbed: { type: Types.Boolean, default: false },
  steeringHand: { type: Types.Int32, default: -1 },
  catches: { type: Types.Int32, default: 0 },
  headingDeg: { type: Types.Float32, default: 0 },
  rigPosX: { type: Types.Float32, default: 0 },
  rigPosY: { type: Types.Float32, default: 0 },
  rigPosZ: { type: Types.Float32, default: 0.5 },
  drawCalls: { type: Types.Int32, default: 0 },
  triangles: { type: Types.Int32, default: 0 },
  geometries: { type: Types.Int32, default: 0 },
  textures: { type: Types.Int32, default: 0 },
  heapMb: { type: Types.Float32, default: 0 },
  snitchX: { type: Types.Float32, default: 0 },
  snitchY: { type: Types.Float32, default: 0 },
  snitchZ: { type: Types.Float32, default: 0 },
  snitchAlive: { type: Types.Boolean, default: true },
  roundTime: { type: Types.Float32, default: 0 },
  bludgerHits: { type: Types.Int32, default: 0 },
  bludgerMode: { type: Types.Int32, default: 0 },
  bludgerX: { type: Types.Float32, default: 0 },
  bludgerY: { type: Types.Float32, default: 0 },
  bludgerZ: { type: Types.Float32, default: 0 },
});
