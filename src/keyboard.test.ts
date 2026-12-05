import { describe, expect, it } from "vitest";
import { answeredIn, firstChat, hereNow, letGo, neighbour, NO_HOLD, tapped } from "./keyboard";
import type { Session, Status } from "./types";

const chat = (id: string, status: Status, since: number, question?: boolean) => ({ id, agent: "claude", project: id, branch: "", status, summary: "", seed: 0, since, ...(question ? { question: { text: "?" } } : {}) }) as unknown as Session;

describe("letting go of Alt", () => {
  it("opens the chat you're on, after one tap or many", () => {
    expect(letGo(tapped(NO_HOLD))).toBe("open");
    expect(letGo(tapped(tapped(NO_HOLD)))).toBe("open");
  });

  it("goes back after an answer, and never opens a chat", () => {
    expect(letGo(answeredIn(tapped(NO_HOLD)))).toBe("close");
    expect(letGo(answeredIn(NO_HOLD))).toBe("close");
  });

  it("opens again once you move on from an answer", () => {
    expect(letGo(tapped(answeredIn(tapped(NO_HOLD))))).toBe("open");
  });

  it("does nothing with nothing pressed", () => {
    expect(letGo(NO_HOLD)).toBe("nothing");
  });
});

describe("clearing a chat with a key", () => {
  it("goes to the next one, or the one before at the end", () => {
    expect(neighbour([false, true, false], 1)).toBe(2);
    expect(neighbour([false, false, true], 2)).toBe(1);
  });

  it("skips those that are still leaving, however fast you are", () => {
    expect(neighbour([true, true, true, false], 1)).toBe(3);
    expect(neighbour([false, true, true, true], 2)).toBe(0);
  });

  it("has nowhere to go when it was the last", () => {
    expect(neighbour([true], 0)).toBe(-1);
    expect(neighbour([true, true], 1)).toBe(-1);
  });
});

describe("where a tap goes", () => {
  it("to the chat that has waited longest for you", () => {
    expect(firstChat([chat("a", "working", 50), chat("b", "needs-you", 40), chat("c", "needs-you", 10), chat("d", "done", 60)], {})).toBe("c");
  });

  it("a question a turn ended on counts as needing you", () => {
    expect(firstChat([chat("a", "done", 90), chat("b", "idle", 40, true)], {})).toBe("b");
  });

  it("then to one that finished, newest first", () => {
    expect(firstChat([chat("a", "working", 50), chat("b", "done", 40), chat("c", "done", 45)], {})).toBe("c");
  });

  it("then to another chat than the one you're in, as Alt+Tab does", () => {
    const two = [chat("a", "working", 50), chat("b", "working", 40)];
    expect(hereNow(two, {})).toBe("a");
    expect(firstChat(two, {})).toBe("b");
    expect(firstChat(two, { b: 60 })).toBe("a");
  });

  it("not again to one you opened after it asked, when there's another", () => {
    const two = [chat("a", "needs-you", 10), chat("b", "working", 5)];
    expect(firstChat(two, { a: 20 })).toBe("b");
    // It has asked again since.
    expect(firstChat([chat("a", "needs-you", 30), chat("b", "working", 5)], { a: 20 })).toBe("a");
  });

  it("to the only one there is, and nowhere with none", () => {
    expect(firstChat([chat("a", "working", 50)], { a: 60 })).toBe("a");
    expect(firstChat([], {})).toBeUndefined();
  });
});
