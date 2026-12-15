// Game state exposed in ECS so it can be read/changed via CLI/MCP:
// speed, grab state, catches, heading. Declared in this system-free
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
});
