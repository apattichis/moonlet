import { describe, expect, it } from "vitest";
import { EMPTY, reducer, type Action, type State } from "./store";
import type { Notice, Session, Status } from "./types";

const session = (id: string, status: Status): Session => ({ id, agent: "claude", project: id, status, summary: "", since: 1, seed: 0 });
const done = (id: string): Notice => ({ id: `n-${id}`, sessionId: id, agent: "claude", kind: "done", project: id, text: "Finished", at: 1 });
const run = (...actions: Action[]): State => actions.reduce(reducer, EMPTY);
const set = (id: string, status: Status): Action => ({ type: "upsert", session: session(id, status) });
const ticks = (s: State) => s.unseen.map((n) => n.sessionId);

/** Chats that finished while you were away: their cards folded into the orb's check. */
const folded = (...ids: string[]): Action[] => [...ids.flatMap((id): Action[] => [set(id, "done"), { type: "notify", notice: done(id) }]), { type: "fold" }];

describe("the check on the orb", () => {
  it("goes when you reply in the chat it's for", () => {
    expect(ticks(run(...folded("a")))).toEqual(["a"]);
    expect(ticks(run(...folded("a"), set("a", "working")))).toEqual([]);
  });

  it("stays while another finished chat is still unseen", () => {
    expect(ticks(run(...folded("a", "b"), set("a", "working")))).toEqual(["b"]);
  });

  it("stays when the chat only goes quiet or closes", () => {
    expect(ticks(run(...folded("a"), set("a", "idle")))).toEqual(["a"]);
    expect(ticks(run(...folded("a"), { type: "remove", id: "a" }))).toEqual(["a"]);
  });

  it("counts a chat once, however often it finishes", () => {
    expect(ticks(run(...folded("a"), { type: "notify", notice: done("a"), quiet: true }))).toEqual(["a"]);
  });

  it("goes when the core's full list says the chat moved on, when you open it, and when you look", () => {
    expect(ticks(run(...folded("a"), { type: "sync", sessions: [session("a", "working")] }))).toEqual([]);
    expect(ticks(run(...folded("a", "b"), { type: "open", id: "a", at: 2 }))).toEqual(["b"]);
    expect(ticks(run(...folded("a", "b"), { type: "seen" }))).toEqual([]);
  });

  it("stays while the chat works without a word from you", () => {
    const alone = (id: string): Action => ({ type: "upsert", session: { ...session(id, "working"), unprompted: true } });
    expect(ticks(run(...folded("a"), alone("a")))).toEqual(["a"]);
    expect(ticks(run(...folded("a"), { type: "sync", sessions: [{ ...session("a", "working"), unprompted: true }] }))).toEqual(["a"]);
    expect(ticks(run(...folded("a"), alone("a"), set("a", "working")))).toEqual([]);
  });

  it("goes with a chat you clear away, and only with it", () => {
    const s = run(...folded("a", "b"), { type: "clear", id: "a" });
    expect([ticks(s), s.sessions.map((x) => x.id)]).toEqual([["b"], ["b"]]);
  });

  it("drops a folded request once it's answered somewhere else", () => {
    const ask: Notice = { ...done("a"), kind: "approval" };
    const waiting: Action[] = [set("a", "needs-you"), { type: "notify", notice: ask }, { type: "fold" }];
    expect(ticks(run(...waiting))).toEqual(["a"]);
    expect(ticks(run(...waiting, set("a", "working")))).toEqual([]);
  });
});

describe("a card you haven't answered", () => {
  const alone = (id: string, status: Status = "working"): Action => ({ type: "upsert", session: { ...session(id, status), unprompted: true } });
  const cards = (s: State) => s.notices.map((n) => n.sessionId);
  const shown = (id: string): Action[] => [set(id, "done"), { type: "notify", notice: done(id) }];
  const asking = (id: string, kind: Notice["kind"] = "done"): Action[] => [
    set(id, kind === "done" ? "done" : "needs-you"),
    { type: "notify", notice: { ...done(id), kind, question: { text: "Commit and push?", options: ["Yes", "No"] } } },
  ];

  it("stays through another session's message, and goes when you write", () => {
    expect(cards(run(...shown("a"), alone("a")))).toEqual(["a"]);
    expect(cards(run(...shown("a"), alone("a"), set("a", "working")))).toEqual([]);
    expect(cards(run(...shown("a"), set("a", "working")))).toEqual([]);
  });

  it("gives way to the chat's next finish", () => {
    const next: Notice = { ...done("a"), id: "n2", text: "Finished again" };
    const s = run(...shown("a"), alone("a"), set("a", "done"), { type: "notify", notice: next });
    expect(s.notices.map((n) => n.text)).toEqual(["Finished again"]);
  });

  it("keeps a question until you reply or open the chat", () => {
    for (const kind of ["done", "approval"] as const) {
      expect(cards(run(...asking("a", kind), alone("a")))).toEqual(["a"]);
      expect(cards(run(...asking("a", kind), set("a", "idle")))).toEqual(["a"]);
      expect(cards(run(...asking("a", kind), { type: "remove", id: "a" }))).toEqual(["a"]);
      expect(cards(run(...asking("a", kind), { type: "remove", id: "a" }, alone("a")))).toEqual(["a"]);
      expect(cards(run(...asking("a", kind), set("a", "working")))).toEqual([]);
      expect(cards(run(...asking("a", kind), { type: "open", id: "a", at: 2 }))).toEqual([]);
      // Folded into the check, the same.
      expect(ticks(run(...asking("a", kind), { type: "fold" }, alone("a")))).toEqual(["a"]);
      expect(ticks(run(...asking("a", kind), { type: "fold" }, { type: "remove", id: "a" }))).toEqual(["a"]);
      expect(ticks(run(...asking("a", kind), { type: "fold" }, set("a", "working")))).toEqual([]);
    }
  });

  it("still drops a permission when it's settled", () => {
    const request: Action[] = [set("a", "needs-you"), { type: "notify", notice: { ...done("a"), kind: "approval" } }];
    expect(cards(run(...request, alone("a")))).toEqual([]);
    expect(cards(run(...request, { type: "remove", id: "a" }))).toEqual([]);
  });
});
