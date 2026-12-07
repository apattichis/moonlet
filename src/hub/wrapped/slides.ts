/**
 * Your recap's slides as HTML cards, the kind the share studio exports: what you see is the picture you post (a Story,
 * 1080 x 1920; the last card also as a Post, 1080 x 1350). Every value from your data goes through `esc`.
 *
 * Motion: every entrance runs from hidden to the card's resting state, so an exported card (animations off) is the
 * finished slide. Transforms, opacity and strokes only; a group's stagger stays under half a second so it lands as one
 * beat; strokes draw from 12 o'clock; glows stay soft.
 */
import { mark } from "../../brand";
import { MASCOT } from "../../mascot";
import { AGENT_NAMES, type AgentId, type Mood } from "../../types";
import { esc, f2, orb, stars } from "../viz";
import { APOLLO_HOURS, bigText, dollars, hourName, hoursText, longDate, NOVEL_WORDS, pct, weekday, type Facts, type PersonaId, type SlideId } from "./story";

export type Fmt = "story" | "post";
export interface Look {
  fmt: Fmt;
  /** Project names left out (a work project never gets posted by accident). */
  hideNames: boolean;
}

/** Where people find Moonlet, on the card anyone can read. */
export const SITE = "github.com/apattichis/moonlet";
const AGENT_COLOR: Record<AgentId, string> = { claude: "#E07A55", codex: "#8C98FF", cursor: "#D5D9E2" };

/** An entrance, `k` beats after the slide arrives. */
const a = (k: number, kind = "wr-a") => `${kind}" style="--d:${f2(0.2 + k * 0.28)}s`;
/** A number the slide counts up to on screen; exported, it's simply the number. */
const n = (value: number, text: string, fmt: "int" | "dec" | "usd" | "big" | "short" = "int") => `<span class="wr-n" data-to="${value}" data-fmt="${fmt}">${esc(text)}</span>`;
export const moon = (size: number, cls = "") =>
  `<svg class="wr-moon ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="url(#m-surf)"/><use href="#m-face"/><circle cx="12" cy="12" r="10.7" fill="none" stroke="rgba(255,255,255,.08)" stroke-width=".6"/></svg>`;
const mascot = (mood: Mood, cls = "") => `<img class="wr-mascot ${cls}" src="${MASCOT[mood]}" alt="" draggable="false">`;
const top = (f: Facts) => `<div class="wr-top"><span class="cd-mark">${mark(14)}moonlet</span><span>${f.year} recap</span></div>`;
const note = (text: string) => (text ? `<div class="wr-note">${esc(text)}</div>` : "");
const projectName = (name: string, i: number, look: Look) => (look.hideNames ? `Project ${"ABCDE"[i] ?? i + 1}` : name);
const shortDate = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};
/** 35,500,000 as "35.5M", 1,200,000,000 as "1.2B", 640,000 as "640,000". */
export const shortBig = (v: number) => (v >= 1e9 ? `${(Math.round(v / 1e8) / 10).toLocaleString("en-US")}B` : v >= 1e6 ? `${(Math.round(v / 1e5) / 10).toLocaleString("en-US")}M` : Math.round(v).toLocaleString("en-US"));
const estimateNote = (f: Facts) => (f.estimatedUntil ? `Hours before ${longDate(f.estimatedUntil)} are estimated from your prompts.` : "");
/** A soft glow behind the slide's hero, blooming in and then breathing. */
const bloom = (x: number, y: number, size: number, color: string) => `<i class="wr-bloom" style="left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;background:radial-gradient(closest-side,${color},transparent)"></i>`;

function frame(id: SlideId, f: Facts, body: string, extra = "") {
  return `<div class="card f-story wr wr-${id}${extra}">${stars(28, 72)}${top(f)}${body}</div>`;
}

// ------------------------------------------------------------------------------------------------------------ art

/** The year as a ring, January at the top going clockwise: a star for each day you worked, brighter for longer days,
 *  joined to the next when it came within three days. On screen the stars come out in date order: your year, drawn. */
export function skyRing(f: Facts, size: number, labels = true, drawn = true) {
  const c = size / 2, r0 = size * 0.25, r1 = size * 0.47;
  const most = Math.max(...f.sky.map((d) => d.hours), 0.01);
  const at = (day: number, hours: number) => {
    const t = (day / 365) * Math.PI * 2 - Math.PI / 2;
    const r = r0 + (r1 - r0) * Math.sqrt(hours / most);
    return [c + r * Math.cos(t), c + r * Math.sin(t)];
  };
  const when = (day: number) => (drawn ? ` style="--t:${f2(0.5 + (day / 365) * 2.4)}s"` : "");
  const pts = f.sky.map((d) => ({ ...d, p: at(d.day, d.hours) }));
  const lines = pts
    .slice(1)
    .map((d, i) => (d.day - pts[i].day <= 3 ? `<line x1="${f2(pts[i].p[0])}" y1="${f2(pts[i].p[1])}" x2="${f2(d.p[0])}" y2="${f2(d.p[1])}"/>` : ""))
    .join("");
  const bright = new Set([...pts].sort((x, y) => y.hours - x.hours).slice(0, 5).map((d) => d.date));
  const dots = pts
    .map((d) => {
      const s = 0.6 + 1.9 * Math.sqrt(d.hours / most);
      const glow = bright.has(d.date) ? `<circle cx="${f2(d.p[0])}" cy="${f2(d.p[1])}" r="${f2(s * 3.4)}" fill="url(#wr-glow)"/>` : "";
      return `<g class="wr-star"${when(d.day)}>${glow}<circle cx="${f2(d.p[0])}" cy="${f2(d.p[1])}" r="${f2(s)}" fill="#F4F1E8"/></g>`;
    })
    .join("");
  const months = labels
    ? "JFMAMJJASOND"
        .split("")
        .map((m, i) => {
          const t = ((i * 30.4 + 15) / 365) * Math.PI * 2 - Math.PI / 2, rr = r1 + size * 0.05;
          return `<text x="${f2(c + rr * Math.cos(t))}" y="${f2(c + rr * Math.sin(t) + 3)}">${m}</text>`;
        })
        .join("")
    : "";
  const ticks = Array.from({ length: 12 }, (_, i) => {
    const t = ((i * 30.4) / 365) * Math.PI * 2 - Math.PI / 2;
    return `<line x1="${f2(c + (r1 + 3) * Math.cos(t))}" y1="${f2(c + (r1 + 3) * Math.sin(t))}" x2="${f2(c + (r1 + 7) * Math.cos(t))}" y2="${f2(c + (r1 + 7) * Math.sin(t))}"/>`;
  }).join("");
  return `<svg class="wr-ring${drawn ? " drawn" : ""}" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <defs><radialGradient id="wr-glow"><stop offset="0" stop-color="#FFF1D6" stop-opacity=".6"/><stop offset="1" stop-color="#FFF1D6" stop-opacity="0"/></radialGradient></defs>
    <circle cx="${c}" cy="${c}" r="${f2(r0 - 6)}" class="wr-sky-core"/><circle cx="${c}" cy="${c}" r="${f2(r1 + 3)}" class="wr-sky-edge"/>
    <g class="wr-sky-ticks">${ticks}</g><g class="wr-sky-lines">${lines}</g>${dots}<g class="wr-sky-months">${months}</g></svg>`;
}

/** When your agents work: a bar for each hour around a clock, swept in from midnight, the busiest one lit. */
function clock(f: Facts, size: number) {
  const c = size / 2, r0 = size * 0.17, r1 = size * 0.4;
  const most = Math.max(...f.byHour, 0.01);
  const xy = (i: number, r: number) => {
    const t = (i / 24) * Math.PI * 2 - Math.PI / 2;
    return [c + r * Math.cos(t), c + r * Math.sin(t)];
  };
  const line = (i: number, r: number, extra = "") => {
    const [x0, y0] = xy(i, r0), [x1, y1] = xy(i, r);
    return `<line x1="${f2(x0)}" y1="${f2(y0)}" x2="${f2(x1)}" y2="${f2(y1)}" pathLength="1"${extra}/>`;
  };
  const len = (h: number) => r0 + 4 + (r1 - r0 - 4) * (h / most);
  const track = f.byHour.map((_, i) => line(i, r1)).join("");
  const bars = f.byHour.map((h, i) => line(i, len(h), ` class="${i === f.peakHour ? "peak" : ""}" style="--i:${i}"`)).join("");
  const label = (i: number, text: string) => {
    const [x, y] = xy(i, r1 + 16);
    return `<text x="${f2(x)}" y="${f2(y + 3.5)}">${text}</text>`;
  };
  const [px, py] = xy(f.peakHour, len(f.byHour[f.peakHour]) + 14);
  const peak = [0, 6, 12, 18].includes(f.peakHour) ? "" : `<text class="wr-clock-peak" x="${f2(px)}" y="${f2(py + 4)}">${hourName(f.peakHour)}</text>`;
  return `<svg class="wr-clock" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><g class="wr-clock-track">${track}</g><g class="wr-clock-bars">${bars}</g>${label(0, "12am")}${label(6, "6am")}${label(12, "12pm")}${label(18, "6pm")}${peak}</svg>`;
}

const TRIP = "M48 112 C 110 10, 210 4, 250 46 C 214 92, 120 140, 48 112";

/** The trip: Earth, the Moon, the path drawn between them and a ship that keeps flying it. */
function trip() {
  return `<svg class="wr-trip" width="300" height="150" viewBox="0 0 300 150" aria-hidden="true">
    <defs><radialGradient id="wr-earth" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="#A9CBFF"/><stop offset=".6" stop-color="#3D6FD0"/><stop offset="1" stop-color="#1A3478"/></radialGradient></defs>
    <path class="wr-trip-faint" d="${TRIP}" fill="none"/>
    <path class="wr-trip-path" d="${TRIP}" fill="none" pathLength="1"/>
    <circle class="wr-trip-earth" cx="44" cy="112" r="20" fill="url(#wr-earth)"/>
    <g class="wr-trip-moon" transform="translate(232 28) scale(1.5)"><circle cx="12" cy="12" r="11" fill="url(#m-surf)"/><use href="#m-face"/></g>
    <circle class="wr-trip-ship" r="3.4" fill="#FFF1D6"><animateMotion dur="5s" begin="1.6s" repeatCount="indefinite" path="${TRIP}"/></circle></svg>`;
}

/** Round trips as moons in a row: a full one per trip, the last one partly lit. */
function trips(times: number) {
  const full = Math.min(10, Math.floor(times));
  const part = full < 10 ? times - full : 0;
  const moons = Array.from({ length: full + (part >= 0.1 ? 1 : 0) }, (_, i) => {
    const lit = i < full ? 1 : part;
    return `<span class="wr-a" style="--d:${f2(1.1 + i * 0.05)}s"><svg width="18" height="18" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="url(#m-surf)" opacity="${lit < 1 ? 0.28 : 1}"/>${lit < 1 ? `<clipPath id="wr-part"><rect width="${f2(24 * lit)}" height="24"/></clipPath><circle cx="12" cy="12" r="11" fill="url(#m-surf)" clip-path="url(#wr-part)"/>` : ""}</svg></span>`;
  }).join("");
  return `<div class="wr-trips">${moons}${times > 10 ? `<b>+${Math.floor(times) - 10}</b>` : ""}</div>`;
}

/** A shelf of novels: spines of different heights in bound-book colours, two rows, one leaning at the end of each. */
function shelf(novels: number) {
  const COLORS = ["#7A2E35", "#25385F", "#2B5240", "#B3863A", "#4E2E55", "#3C4757", "#8A4B2B", "#D9CBA8", "#1F4A57", "#5C2730"];
  const rows: string[] = [];
  let k = 0;
  for (const [y, count] of [
    [62, 17],
    [142, 15],
  ] as const) {
    let x = 4;
    const books: string[] = [];
    for (let i = 0; i < count && x < 270; i++, k++) {
      const w = 11 + ((k * 7) % 6), h = 46 + ((k * 13) % 22), c = COLORS[(k * 3) % COLORS.length];
      const light = c === "#D9CBA8";
      const band = light ? "rgba(90,60,30,.5)" : "rgba(232,196,128,.62)";
      const label = k % 3 === 0 ? `<rect x="${f2(x + 2)}" y="${f2(y - h + h * 0.36)}" width="${f2(w - 4)}" height="${f2(h * 0.22)}" rx="1" fill="${light ? "rgba(90,60,30,.18)" : "rgba(255,255,255,.12)"}"/>` : "";
      books.push(
        `<g class="wr-book" style="--d:${f2(0.25 + k * 0.016)}s"><rect x="${f2(x)}" y="${f2(y - h)}" width="${w}" height="${h}" rx="1.6" fill="${c}"/>` +
          `<rect x="${f2(x)}" y="${f2(y - h)}" width="${f2(w * 0.3)}" height="${h}" rx="1.6" fill="rgba(255,255,255,.08)"/>` +
          `<rect x="${f2(x + 1)}" y="${f2(y - h + 6)}" width="${w - 2}" height="1.4" fill="${band}"/><rect x="${f2(x + 1)}" y="${f2(y - 9)}" width="${w - 2}" height="1.4" fill="${band}"/>${label}</g>`,
      );
      x += w + 1.5;
    }
    // The last one leans on its neighbours.
    const lean = COLORS[(k * 3 + 1) % COLORS.length];
    books.push(`<g class="wr-book" style="--d:${f2(0.25 + k * 0.016)}s"><rect x="${f2(x + 4)}" y="${y - 54}" width="12" height="54" rx="1.6" fill="${lean}" transform="rotate(14 ${f2(x + 4)} ${y})"/></g>`);
    rows.push(books.join("") + `<rect x="0" y="${y}" width="300" height="5" rx="1" fill="#2E241A"/><rect x="0" y="${y}" width="300" height="1" fill="rgba(255,226,170,.25)"/>`);
  }
  const tag = novels >= 1 ? `<div class="wr-shelf-tag ${a(2.4)}">${n(Math.round(novels), `×${Math.round(novels).toLocaleString("en-US")}`, "int")}<span>novels</span></div>` : "";
  return `<div class="wr-shelf">${bloom(150, 60, 260, "rgba(255,196,120,.22)")}<svg width="300" height="150" viewBox="0 0 300 150" aria-hidden="true">${rows.join("")}</svg>${tag}</div>`;
}

/** Each type's own small picture, alive on screen. */
function glyph(id: PersonaId) {
  const s = (inner: string) => `<svg class="wr-glyph" width="150" height="150" viewBox="0 0 150 150" aria-hidden="true">${inner}</svg>`;
  const ring = (r: number, o = 0.18) => `<circle cx="75" cy="75" r="${r}" fill="none" stroke="rgba(255,255,255,${o})" stroke-width="1.2"/>`;
  const dot = (x: number, y: number, r: number, fill = "#F4F1E8") => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
  const spin = (inner: string, sec: number, rev = false) => `<g class="wr-spin${rev ? " rev" : ""}" style="--sec:${sec}s">${inner}</g>`;
  switch (id) {
    case "night":
      return s(
        `<g class="wr-float"><path d="M92 34a44 44 0 1 0 24 70 36 36 0 0 1-24-70z" fill="#F4F1E8"/></g>${[
          [36, 40, 2],
          [120, 30, 1.6],
          [30, 104, 1.4],
          [128, 118, 2],
          [110, 70, 1.2],
        ]
          .map(([x, y, r], i) => `<circle class="wr-tw" style="--i:${i}" cx="${x}" cy="${y}" r="${r}" fill="#F4F1E8"/>`)
          .join("")}`,
      );
    case "early":
      return s(
        `<g class="wr-rise-sun"><circle cx="75" cy="100" r="34" fill="#FFC56B"/>${[0, 1, 2, 3, 4]
          .map((i) => {
            const t = Math.PI + (i * Math.PI) / 4;
            return `<line x1="${f2(75 + 46 * Math.cos(t))}" y1="${f2(100 + 46 * Math.sin(t))}" x2="${f2(75 + 58 * Math.cos(t))}" y2="${f2(100 + 58 * Math.sin(t))}" stroke="#FFC56B" stroke-width="3" stroke-linecap="round"/>`;
          })
          .join("")}</g><rect x="0" y="100" width="150" height="50" fill="#0A0608"/><line x1="10" y1="100" x2="140" y2="100" stroke="rgba(255,197,107,.5)"/>`,
      );
    case "conductor":
      return s(`${ring(24)}${ring(44)}${ring(64)}${spin(dot(75, 51, 5, AGENT_COLOR.claude), 9)}${spin(dot(119, 75, 5, AGENT_COLOR.codex), 14, true)}${spin(dot(30, 103, 5, AGENT_COLOR.cursor), 20)}${dot(75, 75, 10)}`);
    case "marathon":
      return s(
        `<path d="M18 112 C 50 112, 60 40, 92 40 S 128 92, 134 70" fill="none" stroke="rgba(255,255,255,.3)" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round"/><circle r="6" fill="#F4F1E8"><animateMotion dur="4.5s" repeatCount="indefinite" path="M18 112 C 50 112, 60 40, 92 40 S 128 92, 134 70"/></circle>`,
      );
    case "weekend":
      return s(`${[0, 1, 2, 3, 4, 5, 6].map((i) => `<rect class="${i >= 5 ? "wr-pop" : ""}" style="--i:${i}" x="${12 + i * 18.5}" y="62" width="14" height="26" rx="4" fill="${i >= 5 ? "#F4F1E8" : "rgba(255,255,255,.14)"}"/>`).join("")}`);
    case "explorer":
      return s(
        (
          [
            [34, 50, 6, AGENT_COLOR.codex],
            [70, 30, 4, "#F4F1E8"],
            [112, 46, 9, AGENT_COLOR.claude],
            [52, 98, 8, "#9CC3FF"],
            [104, 106, 5, "#F4F1E8"],
            [132, 84, 3, "#F4F1E8"],
            [20, 120, 3, "#F4F1E8"],
          ] as const
        )
          .map(([x, y, r, c], i) => `<circle class="wr-pop" style="--i:${i}" cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`)
          .join(""),
      );
    case "loyalist":
      return s(`${ring(46, 0.3)}${dot(75, 75, 18)}${spin(dot(75, 29, 6, AGENT_COLOR.claude), 8)}`);
    case "steady":
      return s(Array.from({ length: 21 }, (_, i) => `<circle class="wr-pop" style="--i:${f2(i * 0.4)}" cx="${21 + (i % 7) * 18}" cy="${50 + Math.floor(i / 7) * 22}" r="5" fill="${i % 7 === 3 && i > 13 ? "rgba(255,255,255,.18)" : "#F4F1E8"}"/>`).join(""));
    default:
      return s(`${ring(36)}${ring(58)}${dot(75, 75, 14)}${spin(dot(111, 75, 4), 10)}${spin(dot(75, 17, 4), 16, true)}`);
  }
}

// ---------------------------------------------------------------------------------------------------------- slides

function hello(f: Facts) {
  const who = f.opener.agent ? AGENT_NAMES[f.opener.agent] : "agent";
  const line =
    f.opener.kind === "first"
      ? `It started on ${longDate(f.opener.date)}, with your first ${who} session ever.`
      : f.opener.kind === "before"
        ? `You came into ${f.year} already working with agents.`
        : `Your story here starts on ${longDate(f.opener.date)}.`;
  return frame(
    "hello",
    f,
    `${bloom(180, 230, 360, "rgba(255,226,176,.34)")}<div class="wr-rise">${moon(196)}</div>${mascot("hello", "wr-hello-m")}
    <div class="wr-body wr-center"><div class="wr-k ${a(0)}">Your ${f.year} recap</div><div class="wr-t wr-xl ${a(1)}">You and your agents</div>
    <div class="wr-s ${a(2)}">${esc(line)}</div><div class="wr-s wr-dim ${a(3)}">You worked together on ${n(f.activeDays, String(f.activeDays))} days.</div></div>`,
  );
}

function flight(f: Facts) {
  const times = f.hours / APOLLO_HOURS;
  const h = f.hours >= 10 ? Math.round(f.hours) : Math.round(f.hours * 10) / 10;
  const line =
    times >= 1.05
      ? `Apollo 11 took ${APOLLO_HOURS} hours to fly to the Moon and back. Your agents' hours would fly it ${(Math.round(times * 10) / 10).toLocaleString("en-US")} times.`
      : `Apollo 11 took ${APOLLO_HOURS} hours to fly to the Moon and back. Your agents got ${pct(times)} of the way.`;
  return frame(
    "flight",
    f,
    `<div class="wr-art wr-trip-at ${a(0, "wr-fade")}">${trip()}</div>
    <div class="wr-body"><div class="wr-k ${a(1)}">Your agents worked</div><div class="wr-h wr-count ${a(1.6)}">${n(h, h.toLocaleString("en-US"), f.hours >= 10 ? "int" : "dec")}<span class="wr-u">hours</span></div>
    ${times >= 1.05 ? trips(times) : ""}<div class="wr-s ${a(3)}">${esc(line)}</div></div>${note(estimateNote(f))}`,
  );
}

function crew(f: Facts, look: Look) {
  const where = (top: string | null, i: number) => (top ? `, mostly on ${esc(projectName(top, i, look))}` : "");
  if (f.agents.length === 1) {
    const one = f.agents[0];
    return frame(
      "crew",
      f,
      `${bloom(180, 180, 300, "rgba(150,120,255,.26)")}<div class="wr-art wr-orb-at ${a(0, "wr-zoom")}">${orb(200, { tracks: [{ left: null, moons: 3 }] })}</div>
      <div class="wr-body"><div class="wr-k ${a(1)}">Your crew</div><div class="wr-t ${a(1.5)}">Just you and ${esc(AGENT_NAMES[one.id])}</div>
      <div class="wr-s ${a(2.5)}">All ${esc(hoursText(one.hours))}${where(one.top, 0)}.</div></div>`,
    );
  }
  const tracks = f.agents.map((x) => ({ left: null, moons: Math.max(1, Math.round(x.share * 5)) }));
  const rows = f.agents
    .map(
      (x, i) => `<div class="wr-row ${a(2 + i * 0.45)}"><i style="background:${AGENT_COLOR[x.id]}"></i><b>${esc(AGENT_NAMES[x.id])}</b><span class="wr-pct">${n(Math.round(x.share * 100), pct(x.share))}</span>
      <div class="wr-share"><i style="width:${f2(x.share * 100)}%;background:${AGENT_COLOR[x.id]}"></i></div>
      <div class="wr-row-s">${esc(hoursText(x.hours))}${where(x.top, i)}</div></div>`,
    )
    .join("");
  return frame(
    "crew",
    f,
    `${bloom(180, 180, 300, "rgba(150,120,255,.26)")}<div class="wr-art wr-orb-at ${a(0, "wr-zoom")}">${orb(200, { tracks })}</div>
    <div class="wr-body"><div class="wr-k ${a(1)}">Your crew</div><div class="wr-t ${a(1.4)}">${f.agents.length} agents, one orbit each</div><div class="wr-rows">${rows}</div></div>`,
  );
}

function model(f: Facts) {
  const [m, ...rest] = f.models;
  const ring = `<svg class="wr-donut" width="220" height="220" viewBox="0 0 220 220" aria-hidden="true"><circle cx="110" cy="110" r="92" class="wr-donut-track"/>
    <circle cx="110" cy="110" r="92" class="wr-donut-arc" pathLength="1" stroke="${AGENT_COLOR[m.agent]}" style="--share:${f2(m.share)}" stroke-dasharray="${f2(m.share)} 1" transform="rotate(-90 110 110)"/></svg>`;
  return frame(
    "model",
    f,
    `${bloom(180, 186, 300, m.agent === "codex" ? "rgba(140,152,255,.3)" : "rgba(224,122,85,.3)")}<div class="wr-art wr-donut-at ${a(0, "wr-zoom")}">${ring}<div class="wr-donut-n">${n(Math.round(m.share * 100), pct(m.share))}</div></div>
    <div class="wr-body"><div class="wr-k ${a(1)}">Your top model</div><div class="wr-t wr-xl wr-reveal" style="--d:.75s">${esc(m.name)}</div>
    <div class="wr-s ${a(2.4)}">It wrote ${pct(m.share)} of everything your agents wrote, working in ${esc(AGENT_NAMES[m.agent])}.</div>
    <div class="wr-rows">${rest.map((x, i) => `<div class="wr-row ${a(3 + i * 0.4)}"><span class="wr-rank">${i + 2}</span><b>${esc(x.name)}</b><span class="wr-pct">${pct(x.share)}</span></div>`).join("")}</div></div>`,
    ` wr-on-${m.agent}`,
  );
}

function projects(f: Facts, look: Look) {
  const most = f.projects[0]?.hours || 1;
  const rows = f.projects
    .map(
      (p, i) => `<div class="wr-proj ${a(1 + i * 0.36)}"><span class="wr-rank">${i + 1}</span><div class="wr-proj-t"><b>${esc(projectName(p.name, i, look))}</b>
      <div class="wr-bar"><i style="width:${f2(Math.max(6, (p.hours / most) * 100))}%;background:${AGENT_COLOR[p.agent]}"></i></div>
      <span>${esc(hoursText(p.hours))} with ${esc(AGENT_NAMES[p.agent])}</span></div></div>`,
    )
    .join("");
  return frame("projects", f, `${bloom(320, 60, 280, "rgba(46,170,148,.22)")}<div class="wr-body wr-high"><div class="wr-k ${a(0)}">Your top projects</div><div class="wr-t ${a(0.5)}">Where the hours went</div><div class="wr-projs">${rows}</div></div>`);
}

function biggest(f: Facts, look: Look) {
  const b = f.biggest!;
  const names = b.projects.slice(0, 3).map((p, i) => projectName(p, i, look));
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  const h1 = Math.round(b.hours * 10) / 10;
  const stats = [
    `<div><b>${n(h1, h1.toLocaleString("en-US"), "dec")}</b><span>hours of agent work</span></div>`,
    b.parallel >= 2 ? `<div><b>${b.parallel}</b><span>agents at once</span></div>` : "",
    b.prompts ? `<div><b>${n(b.prompts, b.prompts.toLocaleString("en-US"))}</b><span>prompts</span></div>` : "",
  ].join("");
  const more = b.hours > 24 ? "More than a day of work in one day: they ran side by side. " : "";
  return frame(
    "biggest",
    f,
    `<div class="wr-sun"></div><div class="wr-horizon"></div>
    <div class="wr-body"><div class="wr-k ${a(1)}">Your biggest day</div><div class="wr-t ${a(1.4)}">${esc(weekday(b.date))}</div><div class="wr-h wr-date ${a(1.9, "wr-slam")};font-size:${longDate(b.date).length <= 9 ? 48 : longDate(b.date).length <= 11 ? 43 : 39}px">${esc(longDate(b.date))}</div>
    <div class="wr-stats ${a(2.6)}">${stats}</div><div class="wr-s ${a(3.2)}">${esc(more)}${list ? `On ${esc(list)}.` : ""}</div></div>${b.estimated ? note("Estimated from that day's prompts.") : ""}`,
  );
}

function hours(f: Facts) {
  const total = f.byHour.reduce((x, y) => x + y, 0) || 1;
  // The part of the day your busiest hour is in, so the line and the headline tell the same story.
  const parts: [string, number, number, string][] = [
    ["morning", 5, 12, "from 5 am to noon"],
    ["afternoon", 12, 17, "from noon to 5 pm"],
    ["evening", 17, 22, "from 5 to 10 pm"],
    ["night", 22, 29, "after 10 pm"],
  ];
  const h = f.peakHour < 5 ? f.peakHour + 24 : f.peakHour;
  const [when, from, to, span] = parts.find(([, a, b]) => h >= a && h < b) ?? parts[1];
  const share = Array.from({ length: to - from }, (_, i) => f.byHour[(from + i) % 24]).reduce((x, y) => x + y, 0) / total;
  const line = `${pct(share)} of their work happened in the ${when}, ${span}.`;
  return frame(
    "hours",
    f,
    `${bloom(180, 215, 320, "rgba(110,156,245,.2)")}<div class="wr-art wr-clock-at ${a(0, "wr-fade")}">${clock(f, 270)}</div>
    <div class="wr-body"><div class="wr-k ${a(2)}">When your agents work</div><div class="wr-t wr-xl ${a(2.4)}">Busiest at ${hourName(f.peakHour)}</div><div class="wr-s ${a(2.9)}">${esc(line)}</div></div>${note(estimateNote(f))}`,
  );
}

function worth(f: Facts) {
  const novels = f.novels >= 1 ? `That's ${bigText(f.words)} words. A novel is about ${NOVEL_WORDS.toLocaleString("en-US")}.` : "About a short novel's worth.";
  return frame(
    "worth",
    f,
    shelf(f.novels) +
      `<div class="wr-body"><div class="wr-k ${a(2.8)}">Your agents wrote</div><div class="wr-h wr-count ${a(3.1)}">${n(f.words, shortBig(f.words), "short")}<span class="wr-u">words</span></div><div class="wr-s ${a(3.5)}">${esc(novels)}</div>
    ${f.value >= 1 ? `<div class="wr-worth-v ${a(4)}"><span>Worth at API prices</span><b class="wr-gold">${n(Math.round(f.value), dollars(f.value), "usd")}</b></div>` : ""}</div>`,
  );
}

function type(f: Facts) {
  const p = f.persona;
  const why = p.why.map((w, i) => `<div class="wr-why ${a(2.6 + i * 0.4)}"><i></i><span>${esc(w)}</span></div>`).join("");
  const also = p.also.length ? `<div class="wr-also ${a(3.6)}"><span>Also a bit of</span>${p.also.map((x) => `<em>${esc(x)}</em>`).join("")}</div>` : "";
  return frame(
    "type",
    f,
    `${bloom(180, 170, 300, "rgba(190,110,255,.26)")}<div class="wr-art wr-glyph-at ${a(0, "wr-zoom")}">${glyph(p.id)}</div>
    <div class="wr-body"><div class="wr-k ${a(1)}">Your type</div><div class="wr-t wr-xl wr-reveal" style="--d:.6s">The ${esc(p.name)}</div><div class="wr-s ${a(2)}">${esc(p.about)}</div>
    <div class="wr-whys"><div class="wr-why-k ${a(2.3)}">Why you</div>${why}</div>${also}</div>`,
    ` wr-type-${p.id}`,
  );
}

function words(f: Facts) {
  const t = f.typed;
  const small = (word: string, v: number) => `<div><b>${n(v, v.toLocaleString("en-US"))}</b><span>${word}</span></div>`;
  const mini = `<div class="wr-mini ${a(4)}">${small("please", t.please)}${small("thanks", t.thanks)}${small("wtf", t.wtf)}${small("why", t.why)}</div>`;
  const counted = note(`Counted on your computer from ${t.prompts.toLocaleString("en-US")} prompts. What you typed never left it.`);
  const [go, ...more] = f.goTos;
  if (!go) {
    const quip = t.please >= t.wtf * 2 ? "Mostly polite, then." : t.wtf > t.please ? "More wtf than please. Fair enough." : "About even, honestly.";
    return frame(
      "words",
      f,
      `${mascot("curious", "wr-words-m")}<div class="wr-body wr-high"><div class="wr-k ${a(0)}">What you typed</div><div class="wr-t ${a(0.4)}">You said</div>
      <div class="wr-duel ${a(1)}"><div class="wr-please"><b>${n(t.please, t.please.toLocaleString("en-US"))}</b><span>please</span></div><div class="wr-wtf"><b>${n(t.wtf, t.wtf.toLocaleString("en-US"))}</b><span>wtf</span></div></div>
      <div class="wr-s ${a(2)}">${esc(quip)}</div></div>${counted}`,
    );
  }
  // The same message again and again, fading up the thread: what sending it hundreds of times looks like.
  const ghosts = [0.06, 0.1, 0.16, 0.24].map((o, i) => `<div class="wr-ghost" style="--d:${f2(0.15 + i * 0.09)}s;opacity:${o}">${esc(go.text)}</div>`).join("");
  return frame(
    "words",
    f,
    `<div class="wr-ghosts">${ghosts}</div>${mascot("curious", "wr-words-m")}<div class="wr-body"><div class="wr-k ${a(0)}">What you typed most</div>
    <div class="wr-bubble ${a(0.6, "wr-pop-in")}"><span class="wr-typed" style="--n:${go.text.length}">${esc(go.text)}</span><i class="wr-caret"></i></div>
    <div class="wr-s wr-gone ${a(2.4)}">You sent that ${n(go.count, go.count.toLocaleString("en-US"))} times.</div>
    ${
      more.length
        ? `<div class="wr-gotos-k ${a(2.9)}">Your other go-tos</div><div class="wr-gotos">${more
            .slice(0, 4)
            .map((g, i) => `<div class="wr-goto ${a(3.1 + i * 0.25)}"><span>×${g.count.toLocaleString("en-US")}</span><em>${esc(g.text)}</em></div>`)
            .join("")}</div>`
        : ""
    }
    ${mini}</div>${counted}`,
  );
}

function sky(f: Facts) {
  const joined = f.moonletSince && f.moonletSince > `${f.year}-01-31` ? `Moonlet joined on ${longDate(f.moonletSince)}. Next year it has all of it.` : "";
  return frame(
    "sky",
    f,
    `<div class="wr-art wr-sky-at">${skyRing(f, 300)}<div class="wr-sky-n ${a(3.4)}">${n(f.activeDays, String(f.activeDays))}<span>days</span></div></div>
    <div class="wr-body"><div class="wr-k ${a(0)}">Your sky</div><div class="wr-t ${a(0.4)}">A star for every day</div>
    <div class="wr-s ${a(3.6)}">Each one is a day you worked with your agents, brighter for the longer ones. Nobody else's looks like this.</div>${joined ? `<div class="wr-s wr-dim ${a(4)}">${esc(joined)}</div>` : ""}</div>`,
  );
}

/** The card anyone can read: no Moonlet words, only days, hours, words and dollars. */
export function card(f: Facts, look: Look) {
  const post = look.fmt === "post";
  const h = f.hours >= 10 ? Math.round(f.hours).toLocaleString("en-US") : (Math.round(f.hours * 10) / 10).toLocaleString("en-US");
  const stat = (v: string, l: string) => `<div class="wc-stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`;
  const left = look.hideNames
    ? `<div class="wc-col"><div class="wc-k">Top models</div>${f.models.map((m, i) => `<div class="wc-li"><span>${i + 1}</span>${esc(m.name)}</div>`).join("")}</div>`
    : `<div class="wc-col"><div class="wc-k">Top projects</div>${f.projects.slice(0, post ? 3 : 5).map((p, i) => `<div class="wc-li"><span>${i + 1}</span>${esc(p.name)}</div>`).join("")}</div>`;
  const right = `<div class="wc-col"><div class="wc-k">My agents</div>${f.agents.map((x) => `<div class="wc-li"><i style="background:${AGENT_COLOR[x.id]}"></i>${esc(AGENT_NAMES[x.id])}<em>${pct(x.share)}</em></div>`).join("")}</div>`;
  const go = f.goTos[0];
  const facts = [
    `<div class="wc-fact"><span>My type</span><b>${esc(f.persona.name)}</b></div>`,
    f.longest >= 0.5 ? `<div class="wc-fact"><span>My longest agent run</span><b>${esc(hoursText(f.longest))}</b></div>` : "",
    go ? `<div class="wc-fact"><span>My most-sent prompt</span><b>&ldquo;${esc(go.text)}&rdquo; &times;${go.count.toLocaleString("en-US")}</b></div>` : "",
    f.question ? `<div class="wc-fact"><span>My most-asked question</span><b>&ldquo;${esc(f.question.text)}?&rdquo; &times;${f.question.count.toLocaleString("en-US")}</b></div>` : "",
  ].join("");
  const step = (k: number) => `wr-a" style="--d:${f2(0.15 + k * 0.12)}s`;
  return `<div class="card f-${look.fmt} wr wr-card${post ? " wc-post" : ""}">${post ? "" : stars(30, 30)}
    <div class="wc-sky ${step(0)}">${skyRing(f, post ? 80 : 128, false, false)}</div>
    <div class="wc-head ${step(1)}"><div class="wc-t">My ${f.year}<br>with AI agents</div><div class="wc-range">${esc(shortDate(f.covers.from))} to ${esc(shortDate(f.to))}</div></div>
    <div class="wc-stats ${step(2)}">${stat(String(f.activeDays), "active days")}${stat(h, "hours of agent work")}${stat(shortBig(f.words), "words written by AI")}${f.value >= 1 ? stat(dollars(f.value), "worth at API prices") : ""}</div>
    <div class="wc-cols ${step(3)}">${left}${right}</div>
    <div class="wc-facts ${step(4)}">${facts}</div>
    <div class="wc-foot ${step(5)}"><span class="cd-mark">${mark(13)}moonlet</span><span>${SITE}</span></div></div>`;
}

/** One slide's card. */
export function slide(id: SlideId, f: Facts, look: Look): string {
  switch (id) {
    case "hello":
      return hello(f);
    case "flight":
      return flight(f);
    case "crew":
      return crew(f, look);
    case "model":
      return model(f);
    case "projects":
      return projects(f, look);
    case "biggest":
      return biggest(f, look);
    case "hours":
      return hours(f);
    case "worth":
      return worth(f);
    case "type":
      return type(f);
    case "words":
      return words(f);
    case "sky":
      return sky(f);
    case "card":
      return card(f, look);
  }
}

/** The card's size on screen and how much larger it's exported. */
export const SIZE: Record<Fmt, [number, number, number]> = { story: [360, 640, 3], post: [360, 450, 3] };
