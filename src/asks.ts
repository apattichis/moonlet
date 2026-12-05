/** Requests a yes or no can't answer (a question, a plan): what their cards say. The core decides which they are (ask.rs). */
import { AGENT_NAMES, type AgentId, type Ask, type Notice, type Question } from "./types";

/** Where to answer a request that can't be answered here. */
export const whereToAnswer = (agent: AgentId, ask?: Ask) => (ask ? "Answer in the chat" : `Answer in ${AGENT_NAMES[agent]}`);

/** "Pro, Team or Both". */
export const optionsLine = (options: string[] = []) => (options.length < 2 ? options.join("") : `${options.slice(0, -1).join(", ")} or ${options.at(-1)}`);

const CARD_H = { approval: 104, done: 66, nudge: 84 } as const;
const LINE = 18;
const OPTIONS = 20;
/** About what fits on a card's one line; a longer question gets two. */
const ONE_LINE = 34;

/** About what fits beside the time on a card's top line; a longer name gets two. */
const NAME_LINE = 26;
export const isLongName = (n: Notice) => n.kind !== "nudge" && n.project.length > NAME_LINE;

export const isLong = (text: string, ask?: Ask) => !!ask && text.length > ONE_LINE;

/** This card is about the question its turn ended on, not a request that came after it. */
export const endedOn = (s: { status: string; ask: Ask | null; summary: string; question: Question | null }) =>
  !!s.question && (s.status === "done" || (s.ask === "question" && s.summary === s.question.text));

/** The question a finished card shows. `summaries` off (Settings): that there is one, without what the agent wrote. */
export const questionFor = (q: Question | null | undefined, summaries: boolean): Question | undefined =>
  q ? (summaries ? { text: q.text, options: q.options } : { text: "Has a question for you", options: [] }) : undefined;

const asking = (text: string, options: string[] = []) => (isLong(text, "question") ? LINE : 0) + (options.length ? OPTIONS : 0);
/** On a finished card, the question takes the place of what it did, with where to answer it below. */
const QUESTION = 38;

/** A card's height (px): a question gets room for its text and its options. */
export const cardHeight = (n: Notice) =>
  CARD_H[n.kind] + (isLongName(n) ? LINE : 0) + (n.kind === "approval" && n.ask ? asking(n.text, n.options) : n.kind === "done" && n.question ? QUESTION + asking(n.question.text, n.question.options) : 0);
