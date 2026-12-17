/** A small seeded random generator: the same seed always gives the same numbers, so demo data is stable across reloads. */
export function seeded(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Helpers bound to one generator. */
export function dice(seed: string) {
  const r = seeded(seed);
  const between = (a: number, b: number) => a + (b - a) * r();
  const pick = <T,>(list: readonly T[]) => list[Math.floor(r() * list.length)];
  const weighted = <T,>(list: readonly T[], w: (x: T) => number) => {
    const sum = list.reduce((a, x) => a + Math.max(0, w(x)), 0);
    let x = r() * sum;
    for (const it of list) {
      x -= Math.max(0, w(it));
      if (x <= 0) return it;
    }
    return list[list.length - 1];
  };
  const chance = (p: number) => r() < p;
  /** a whole count from an expected (possibly fractional) number */
  const count = (expected: number) => Math.max(0, Math.floor(expected) + (r() < expected - Math.floor(expected) ? 1 : 0));
  return { r, between, pick, weighted, chance, count };
}
