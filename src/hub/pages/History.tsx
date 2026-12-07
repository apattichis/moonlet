import { useMemo, useState } from "react";
import { averages, byHour, nightShare, totals } from "../model";
import type { Hub } from "../useHub";
import { dayMonth } from "../../format";
import { Seg, useDraw } from "../ui";
import { Flight } from "../Flight";
import { Heading, Jump } from "../sections";
import { Sky } from "../Sky";
import { AGENT_NAMES, AGENT_ORDER } from "../../types";
import { hm, hourName, hoursChart, weekChart } from "../viz";
import { WrappedBanner } from "../wrapped/Banner";

type Range = "week" | "month" | "all";
const PARTS = [
  ["flight", "Your flight"],
  ["days", "Days"],
  ["week", "This week"],
  ["hours", "Hours"],
] as const;
const times = (x: number) => `${x.toFixed(1)}x`;
const weekday = (d: Date, i: number) => (i === 6 ? "Today" : d.toLocaleDateString("en-GB", { weekday: "short" }));

export function History({ hub, onWrapped }: { hub: Hub; onWrapped: () => void }) {
  const { days } = hub;
  const [range, setRange] = useState<Range>("all");
  const first = days.first?.date;
  const list = useMemo(() => (range === "week" ? days.last(7) : range === "month" ? days.month() : days.all), [range, days]);

  const active = days.all.filter((d) => d.active).length;
  const longest = useMemo(() => days.longestStreak(), [days]);
  const t = totals(list);
  const hours = byHour(list);
  const busiest = hours.indexOf(Math.max(...hours));
  const night = nightShare(hours);
  const hoursRef = useDraw((el) => (t.hours > 0 ? hoursChart(el, hours) : (el.innerHTML = "")), hours.join());

  // This week, whatever the range: the agents that worked, stacked inner orbit first.
  const week = days.last(7);
  const today = days.ago(0);
  const avg = averages(days);
  const weekHours = week.reduce((a, d) => a + d.hours, 0);
  const weekAgents = AGENT_ORDER.filter((a) => week.some((d) => d.byAgent[a] > 0));
  const weekSeries = weekAgents.map((a) => ({ name: AGENT_NAMES[a], color: `var(--${a})`, values: week.map((d) => d.byAgent[a]) }));
  const weekRef = useDraw((el, first) => weekChart(el, week.map((d, i) => weekday(d.date, i)), weekSeries, first), JSON.stringify(weekSeries.map((x) => x.values)));

  return (
    <>
      <div className="p-head">
        <div>
          <h1 className="h1">History</h1>
          <p className="lead">{first ? `Everything your agents have done with you since ${dayMonth(first)}.` : "Your agents' work, day by day, from the moment they're connected."}</p>
        </div>
      </div>
      <Jump parts={PARTS} />
      <div className="bento jumpy">
        <WrappedBanner where="history" onOpen={onWrapped} />
        <Heading id="flight" title="Your flight" about="One hour of agent work is one hour of flight.">
          <Seg className="sm" value={range} onChange={setRange} options={[["week", "Week"], ["month", "Month"], ["all", "All time"]]} />
        </Heading>
        <Flight days={days} list={list} range={range} />

        <Heading id="days" title="Days" about="Every day you work lights a star. More hours, brighter star." />
        <section className="tile s6">
          <div className="sec-t" style={{ marginBottom: 16 }}>
            <span className="t-lbl">Your sky</span>
            <span className="t-lbl">
              {active} active {active === 1 ? "day" : "days"}, longest streak {longest} {longest === 1 ? "day" : "days"}
            </span>
          </div>
          <Sky days={days} />
        </section>

        <Heading id="week" title="This week" about="Hours your agents worked each day." />
        <section className="tile s6">
          <div className="sec-t" style={{ margin: 0 }}>
            <span className="t-lbl">Agent time</span>
            <div className="legend">
              {weekSeries.map((x) => (
                <span key={x.name}><i style={{ background: x.color }} />{x.name}</span>
              ))}
            </div>
          </div>
          <div className="wk-stats">
            <div>
              <div className="num t-big">{weekHours < 10 ? hm(weekHours) : `${Math.round(weekHours)}h`}</div>
              <div className="t-sub">{avg.week ? <><b>{times(weekHours / avg.week)}</b> your usual week</> : "Your first week with Moonlet"}</div>
            </div>
            <div>
              <div className="num t-big">{hm(today.hours)}</div>
              <div className="t-sub">{avg.day && today.hours >= avg.day * 0.05 ? <>today, <b>{times(today.hours / avg.day)}</b> your average</> : "today so far"}</div>
            </div>
          </div>
          <div className="foot">
            <div className="chart" ref={weekRef} />
          </div>
        </section>
        <section className="tile s6" id="sec-hours">
          <div className="t-lbl">When your agents work</div>
          {t.hours > 0 ? (
            <>
              <div className="num t-big">{hourName(busiest)}</div>
              <div className="t-sub">is your busiest hour{night !== undefined && `; ${Math.round(night * 100)}% of the work happens after 9pm`}</div>
            </>
          ) : (
            <p className="t-empty">Your busiest hours, once your agents have worked a little.</p>
          )}
          <div className="foot">
            <div className="chart" ref={hoursRef} />
          </div>
        </section>
      </div>
    </>
  );
}
