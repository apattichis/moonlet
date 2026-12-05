import { invoke } from "@tauri-apps/api/core";
import type { MouseEvent } from "react";
import { optionsLine, whereToAnswer } from "../asks";
import { isTauri, type CoreSession } from "../live";
import { AGENT_NAMES, type Status } from "../types";
import { chatName, chatPlace, contextLine, duration, helpersLine, nowLine } from "../format";
import { LOGO } from "./viz";

const ORDER: Record<Status, number> = { "needs-you": 0, working: 1, done: 2, idle: 3 };
const DOT: Record<Status, string> = { "needs-you": "amber", working: "", done: "done", idle: "idle" };

interface Props {
  sessions: CoreSession[];
  now: number;
  /** Agent logos next to project names (off on a single agent's panel). */
  logos?: boolean;
  /** What each session is doing, next to its time. */
  detail?: boolean;
  max?: number;
  empty: string;
}

/** Sessions, the ones waiting for you first. A request can be answered right here when its agent allows it. */
export function LiveList({ sessions, now, logos = true, detail = false, max = 4, empty }: Props) {
  if (!sessions.length) return <p className="t-empty">{empty}</p>;
  const rank = (s: CoreSession) => (s.question ? 0 : ORDER[s.status]);
  const sorted = [...sessions].sort((a, b) => rank(a) - rank(b) || b.since - a.since);
  const open = (id: string) => isTauri && void invoke("open_project", { id }).catch(() => {});
  const answer = (s: CoreSession, allow: boolean) => (e: MouseEvent) => {
    e.stopPropagation();
    if (isTauri) void invoke("answer", { id: s.id, requestId: s.requestId, allow });
  };
  return (
    <div className="live-list">
      {sorted.slice(0, max).map((s) => {
        const name = (
          <span className="lv-n">
            <span title={[chatName(s), chatPlace(s)].filter(Boolean).join("\n")}>{chatName(s)}</span>
            {logos && <img className="mono" src={LOGO[s.agent]} alt={AGENT_NAMES[s.agent]} />}
          </span>
        );
        const time = duration(now - s.since);
        // What a finished turn ended on asking you waits like a request does.
        const ask = s.status === "needs-you" ? (s.ask ? { text: s.summary, options: s.options } : null) : s.question;
        if (s.status === "needs-you" || ask) {
          return (
            <div className="lv needs" key={s.id} onClick={() => open(s.id)}>
              <span className="lv-dot amber">
                <i />
              </span>
              {name}
              <span className="lv-t">{time}</span>
              <div className="lv-req">
                {ask ? (
                  <span className="lv-q" title={ask.text}>
                    <span>{ask.text}</span>
                    {ask.options.length > 0 && <small title={optionsLine(ask.options)}>{optionsLine(ask.options)}</small>}
                  </span>
                ) : (
                  <span className="lv-ask">
                    {s.summary}
                    {s.request && <code title={s.request}>{s.request}</code>}
                  </span>
                )}
                {s.canAnswer && !ask ? (
                  <span className="lv-act">
                    <button className="btn ghost sm" onClick={answer(s, false)}>Deny</button>
                    <button className="btn sm amber" onClick={answer(s, true)}>Approve</button>
                  </span>
                ) : (
                  <span className={`lv-where${ask ? " ask" : ""}`}>{whereToAnswer(s.agent, ask ? "question" : undefined)}</span>
                )}
              </div>
            </div>
          );
        }
        return (
          <div className="lv" key={s.id} onClick={() => open(s.id)} title={nowLine(s, now)}>
            <span className={`lv-dot ${DOT[s.status]}`} />
            {name}
            {detail && s.summary ? <span className="lv-t long">{[helpersLine(s.helpers), contextLine(s), nowLine(s, now), s.step && s.status === "working" ? "" : time].filter(Boolean).join(", ")}</span> : <span className="lv-t">{time}</span>}
          </div>
        );
      })}
      {sorted.length > max && <div className="lv-more">and {sorted.length - max} more</div>}
    </div>
  );
}
