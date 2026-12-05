import "./sky.css";
import { useMemo, type CSSProperties } from "react";
import { dateKey, daysAgo, type Day, type Days } from "./model";
import { hm } from "./viz";

/**
 * Your days as a night sky: every day with work lights a star, bigger and brighter the more there is. A day off is a
 * dot; one a freeze covered is a ring.
 */

/** Hours that take a star to the next size. */
const HEATS = [1 / 60, 1, 2.5, 4, 6] as const;
export const heat = (hours: number) => HEATS.filter((h) => hours >= h).length;

/** Weeks shown: as many as your history needs, so a young sky isn't mostly empty. */
export const weeksFor = (first: Date | undefined, now = new Date()) => Math.max(12, Math.min(26, first ? Math.ceil((now.getTime() - first.getTime()) / (7 * 86_400_000)) + 2 : 12));

interface Cell {
  key: string;
  day?: Day;
  ahead: boolean;
  today: boolean;
}

export function Sky({ days }: { days: Days }) {
  const weeks = weeksFor(days.first?.date);
  const frozen = useMemo(() => days.streakInfo().frozen, [days]);
  const columns = useMemo(() => {
    const todayAt = (weeks - 1) * 7 + ((new Date().getDay() + 6) % 7);
    return Array.from({ length: weeks }, (_, w) =>
      Array.from({ length: 7 }, (_, d): Cell => {
        const ago = todayAt - (w * 7 + d);
        return ago < 0 ? { key: `n${-ago}`, ahead: true, today: false } : { key: dateKey(daysAgo(ago)), day: days.ago(ago), ahead: false, today: ago === 0 };
      }),
    );
  }, [days, weeks]);
  // A month is named over its first week.
  const month = (w: number) => {
    const d = columns[w].find((c) => c.day)?.day?.date;
    const before = w > 0 ? columns[w - 1].find((c) => c.day)?.day?.date : undefined;
    return d && (!before || before.getMonth() !== d.getMonth()) ? d.toLocaleDateString("en-GB", { month: "short" }) : "";
  };
  let lit = 0;
  return (
    <div className="sky">
      <div className="sky-g" style={{ "--weeks": weeks } as CSSProperties}>
        <div className="sky-d">
          <span />
          {["Mon", "", "Wed", "", "Fri", "", "Sun"].map((d, i) => (
            <span key={i}>{d}</span>
          ))}
        </div>
        {columns.map((col, w) => (
          <div className="sky-w" key={w}>
            <span>{month(w)}</span>
            {col.map((c) => {
              const h = c.day ? heat(c.day.hours) : 0;
              const ice = !h && frozen.has(c.key);
              const when = c.day?.date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" });
              const tasks = c.day?.tasks ?? 0;
              const what = h ? `${hm(c.day!.hours)} of agent work${tasks ? `, ${tasks} ${tasks === 1 ? "task" : "tasks"}` : ""}` : ice ? "A day off, covered by a freeze" : c.today ? "Nothing yet today" : "No work";
              return (
                <span key={c.key} className={`st-cell${c.today ? " today" : ""}`} data-tip={c.ahead ? undefined : `<b>${when}</b><br><span class='t3'>${what}</span>`}>
                  {h > 0 ? <Star heat={h} delay={Math.min(1100, lit++ * 26)} /> : <i className={ice ? "ice" : c.ahead ? "ahead" : "off"} />}
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <div className="sky-k">
        <em>
          <span className="st-cell">
            <i />
          </span>
          Day off
        </em>
        {frozen.size > 0 && (
          <em>
            <span className="st-cell">
              <i className="ice" />
            </span>
            Saved by a freeze
          </em>
        )}
        <span>Fewer hours</span>
        {[1, 2, 3, 4, 5].map((h) => (
          <span className="st-cell" key={h}>
            <Star heat={h} />
          </span>
        ))}
        <span>More hours</span>
      </div>
    </div>
  );
}

function Star({ heat: h, delay }: { heat: number; delay?: number }) {
  return (
    <span className={`star h${h}${delay === undefined ? " still" : ""}`} style={delay === undefined ? undefined : ({ "--d": `${delay}ms` } as CSSProperties)}>
      <b />
    </span>
  );
}
