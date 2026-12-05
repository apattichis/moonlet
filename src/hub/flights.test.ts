import { describe, expect, it } from "vitest";
import { ahead, along, BALL, FLIGHTS, goals, MOON_FLIGHTS, onMoon, pointAt, pose, replay, says, SKY, stretch, talks, whereAt } from "./flights";

const at = (hours: number) => {
  const w = whereAt(hours);
  return [w.flight.by, w.stage, w.next?.name, w.next?.hours, w.landings];
};

describe("where your hours have taken you", () => {
  it("follows Apollo 11, goal by goal", () => {
    expect(at(0)).toEqual(["Apollo 11", "out", "The Moon", 76, 0]);
    expect(at(23.2)).toEqual(["Apollo 11", "out", "The Moon", 53, 0]);
    expect(at(76)).toEqual(["Apollo 11", "orbit", "Landing", 27, 0]);
    expect(at(103)).toEqual(["Apollo 11", "ground", "Lift off", 21, 1]);
    expect(at(124)).toEqual(["Apollo 11", "again", "Heading home", 11, 1]);
    expect(at(135)).toEqual(["Apollo 11", "home", "Earth", 60, 1]);
    expect(at(194.9)).toEqual(["Apollo 11", "home", "Earth", 1, 1]);
  });

  it("the next flight leaves as soon as you're home, and every flag stays", () => {
    expect(at(195)).toEqual(["Apollo 12", "out", "The Moon", 83, 1]);
    expect(whereAt(247).from).toBe(195);
    expect(whereAt(247).h).toBe(52);
    const all = MOON_FLIGHTS.reduce((a, f) => a + f.home, 0);
    expect(all).toBe(1519);
    expect(at(all - 1)).toEqual(["Apollo 17", "home", "Earth", 1, 6]);
    expect(at(all)).toEqual(["Perseverance", "out", "Mars", 4881, 6]);
  });

  it("goes on to Mars, and stays", () => {
    expect(at(1519 + 4880.5)).toEqual(["Perseverance", "out", "Mars", 1, 6]);
    for (const h of [1519 + 4881, 20_000]) expect(at(h)).toEqual(["Perseverance", "stay", undefined, undefined, 6]);
  });

  it("always has one next goal, until you live on Mars", () => {
    const states = (hours: number) => goals(whereAt(hours)).map((g) => g.state);
    expect(states(0)).toEqual(["done", "next", "later", "later", "later", "later"]);
    expect(states(103)).toEqual(["done", "done", "done", "next", "later", "later"]);
    expect(states(194)).toEqual(["done", "done", "done", "done", "done", "next"]);
    expect(states(195)).toEqual(["done", "next", "later", "later", "later", "later"]);
    expect(goals(whereAt(195))[5].at).toBe(245);
    expect(goals(whereAt(38)).map((g) => g.on)).toEqual([0.5, 0, 0, 0, 0, 0]);
    expect(states(1519)).toEqual(["done", "next"]);
    expect(states(9999)).toEqual(["done", "done"]);
  });

  it("every flight's timetable goes forward", () => {
    for (const f of MOON_FLIGHTS) expect([f.there, f.land, f.lift, f.leave, f.home]).toEqual([f.there, f.land, f.lift, f.leave, f.home].sort((a, b) => a - b));
  });

  it("never says it's there before it is", () => {
    expect(says(whereAt(75.99))[0]).toBe("99% of the way to the Moon.");
    expect(says(whereAt(0))[0]).toBe("Ready for take off.");
    expect(says(whereAt(0.2))[0]).toBe("1% of the way to the Moon.");
    expect(says(whereAt(112))).toEqual(["You've landed on the Moon.", "Your flag stays here, in the Sea of Tranquility."]);
    expect(says(whereAt(9999))[0]).toBe("You live on Mars now.");
    expect([80, 99, 126, 133].map((h) => says(whereAt(h))[0])).toEqual(["You're circling the Moon.", "You're on your way down.", "You've lifted off.", "You're circling the Moon again."]);
  });
});

describe("the picture", () => {
  it("the line only ever goes forward, without a jump, from launch to home", () => {
    for (const f of FLIGHTS) {
      const end = f.to === "moon" ? f.home : f.there;
      let was = along(f, 0), p = pose(f, 0);
      expect(was).toBe(0);
      for (let h = 0.5; h <= end; h += 0.5) {
        const far = along(f, h), q = pose(f, h);
        expect(far).toBeGreaterThanOrEqual(was);
        expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeLessThan(30);
        expect(Math.abs(q.size - p.size)).toBeLessThan(0.07);
        [was, p] = [far, q];
      }
    }
  });

  it("turns smoothly, onto the circle, down, up and home", () => {
    for (const f of MOON_FLIGHTS) {
      const down = f.land - 0.45 * (f.land - f.there), up = f.lift + 0.5 * (f.leave - f.lift);
      for (const h of [f.there, down, up, f.leave]) {
        const far = along(f, h), a = pointAt(far - 3, f), b = pointAt(far, f), c = pointAt(far + 3, f);
        const turn = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
        expect(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))).toBeLessThan(0.14);
      }
    }
  });

  it("has no sharp corners in the air", () => {
    for (const f of FLIGHTS) {
      const end = f.to === "moon" ? f.home : f.there, ground = along(f, f.to === "moon" ? f.land : f.there);
      for (let far = 14; far < along(f, end) - 14; far += 4) {
        // Landing and lifting off again is the one place it turns round.
        if (Math.abs(far - ground) < 20) continue;
        const a = pointAt(far - 12, f), b = pointAt(far, f), c = pointAt(far + 12, f);
        const turn = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
        expect(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))).toBeLessThan(1.05);
      }
    }
  });

  it("comes down the last of the way straight, and lands beside its flag", () => {
    for (const f of MOON_FLIGHTS) {
      const far = along(f, f.land), a = pointAt(far - 8, f), b = pointAt(far, f), [x, y] = onMoon(f.at);
      expect(Math.abs(b[0] - a[0])).toBeLessThan(1.5);
      expect(b[1]).toBeGreaterThan(a[1]);
      expect(Math.hypot(b[0] - x, b[1] - y)).toBeLessThan(36);
      // It waits there for as long as they did.
      expect(pose(f, (f.land + f.lift) / 2)).toMatchObject({ x: b[0], y: b[1], down: 1, face: "cheer" });
    }
  });

  it("stays inside the tile", () => {
    for (const f of FLIGHTS) {
      for (let h = 0; h <= (f.to === "moon" ? f.home : f.there); h += 0.5) {
        const { x, y } = pose(f, h);
        expect(x).toBeGreaterThan(40);
        expect(x).toBeLessThan(SKY.w - 24);
        expect(y).toBeGreaterThan(24);
        expect(y).toBeLessThan(SKY.h - 24);
      }
    }
  });

  it("wears its face of the moment, out and back", () => {
    const f = FLIGHTS[0];
    const faces = (hours: number[]) => hours.map((h) => pose(f, h).face);
    // Asleep, leaving, far, in the middle, near, circling, landing, there.
    expect(faces([0, 2, 20, 40, 70, 80, 98, 110])).toEqual(["sleepy", "hello", "neutral", "curious", "hello", "hello", "focused", "cheer"]);
    // Taking off, circling, far, in the middle, near, coming down, home.
    expect(faces([127, 133, 140, 160, 182, 190, 194])).toEqual(["focused", "hello", "neutral", "curious", "hello", "focused", "cheer"]);
    const mars = FLIGHTS[6];
    expect([600, 2400, 3800, 4860, 4881, 9000].map((h) => pose(mars, h).face)).toEqual(["neutral", "curious", "hello", "focused", "cheer", "cheer"]);
  });

  it("says the first words on its first landing, while it stands there, and never again", () => {
    expect([102, 103, 115, 123.9, 124].map((h) => talks(FLIGHTS[0], h))).toEqual([false, true, true, true, false]);
    for (const f of FLIGHTS.slice(1)) for (let h = 0; h < 320; h += 5) expect(talks(f, h)).toBe(false);
  });

  it("ends on Mars, and stays there", () => {
    for (const h of [4881, 9000]) {
      const q = pose(FLIGHTS[6], h);
      expect(Math.hypot(q.x - BALL.x, q.y - BALL.y)).toBeLessThan(BALL.r / 2);
      expect(q.down).toBe(1);
    }
  });

  it("plays back to exactly where you are, never backwards", () => {
    for (const hours of [0, 0.4, 23, 88, 99, 112, 128, 166, 250, 1519, 4000, 9000]) {
      const w = whereAt(hours), tape = replay(w);
      let was = 0;
      for (let ms = 0; ms <= tape.ms; ms += 20) {
        const h = tape.at(ms);
        expect(h).toBeGreaterThanOrEqual(was);
        was = h;
      }
      expect(was).toBeLessThanOrEqual(w.h);
      expect(tape.at(tape.ms)).toBe(w.h);
    }
  });

  it("flags stand on the face of the Moon", () => {
    for (const f of MOON_FLIGHTS) {
      const [x, y] = onMoon(f.at);
      expect(Math.hypot(x - BALL.x, y - BALL.y)).toBeLessThan(BALL.r * 0.7);
    }
  });

  it("a stretch of no hours draws nothing", () => {
    const f = FLIGHTS[0];
    expect(stretch(10, 10, f)).toBe("");
    expect(stretch(10, 40, f)).toMatch(/^M[\d.]+ [\d.]+L/);
    expect(ahead("out", 0, f).startsWith("M118.0 306.0L")).toBe(true);
    expect(ahead("orbit", 700, f)).toBe("");
  });
});
