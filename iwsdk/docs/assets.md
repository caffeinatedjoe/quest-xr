# Assets

No external assets. Everything is procedural:

- Pitch grass, sky dome, hills, stands, towers, hoops: geometry and
  canvas textures generated in `src/pitch.ts`.
- Broom (wood-grain canvas texture, twig bristles), Snitch (walnut body,
  glow sprite canvas), Bludgers (iron material), AI riders/Quaffle:
  procedural geometry/materials in `src/broom.ts`, `src/snitch.ts`,
  `src/bludger.ts`, `src/ai-players.ts`.
- Hand visuals: IWSDK/three generic-hand skinned mesh loaded by the
  framework at runtime when available (the two 49-mesh fallback groups
  are our own capsule hands in `src/hands.ts`), plus procedural grip
  hands. No downloaded models were added by this work.

No film stills, logos, crests, or trademarks are used. House colours are
plain colours only.
