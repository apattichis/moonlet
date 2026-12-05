import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { mark } from "../brand";
import { isTauri } from "../live";
import type { Prefs } from "../prefs";
import { renderPng } from "./exportImage";
import { medalSvg } from "./medalArt";
import { bonusStars } from "./challenge";
import { builderStyle, medals, rank, TIER_NAMES, type Medal } from "./medals";
import { comparison, dateKey, planValue, totals, type Day, type Days } from "./model";
import type { Hub } from "./useHub";
import { dayMonth, tokens } from "../format";
import { Html, Icon } from "./ui";
import { esc, f2, icon, moonPhase, orb, stars } from "./viz";

type Fmt = "story" | "post" | "wide";
type Look = "midnight" | "daybreak";
type When = "today" | "week" | "month";
type Stat = "tokens" | "tasks" | "value" | "streak" | "rank";
type Show = Record<Stat, boolean>;
type MedalStat = "best" | "style" | "orbit" | "rank";
type MedalShow = Record<MedalStat, boolean>;
const MEDAL_STAT_NAMES: Record<MedalStat, string> = { best: "Your best", style: "Builder style", orbit: "Orbit rank", rank: "Percentile" };

interface MedalInfo {
  style: { name: string; about: string };
  orbit: string;
  rank?: string;
}

function medalInfo(days: Days, prefs: Prefs): MedalInfo {
  const streak = days.streakInfo();
  const cmp = comparison(days);
  return { style: builderStyle(days, streak), orbit: rank(medals(days, prefs, streak), bonusStars(days)).name, rank: cmp && cmp.topPct <= 50 ? `Top ${cmp.topPct}% of Claude Code developers` : undefined };
}

/** A medal card: the medal large, what it's for, and the bits you choose to add. */
function medalCard(fmt: Fmt, look: Look, m: Medal, info: MedalInfo, show: MedalShow) {
  const size = { story: 184, post: 124, wide: 168 }[fmt];
  const earned = m.tiers[m.level - 1]?.earned;
  const tier = m.hidden ? "Hidden medal" : `${TIER_NAMES[m.level - 1]} medal`;
  const pills = [show.orbit && `<span class="cd-pill">${icon("i-orbit", 14)}${esc(info.orbit)}</span>`, show.rank && info.rank && `<span class="cd-pill">${icon("i-crown", 14)}${esc(info.rank)}</span>`].filter(Boolean).join("");
  return `<div class="card f-${fmt} ${look} mcard">${look === "midnight" ? stars(fmt === "wide" ? 16 : 24, fmt === "story" ? 46 : 80) : ""}
    <div class="cd-top"><span class="cd-mark">${mark(14)}moonlet</span><span>${earned ? esc(dayMonth(earned, true)) : ""}</span></div>
    <div class="mcd-art">${medalSvg(m, size)}</div>
    <div class="mcd-body"><div class="cd-k">${esc(tier)}</div><div class="mcd-n">${esc(m.name)}</div>
      <div class="cd-s">${esc(show.best && m.best ? m.best : m.tiers[m.level - 1]?.label ?? "")}</div>
      ${show.style ? `<div class="mcd-style"><b>${esc(info.style.name)}</b><span>${esc(info.style.about)}</span></div>` : ""}</div>
    ${pills ? `<div class="mcd-pills">${pills}</div>` : ""}</div>`;
}

/** Drawn at a third of the posted size (a half for Wide); exported at full size. */
const SIZES: Record<Fmt, [number, number, number]> = { story: [360, 640, 3], post: [360, 450, 3], wide: [600, 315, 2] };
const STAT_NAMES: Record<Stat, string> = { tokens: "Tokens", tasks: "Tasks", value: "Plan value", streak: "Streak", rank: "Rank" };

interface Period {
  word: string;
  title: string;
  range: string;
  hours: string;
  tokens: string;
  tasks: string;
  value?: string;
  streak: number;
  /** The last seven days, oldest first. */
  moons: number[];
  rank?: string;
}

const short = (n: number) => (n >= 10 ? Math.round(n).toLocaleString("en-GB") : n.toFixed(1));

function periods(days: Days, prefs: Prefs): Record<When, Period> {
  const now = new Date();
  const value = planValue(days, prefs);
  const cmp = comparison(days);
  const shared = {
    value: value.price > 0 ? `${(value.value / value.price).toFixed(1)}×` : undefined,
    streak: days.streak(),
    moons: days.last(7).map((d) => d.hours),
    rank: cmp && cmp.topPct <= 50 ? `Top ${cmp.topPct}% of Claude Code developers` : undefined,
  };
  const make = (word: string, title: string, range: string, list: Day[]): Period => {
    const t = totals(list);
    return { word, title, range, hours: short(t.hours), tokens: tokens(t.output), tasks: Math.round(t.tasks).toLocaleString("en-GB"), ...shared };
  };
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - 6);
  return {
    today: make("day", "My day in orbit", now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" }), days.last(1)),
    week: make("week", "My week in orbit", `${dayMonth(weekStart, true)} to ${dayMonth(now, true)}`, days.last(7)),
    month: make("month", `My ${now.toLocaleDateString("en-GB", { month: "long" })} in orbit`, `1 to ${dayMonth(now, true)}`, days.month()),
  };
}

/** A share card: Story 1080 × 1920, Post 1080 × 1350, Wide 1200 × 630. */
function card(fmt: Fmt, look: Look, d: Period, show: Show) {
  const stats = ([["tokens", d.tokens, "tokens"], ["tasks", d.tasks, "tasks finished"], ["value", d.value, "plan value"]] as const).filter(([k, v]) => show[k] && v !== undefined);
  const os = { story: 156, post: 88, wide: 140 }[fmt];
  const moons = (size: number) => `<div class="cd-moons">${d.moons.map((h, i) => moonPhase(h, 6 - i, size, true)).join("")}</div><div class="cd-ml">${d.streak}-day streak</div>`;
  const withStreak = show.streak && d.streak > 0;
  return `<div class="card f-${fmt} ${look}">${look === "midnight" ? stars(fmt === "wide" ? 16 : 24, fmt === "story" ? 46 : 80) : ""}
    <div class="cd-top"><span class="cd-mark">${mark(14)}moonlet</span><span>${esc(d.range)}</span></div>
    <div class="cd-orb"><span class="halo"></span>${orb(os, { theme: look === "daybreak" ? "light" : "dark" })}</div>
    <div class="cd-body"><div class="cd-k">${esc(d.title)}</div><div class="cd-h">${esc(d.hours)}<span class="cd-u">hours</span></div><div class="cd-s">of work by my agents</div>
      ${stats.length ? `<div class="cd-stats n${stats.length}" style="grid-template-columns:repeat(${stats.length},minmax(0,1fr))">${stats.map(([, v, l]) => `<div><div class="cd-v">${esc(v!)}</div><div class="cd-l">${l}</div></div>`).join("")}</div>` : ""}
      ${withStreak && fmt !== "wide" ? moons(fmt === "story" ? 26 : 24) : ""}</div>
    ${withStreak && fmt === "wide" ? `<div class="cd-wm">${moons(20)}</div>` : ""}
    ${show.rank && d.rank ? `<div class="cd-pill">${icon("i-crown", 14)}${esc(d.rank)}</div>` : ""}</div>`;
}

export function ShareStudio({ hub, prefs, dark, medal, onClose }: { hub: Hub; prefs: Prefs; dark: boolean; medal?: Medal; onClose: () => void }) {
  const all = useMemo(() => periods(hub.days, prefs), [hub.days, prefs]);
  const [when, setWhen] = useState<When>("week");
  const [fmt, setFmt] = useState<Fmt>("story");
  const [look, setLook] = useState<Look>(dark ? "midnight" : "daybreak");
  const [show, setShow] = useState<Show>(() => ({ tokens: true, tasks: true, value: false, streak: true, rank: !!all.week.rank }));
  const info = useMemo(() => medalInfo(hub.days, prefs), [hub.days, prefs]);
  const [medalShow, setMedalShow] = useState<MedalShow>(() => ({ best: true, style: true, orbit: true, rank: !!info.rank }));
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const d = all[when];
  const [w, h, scale] = SIZES[fmt], s = Math.min(332 / w, 592 / h);
  const html = useMemo(() => (medal ? medalCard(fmt, look, medal, info, medalShow) : card(fmt, look, d, show)), [fmt, look, d, show, medal, info, medalShow]);
  const missing: Partial<Record<Stat, string>> = {
    value: d.value ? undefined : "Add your plan on the Agents page first",
    rank: d.rank ? undefined : "Shows once you're in the top half of Claude Code developers",
    streak: d.streak ? undefined : "Starts with your first active day",
  };

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const close = useCallback(() => {
    setClosing(true);
    setTimeout(() => onCloseRef.current(), 180);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const name = medal ? `moonlet-${medal.id}-${fmt}-${dateKey(new Date())}.png` : `moonlet-${d.word}-${fmt}-${dateKey(new Date())}.png`;
  const png = () => renderPng(html, w, h, scale);
  const copy = async () => {
    setBusy(true);
    try {
      // The promise keeps the click's permission to write while the picture renders.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png() })]);
      setNote({ ok: true, text: "Copied. Paste it into a post or a message." });
    } catch (e) {
      setNote({ ok: false, text: `Couldn't copy the image: ${e instanceof Error ? e.message : e}` });
    }
    setBusy(false);
  };
  const save = async () => {
    setBusy(true);
    try {
      const blob = await png();
      if (isTauri) {
        const path = await invoke<string>("save_image", new Uint8Array(await blob.arrayBuffer()), { headers: { "x-name": name } });
        setNote({ ok: true, text: `Saved to ${path}` });
      } else {
        const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
        a.click();
        URL.revokeObjectURL(a.href);
        setNote({ ok: true, text: `Saved ${name}` });
      }
    } catch (e) {
      setNote({ ok: false, text: `Couldn't save the image: ${e instanceof Error ? e.message : e}` });
    }
    setBusy(false);
  };

  const opt = <T extends string>(value: T, current: T, set: (v: T) => void, cls: string, children: ReactNode) => (
    <button key={value} className={`${cls}${value === current ? " on" : ""}`} onClick={() => set(value)}>
      {children}
    </button>
  );

  return (
    <>
      <div className={`scrim${closing ? " out" : ""}`} onClick={close} />
      <div className={`sheet${closing ? " out" : ""}`} role="dialog" aria-label="Share">
        <div className="stage">
          <div className="stage-box">
            <div className="pv" key={`${fmt}-${look}-${when}`} style={{ width: f2(w * s) + "px", height: f2(h * s) + "px", borderRadius: f2(28 * s) + "px" }}>
              <Html html={html} style={{ width: w, height: h, transform: `scale(${s.toFixed(4)})`, transformOrigin: "0 0" }} />
            </div>
          </div>
        </div>
        <div className="ctl">
          <button className="x" aria-label="Close" onClick={close}><Icon id="i-x" size={14} /></button>
          <h2 className="ctl-h">{medal ? `Share ${medal.name}` : `Share your ${d.word}`}</h2>
          <p className="ctl-p">Made on your computer. Nothing is uploaded until you post it.</p>
          {!medal && (
            <div className="grp">
              <div className="grp-l">Period</div>
              <div className="seg">{(["today", "week", "month"] as const).map((v) => opt(v, when, setWhen, "", v === "today" ? "Today" : v === "week" ? "This week" : "This month"))}</div>
            </div>
          )}
          <div className="grp">
            <div className="grp-l">Format</div>
            <div className="fmts">
              {opt("story", fmt, setFmt, "fmt", <><i style={{ width: 14, height: 24 }} />Story</>)}
              {opt("post", fmt, setFmt, "fmt", <><i style={{ width: 19, height: 24 }} />Post</>)}
              {opt("wide", fmt, setFmt, "fmt", <><i style={{ width: 30, height: 16 }} />X</>)}
            </div>
          </div>
          <div className="grp">
            <div className="grp-l">Look</div>
            <div className="looks">
              {opt("midnight", look, setLook, "look", <><i className="sw-m" />Midnight</>)}
              {opt("daybreak", look, setLook, "look", <><i className="sw-d" />Daybreak</>)}
            </div>
          </div>
          <div className="grp">
            <div className="grp-l">Show</div>
            <div className="chips">
              {medal && (Object.keys(medalShow) as MedalStat[]).map((k) => {
                const off = k === "rank" && !info.rank ? "Shows once you're in the top half of Claude Code developers" : k === "best" && !medal.best ? "Nothing to show yet" : undefined;
                return (
                  <button key={k} className={`chip${medalShow[k] && !off ? " on" : ""}`} disabled={!!off} title={off} onClick={() => setMedalShow((v) => ({ ...v, [k]: !v[k] }))}>
                    {MEDAL_STAT_NAMES[k]}
                  </button>
                );
              })}
              {!medal && (Object.keys(show) as Stat[]).map((k) => (
                <button key={k} className={`chip${show[k] && !missing[k] ? " on" : ""}`} disabled={!!missing[k]} title={missing[k]} onClick={() => setShow((v) => ({ ...v, [k]: !v[k] }))}>
                  {STAT_NAMES[k]}
                </button>
              ))}
            </div>
          </div>
          <div className="ctl-b">
            {note && <p className={`ctl-note${note.ok ? "" : " bad"}`}>{note.text}</p>}
            <button className="btn solid" disabled={busy} onClick={() => void copy()}>Copy image</button>
            <button className="btn ghost" disabled={busy} onClick={() => void save()}>Save image</button>
          </div>
        </div>
      </div>
    </>
  );
}
