import { describe, expect, it } from "vitest";
import { demoYear } from "./demo";
import { slide } from "./slides";
import { bigText, facts, hoursText, modelName, pick } from "./story";
import { season } from "./year";
import type { Year, YearDay } from "./year";

const H = 3_600_000;

/** A day with `hours` of Claude Code at `at` o'clock (and Codex too, when given). */
function day(date: string, hours: number, at = 14, extra: Partial<YearDay> = {}): YearDay {
  const hourMs = Array(24).fill(0);
  hourMs[at] = hours * H;
  return { date, ms: { claude: hours * H }, prompts: { claude: 10 }, tokens: { claude: 1000 }, output: { claude: 400 }, cost: { claude: 2 }, hourMs, maxParallel: 1, estimated: false, projects: ["storefront"], ...extra };
}

function year(days: YearDay[], more: Partial<Year> = {}): Year {
  return {
    year: 2026,
    to: "2026-12-15",
    firstEver: days[0]?.date ?? null,
    firstSure: true,
    firstAgent: "claude",
    projectCount: 2,
    days,
    projects: [
      { name: "storefront", agent: "claude", ms: 20 * H, prompts: 200, days: 9 },
      { name: "billing-service", agent: "claude", ms: 5 * H, prompts: 50, days: 3 },
      { name: "mobile-app", agent: "codex", ms: 2 * H, prompts: 20, days: 2 },
    ],
    models: [
      { model: "claude-opus-5-5", agent: "claude", tokens: 9000, output: 3000, cost: 20 },
      { model: "claude-sonnet-5-5", agent: "claude", tokens: 3000, output: 1000, cost: 4 },
    ],
    words: { prompts: 120, typed: 2000, please: 12, thanks: 3, sorry: 1, wtf: 4, why: 9, fix: 30 },
    goTos: [],
    sources: [],
    moonletSince: "2026-11-27",
    approvals: 0,
    approvalMs: 0,
    fastestApprovalMs: 0,
    longest: null,
    unpriced: [],
    ...more,
  };
}

const days = (n: number, hours: number, at = 14) => Array.from({ length: n }, (_, i) => day(`2026-03-${String(i + 2).padStart(2, "0")}`, hours, at));

describe("Wrapped's story", () => {
  it("names models the way people say them", () => {
    expect(modelName("claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(modelName("claude-fable-5-2")).toBe("Claude Fable 5.2");
    expect(modelName("claude-sonnet-4-5")).toBe("Claude Sonnet 4.5");
    expect(modelName("gpt-5.5-codex")).toBe("GPT-5.5 Codex");
    expect(modelName("gpt-5-6-sol")).toBe("GPT-5.6 Sol");
    expect(modelName("gpt-6-astra")).toBe("GPT-6 Astra");
  });

  it("reads numbers aloud", () => {
    expect(hoursText(0.5)).toBe("30 minutes");
    expect(hoursText(9.64)).toBe("9.6 hours");
    expect(hoursText(13.64)).toBe("14 hours");
    expect(hoursText(405.4)).toBe("405 hours");
    expect(bigText(37_041_000)).toBe("37 million");
    expect(bigText(12_400)).toBe("12,400");
  });

  it("opens on your first session ever when an agent recorded it this year", () => {
    expect(facts(year(days(10, 2))).opener).toEqual({ kind: "first", date: "2026-03-02", agent: "claude" });
    expect(facts(year(days(10, 2), { firstEver: "2025-06-01" })).opener.kind).toBe("before");
    // Only the oldest log still here: never claimed as your start.
    expect(facts(year(days(10, 2), { firstSure: false })).opener.kind).toBe("logs");
  });

  it("finds your biggest day among the measured ones", () => {
    const d = days(10, 2);
    d[3] = day("2026-03-05", 9, 14, { estimated: true });
    d[6] = day("2026-03-08", 6, 14, { maxParallel: 3 });
    const f = facts(year(d));
    expect(f.biggest?.date).toBe("2026-03-08");
    expect(f.biggest?.parallel).toBe(3);
    expect(f.estimatedUntil).toBe("2026-03-05");
  });

  it("calls a night owl a night owl", () => {
    const f = facts(year(days(12, 2, 23)));
    expect(f.persona.name).toBe("Night Owl");
    expect(f.persona.about).toContain("late at night");
    expect(f.persona.why[0]).toBe("100% of your agents' hours were between 10 pm and 4 am");
    expect(f.peakHour).toBe(23);
  });

  it("calls two agents pulling weight a conductor", () => {
    const d = days(12, 2).map((x) => ({ ...x, ms: { claude: 2 * H, codex: 2 * H } }));
    const f = facts(year(d, { projectCount: 3 }));
    expect(f.agents.map((a) => a.id)).toEqual(["claude", "codex"]);
    expect(f.persona.id).toBe("conductor");
  });

  it("keeps project names out of the words when asked", () => {
    const loyal = facts(year(days(12, 1, 14), { projects: [{ name: "secret-client", agent: "claude", ms: 11 * H, prompts: 10, days: 12 }] }), true);
    expect(loyal.persona.id).toBe("loyalist");
    expect(loyal.persona.why.join(" ")).not.toContain("secret-client");
    expect(loyal.persona.why[0]).toContain("one project");
    const html = slide("projects", facts(year(days(12, 2))), { fmt: "story", hideNames: true });
    expect(html).not.toContain("storefront");
    expect(html).toContain("Project A");
  });

  it("leads the words with your go-to prompt, and explains your type", () => {
    const f = facts(year(days(12, 2), { goTos: [{ text: "yes go ahead", count: 40 }, { text: "commit and push", count: 27 }, { text: "continue", count: 14 }, { text: "run the tests", count: 9 }] }));
    const html = slide("words", f, { fmt: "story", hideNames: false });
    // "yes go ahead" says nothing about the work, so the first prompt with words of its own leads.
    expect(html).toContain("commit and push");
    expect(html).not.toContain("yes go ahead");
    expect(html).toContain("Your other go-tos");
    expect(slide("card", f, { fmt: "story", hideNames: false })).toContain("My most-sent prompt");
    const t = slide("type", f, { fmt: "story", hideNames: false });
    expect(t).toContain("Why you");
    expect(f.persona.why.length).toBeGreaterThan(0);
  });

  it("tells a short story when there's under a week", () => {
    expect(pick(facts(year(days(4, 2))))).toEqual(["hello", "words", "card"]);
    expect(pick(facts(year(days(4, 2), { words: { prompts: 5, typed: 40, please: 0, thanks: 0, sorry: 0, wtf: 0, why: 0, fix: 0 } })))).toEqual(["hello", "card"]);
    expect(pick(facts(year([])))).toEqual([]);
  });

  it("has every slide for a full year", () => {
    const f = facts(demoYear(2026));
    expect(pick(f)).toEqual(["hello", "flight", "crew", "model", "projects", "biggest", "hours", "worth", "type", "words", "sky", "card"]);
    for (const id of pick(f)) expect(slide(id, f, { fmt: "story", hideNames: false })).toContain(`wr-${id}`);
    expect(slide("card", f, { fmt: "post", hideNames: false })).toContain("f-post");
  });

  it("opens on 14 December at 10:30 and leaves Overview on 15 January", () => {
    expect(season(new Date(2026, 11, 13, 23, 59))).toMatchObject({ year: 2025, open: false });
    expect(season(new Date(2026, 11, 14, 10, 29))).toMatchObject({ year: 2025, open: false });
    expect(season(new Date(2026, 11, 14, 10, 30))).toMatchObject({ year: 2026, open: true });
    expect(season(new Date(2026, 11, 15))).toMatchObject({ year: 2026, open: true });
    expect(season(new Date(2027, 0, 15))).toMatchObject({ year: 2026, open: true });
    expect(season(new Date(2027, 0, 16))).toMatchObject({ year: 2026, open: false });
  });
});
