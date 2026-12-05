import { describe, expect, it } from "vitest";
import { clears, FAR_ENOUGH, FLICK, SNAP } from "./components/Clearable";
import { DUST_MS, grainAt, rgbOf, breaksAt, FORM_MS, homeward } from "./moondust";

describe("pulling a chat away", () => {
  it("goes when it's far out or flicked, and springs back otherwise", () => {
    expect(clears(FAR_ENOUGH, 0) && clears(-FAR_ENOUGH, 0)).toBe(true);
    expect(clears(24, FLICK + 1) && clears(-24, -FLICK - 1)).toBe(true);
    expect(clears(24, 0)).toBe(false);
    expect(clears(24, -FLICK - 1)).toBe(false); // thrown back
    expect(clears(8, 3000)).toBe(false); // a twitch while clicking
    expect(SNAP).toBeGreaterThan(FAR_ENOUGH);
  });

  it("reads the theme's colors", () => {
    expect(rgbOf("#fff")).toEqual([1, 1, 1]);
    expect(rgbOf("#B7BFCD").map((v) => Math.round(v * 255))).toEqual([183, 191, 205]);
    expect(rgbOf("")).toEqual([1, 1, 1]);
  });

  it("moves every grain smoothly and lets it fade out completely", () => {
    const g = { x: 0, y: 0, vx: 500, vy: -60, size: 1.4, wait: 250, life: 990, sway: 1 };
    let was = grainAt(g, 0);
    expect([was.x, was.alpha]).toEqual([0, 1]);
    // It lifts off: the first sixteen milliseconds are a nudge, not a jump.
    expect(grainAt(g, 16).x).toBeLessThan(3);
    for (let t = 16; t <= 990; t += 16) {
      const p = grainAt(g, t);
      expect(Math.hypot(p.x - was.x, p.y - was.y)).toBeLessThan(9);
      expect(p.alpha).toBeLessThanOrEqual(was.alpha);
      was = p;
    }
    // It starts as the bit of ink it was, so the letters never look bolder when they break.
    expect(grainAt(g, 0, 0.3).size).toBe(0.3);
    expect(grainAt(g, 120, 0.3).size).toBeCloseTo(grainAt(g, 120).size);
    expect(grainAt(g, 990).alpha).toBe(0);
    expect(DUST_MS).toBeGreaterThanOrEqual(g.wait + g.life);
  });
});

describe("by key", () => {
  it("breaks at the end Moonlet is on, so it blows away from it", () => {
    const row = { x: 100, y: 50, width: 300, height: 40 };
    expect(breaksAt(row, -1)).toEqual({ x: 382, y: 70 }); // Moonlet on the right: it goes left
    expect(breaksAt(row, 1)).toEqual({ x: 118, y: 70 }); // on the left: it goes right
  });

  it("comes home without ever turning back, and is there when its time is up", () => {
    let was = homeward(0);
    expect(was).toBeGreaterThan(400);
    for (let ms = 10; ms <= FORM_MS; ms += 10) {
      expect(homeward(ms)).toBeLessThan(was);
      was = homeward(ms);
    }
    expect(homeward(FORM_MS)).toBe(0);
    expect(homeward(FORM_MS + 500)).toBe(0);
  });
});
