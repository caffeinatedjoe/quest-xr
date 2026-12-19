// houses.ts — single source of truth for the four Hogwarts House
// quadrants. Every house-coloured element in the stadium (tower
// drapes/pennants, rim banners, trim bands, crowd robes, waving flags,
// AI flyers) derives its house from world angle via
// houseIndexForPosition, so each quadrant reads as one unbroken House
// territory — no more random patchwork around the rim.

export type House = {
  name: string;
  primary: number;
  secondary: number;
  primaryCss: string;
  secondaryCss: string;
};

// Pass 3 spec palette (exact hexes).
export const HOUSES: House[] = [
  { name: 'Gryffindor', primary: 0x8b1a1a, secondary: 0xd4a017, primaryCss: '#8B1A1A', secondaryCss: '#D4A017' },
  { name: 'Slytherin', primary: 0x1a5c38, secondary: 0xc8d0d8, primaryCss: '#1A5C38', secondaryCss: '#C8D0D8' },
  { name: 'Ravenclaw', primary: 0x1b3a6b, secondary: 0xb87333, primaryCss: '#1B3A6B', secondaryCss: '#B87333' },
  { name: 'Hufflepuff', primary: 0xe0b020, secondary: 0x1c1c1e, primaryCss: '#E0B020', secondaryCss: '#1C1C1E' },
];

// Quadrant boundaries sit on the diagonals; quadrant centres sit on
// the axes: +X (east end) Gryffindor, +Z (south side) Slytherin,
// −X (west end) Ravenclaw, −Z (north side, castle side) Hufflepuff.
export function houseIndexForAngle(theta: number): number {
  const twoPi = Math.PI * 2;
  let t = (theta + Math.PI / 4) % twoPi;
  if (t < 0) t += twoPi;
  return Math.floor(t / (Math.PI / 2)) % 4;
}

export function houseIndexForPosition(x: number, z: number): number {
  return houseIndexForAngle(Math.atan2(z, x));
}

export function houseAt(x: number, z: number): House {
  return HOUSES[houseIndexForPosition(x, z)]!;
}
