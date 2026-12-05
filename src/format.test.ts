import { describe, expect, it } from "vitest";
import { chatName, chatPlace, contextHigh, contextLine, contextTip, headline, helpersLine, nowLine } from "./format";

describe("what a chat's row says", () => {
  it("names it after its own title, with the folder a hover away", () => {
    expect(chatName({ title: "Apple Pay", project: "shop" })).toBe("Apple Pay");
    expect(chatName({ title: null, project: "shop" })).toBe("shop");
    expect(chatPlace({ title: "Apple Pay", project: "shop" })).toBe("In shop");
    expect(chatPlace({ title: "Apple Pay", project: "shop", branch: "main" })).toBe("In shop, on main");
    expect(chatPlace({ project: "shop" }) + chatPlace({ title: "shop", project: "shop" })).toBe("");
  });

  it("says how full it is, and never guesses of how much", () => {
    expect(contextLine({ contextUsed: 816_517, contextMax: 1_000_000 })).toBe("82% full");
    expect(contextLine({ contextUsed: 64_600, contextMax: 258_400 })).toBe("25% full");
    expect(contextLine({ contextUsed: 120_000, contextMax: null })).toBe("120k in use");
    expect(contextLine({})).toBe("");
    expect(contextTip({ contextUsed: 64_600, contextMax: 258_400 })).toContain("of 258k tokens");
    expect([contextHigh({ contextUsed: 84, contextMax: 100 }), contextHigh({ contextUsed: 85, contextMax: 100 }), contextHigh({ contextUsed: 900_000 })]).toEqual([false, true, false]);
  });

  it("says the day's work, in fewer words beside the streak's day", () => {
    const ms = (3 * 60 + 1) * 60_000;
    expect(headline([], 41, ms).sub).toBe("41 done today, 3h 1m of agent work");
    expect(headline([], 41, ms, true).sub).toBe("41 done, 3h 1m of work");
    expect(headline([], 1, 0, true).sub).toBe("1 done");
  });

  it("counts helpers", () => {
    expect([0, 1, 2].map(helpersLine)).toEqual(["", "1 helper", "2 helpers"]);
  });

  it("says the step it's on, and how long once that's a while", () => {
    const s = { status: "working", summary: "Edited a.ts", step: "Running npm test", stepSince: 0 };
    expect(nowLine(s, 59_000)).toBe("Running npm test");
    expect(nowLine({ ...s, stepSince: 1 }, 120_001)).toBe("Running npm test, 2m");
    expect(nowLine({ ...s, step: "Running cargo test --lib with every feature on", stepSince: 1 }, 720_001)).toBe("Running cargo test --lib with every…, 12m");
    expect(nowLine({ ...s, step: null }, 1)).toBe("Edited a.ts");
    expect(nowLine({ ...s, status: "done" }, 1)).toBe("Edited a.ts");
  });
});
