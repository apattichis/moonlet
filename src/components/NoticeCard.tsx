import type { MouseEvent } from "react";
import { mark } from "../brand";
import { MASCOT } from "../mascot";
import { ago, dur, waiting } from "../format";
import { isLong, isLongName, optionsLine, whereToAnswer } from "../asks";
import type { AgentId, Ask, Notice } from "../types";
import { AgentMark } from "./AgentMark";
import { Tip } from "./Tip";

interface ActionsProps {
  agent: AgentId;
  /** False when the agent asks in its own window (approvals are off, or the wait here ran out). */
  canAnswer?: boolean;
  /** Not a yes or no: you answer it in the chat. */
  ask?: Ask;
  onDeny: () => void;
  onApprove: () => void;
}

/** Approve and Deny, or where to answer instead. Both take the same height, so cards never jump. */
export function Actions({ agent, canAnswer, ask, onDeny, onApprove }: ActionsProps) {
  const stop = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  if (canAnswer === false || ask) {
    return (
      <div className="actions">
        <span className={`elsewhere${ask ? " ask" : ""}`}>{whereToAnswer(agent, ask)}</span>
      </div>
    );
  }
  return (
    <div className="actions">
      <button className="btn ghost" onClick={stop(onDeny)}>
        Deny
      </button>
      <button className="btn solid" onClick={stop(onApprove)}>
        Approve
      </button>
    </div>
  );
}

/** A question (or plan): one line, or two for a long one, with what you can pick under it. */
export function AskLines({ text, options }: { text: string; options?: string[] }) {
  const picks = optionsLine(options);
  return (
    <>
      <Tip className={`c-ask${isLong(text, "question") ? " two" : ""}`} text={text} whenCut>
        {text}
      </Tip>
      {picks && (
        <Tip className="c-picks" text={picks} whenCut>
          {picks}
        </Tip>
      )}
    </>
  );
}

/**
 * One line of body text, plus the exact command for approvals. When a command
 * is shown, the short lead-in stays whole and the command truncates. A question
 * (or plan) may take two lines, with what you can pick under it.
 */
export function BodyLine({ text, request, ask, options }: { text: string; request?: string; ask?: Ask; options?: string[] }) {
  if (ask) return <AskLines text={text} options={options} />;
  return (
    <div className="c-body">
      <span className={`c-text${request ? " is-lead" : ""}`}>{text}</span>
      {request && (
        <Tip className="chip" text={request} whenCut>
          {request}
        </Tip>
      )}
    </div>
  );
}

/** A quick reply finished in seconds; how long it took says nothing. */
const REAL_WORK_MS = 10_000;

interface NoticeCardProps {
  notice: Notice;
  now: number;
  behind: boolean;
  /** Front card only: shows the fold countdown. Changing the key restarts it. */
  countdown?: { key: string; ms: number };
  onOpen: (sessionId: string) => void;
  onAnswer: (sessionId: string, requestId: number | undefined, allow: boolean) => void;
}

export function NoticeCard({ notice: n, now, behind, countdown, onOpen, onAnswer }: NoticeCardProps) {
  const approval = n.kind === "approval";
  const nudge = n.kind === "nudge";
  const question = n.kind === "done" ? n.question : undefined;
  return (
    <div
      className={`card${behind ? " behind" : ""}${nudge ? (n.mood ? " nudge" : " nudge plain") : ""}`}
      data-agent={nudge ? "moonlet" : n.agent}
      onClick={() => onOpen(n.sessionId)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && onOpen(n.sessionId)}
      role="button"
      tabIndex={behind ? -1 : 0}
    >
      {countdown && !behind && (
        <span key={countdown.key} className="countdown" aria-hidden="true">
          <i style={{ animationDuration: `${countdown.ms}ms` }} />
        </span>
      )}
      <div className="card-inner" aria-hidden={behind}>
        {/* A moment card is brought by the moonlet: it glides in with its eyes closed and opens them on the mood. */}
        {nudge && n.mood && (
          <span className="mascot" aria-hidden="true">
            {/* Three layers, so nothing fights: the glide in, its body language for the mood, its eyes opening. */}
            <span className="m-body" data-mood={n.mood}>
              {n.mood !== "sleepy" && <img className="m-shut" src={MASCOT.sleepy} alt="" draggable={false} />}
              <img className={n.mood !== "sleepy" ? "m-open" : ""} src={MASCOT[n.mood]} alt="" draggable={false} />
            </span>
          </span>
        )}
        <div className={`c-top${isLongName(n) ? " two" : ""}`}>
          {/* Moonlet's own news without a moment (an update ready) carries its mark, not the mascot. */}
          {nudge && !n.mood && <span className="mark moonlet-mark" dangerouslySetInnerHTML={{ __html: mark(14) }} />}
          {!nudge && <AgentMark agent={n.agent} />}
          <Tip className="c-proj" text={n.project} whenCut>
            {n.project}
          </Tip>
          {!nudge && <span className={`c-time${approval ? " wait" : ""}`}>{approval ? waiting(now - n.at) : question || !n.ranMs || n.ranMs < REAL_WORK_MS ? ago(now - n.at) : `took ${dur(n.ranMs)}`}</span>}
        </div>
        {/* The question is what the card is for; the start of the last message under its name only gets in the way. */}
        {!question && <BodyLine text={n.text} request={n.request} ask={n.ask} options={n.options} />}
        {question && (
          <>
            <AskLines text={question.text} options={question.options} />
            <Actions agent={n.agent} canAnswer={false} ask="question" onDeny={() => {}} onApprove={() => {}} />
          </>
        )}
        {approval && (
          <Actions agent={n.agent} canAnswer={n.canAnswer} ask={n.ask} onDeny={() => onAnswer(n.sessionId, n.requestId, false)} onApprove={() => onAnswer(n.sessionId, n.requestId, true)} />
        )}
      </div>
    </div>
  );
}
