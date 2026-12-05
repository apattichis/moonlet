import { describe, expect, it, vi } from "vitest";

// live.ts looks for Tauri on `window` as it loads.
vi.hoisted(() => {
  (globalThis as unknown as { window: object }).window ??= globalThis;
});

import { cardHeight, endedOn, optionsLine, questionFor, whereToAnswer } from "./asks";
import { toSession, type CoreSession } from "./live";
import { EMPTY, reducer, type State } from "./store";
import type { Notice, Session } from "./types";

const notice = (over: Partial<Notice> = {}): Notice => ({ id: "n1", sessionId: "s1", agent: "claude", kind: "approval", project: "storefront", text: "Wants to run", at: 1, ...over });
const waiting = (over: Partial<Session> = {}): Session => ({ id: "s1", agent: "claude", project: "storefront", status: "needs-you", summary: "Which plan?", since: 1, seed: 1, canAnswer: false, ask: "question", options: ["Pro", "Team"], ...over });

describe("requests you answer in the chat", () => {
  it("sends you to the chat for a question or plan, and to the agent for a request that went back to it", () => {
    expect(whereToAnswer("claude", "question")).toBe("Answer in the chat");
    expect(whereToAnswer("codex", "plan")).toBe("Answer in the chat");
    expect(whereToAnswer("claude", "choice")).toBe("Answer in the chat");
    expect(whereToAnswer("codex")).toBe("Answer in Codex");
  });

  it("lists the options on one line", () => {
    expect(optionsLine(["Pro", "Team", "Both"])).toBe("Pro, Team or Both");
    expect(optionsLine(["Pro", "Team"])).toBe("Pro or Team");
    expect(optionsLine(["Pro"])).toBe("Pro");
    expect(optionsLine([])).toBe("");
    expect(optionsLine(undefined)).toBe("");
  });

  it("gives a question room for its text and options, and leaves other cards as they were", () => {
    expect(cardHeight(notice())).toBe(104);
    expect(cardHeight(notice({ request: "npm test" }))).toBe(104);
    expect(cardHeight(notice({ kind: "done" }))).toBe(66);
    expect(cardHeight(notice({ kind: "nudge" }))).toBe(84);
    expect(cardHeight(notice({ ask: "plan", text: "Plan ready: Pay" }))).toBe(104);
    expect(cardHeight(notice({ ask: "question", text: "Which plan?", options: ["Pro", "Team"] }))).toBe(124);
    expect(cardHeight(notice({ ask: "question", text: "Which of the three sign-in methods should the new app use?", options: ["Pro", "Team"] }))).toBe(142);
  });

  it("gives a finished card room for the question it ended on", () => {
    const ended = (text: string, options: string[]) => cardHeight(notice({ kind: "done", text: "All done", question: { text, options } }));
    expect(ended("Commit and push?", [])).toBe(104);
    expect(ended("Commit and push?", ["Yes", "No"])).toBe(124);
    expect(ended("Let you pick a Claude Code question's option right on the card?", ["Yes", "No"])).toBe(142);
    // One it can't go on without is a card of its own, with the question as its text.
    expect(cardHeight(notice({ ask: "question", text: "Which plan?", options: ["Pro", "Team"], question: { text: "Which plan?", options: ["Pro", "Team"] } }))).toBe(124);
  });

  it("gives a long name a second line", () => {
    expect(cardHeight(notice({ kind: "done", project: "Claude questions show as Approve cards in Moonlet" }))).toBe(84);
    expect(cardHeight(notice({ kind: "done", project: "storefront" }))).toBe(66);
    expect(cardHeight(notice({ kind: "nudge", project: "A long title on one of Moonlet's own cards" }))).toBe(84);
  });

  it("ties a card to the question its turn ended on, and never to a newer request", () => {
    const q = { text: "Which database?", options: [] };
    expect(endedOn({ status: "done", ask: null, summary: "All done", question: q })).toBe(true);
    expect(endedOn({ status: "needs-you", ask: "question", summary: "Which database?", question: q })).toBe(true);
    expect(endedOn({ status: "needs-you", ask: "question", summary: "Which plan?", question: q })).toBe(false);
    expect(endedOn({ status: "needs-you", ask: null, summary: "Wants to run", question: q })).toBe(false);
    expect(endedOn({ status: "done", ask: null, summary: "All done", question: null })).toBe(false);
  });

  it("hides what the agent wrote when summaries are off", () => {
    const q = { text: "Commit and push?", options: ["Yes", "No"] };
    expect(questionFor(q, true)).toEqual(q);
    expect(questionFor(q, false)).toEqual({ text: "Has a question for you", options: [] });
    expect(questionFor(null, true)).toBeUndefined();
  });

  it("carries the question and its options from the core", () => {
    const core: CoreSession = { id: "s1", agent: "claude", project: "storefront", branch: null, status: "needs-you", since: 1, summary: "Which plan?", title: "Pricing page", helpers: 2, step: "Reading plans.ts", stepSince: 5, contextUsed: 50, contextMax: 100, request: null, canAnswer: false, requestId: 0, ranMs: null, seed: 1, ask: "question", options: ["Pro", "Team"], question: { text: "Which plan?", options: ["Pro", "Team"] }, unprompted: true };
    expect(toSession(core)).toMatchObject({ title: "Pricing page", helpers: 2, step: "Reading plans.ts", stepSince: 5, contextUsed: 50, contextMax: 100 });
    expect(toSession(core)).toMatchObject({ ask: "question", options: ["Pro", "Team"], canAnswer: false, question: { text: "Which plan?" }, unprompted: true });
    expect(toSession({ ...core, question: null, unprompted: false })).toMatchObject({ question: undefined, unprompted: undefined });
    expect(toSession({ ...core, ask: null, options: [] })).toMatchObject({ ask: undefined, options: undefined });
  });

  it("forgets the question once the session moves on", () => {
    const state: State = { ...EMPTY, sessions: [waiting()] };
    const next = reducer(state, { type: "patch", id: "s1", patch: { status: "working", summary: "Carrying on" }, at: 2 });
    expect(next.sessions[0].ask).toBeUndefined();
    expect(next.sessions[0].options).toBeUndefined();
  });
});
