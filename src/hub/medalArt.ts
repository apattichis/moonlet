/**
 * Medal artwork, drawn from the numbers that earned it: a struck metal disc (bronze, silver or gold, a
 * reeded rim and a bevel) with an engraved emblem made of your stats. Conductor has as many orbits as the
 * sessions you ran at once, Big day is a clock of the hours you worked that day, Unbroken counts your
 * streak around its face. A locked medal is the emblem in outline with a ring of progress.
 *
 * Strings of SVG like viz.ts; every number is computed here, no text from your data goes in.
 */
import type { Medal } from "./medals";
import { tipText } from "./viz";

let uid = 0;
const f = (v: number) => (Math.round(v * 100) / 100).toString();
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const rad = (deg: number) => ((deg - 90) * Math.PI) / 180;
const pt = (r: number, deg: number, cx = 60, cy = 60): [number, number] => [cx + r * Math.cos(rad(deg)), cy + r * Math.sin(rad(deg))];

/** Metal finishes: highlight, body, shadow, and the engraving's ink. Index 3 is the hidden medals' platinum. */
export const METALS = [
  { hi: "#F6D2AE", mid: "#C98B5E", lo: "#6E4127", ink: "#4A2814", glow: "#E7A877" },
  { hi: "#FFFFFF", mid: "#C9CFDA", lo: "#737C8C", ink: "#3C4352", glow: "#DCE3F0" },
  { hi: "#FFF3C9", mid: "#E2B04A", lo: "#8C5E0E", ink: "#5C3D05", glow: "#FFD27A" },
  { hi: "#F5F8FF", mid: "#B4C1E6", lo: "#5D6A99", ink: "#2E3760", glow: "#B9C6FF" },
];

export const metalOf = (m: Medal) => (m.hidden ? METALS[3] : METALS[clamp(m.level - 1, 0, 2)]);

/** An arc on radius r from a0 to a1 degrees (0 = 12 o'clock, clockwise). */
function arc(r: number, a0: number, a1: number, cx = 60, cy = 60) {
  const [x0, y0] = pt(r, a0, cx, cy);
  const [x1, y1] = pt(r, a1, cx, cy);
  return `M${f(x0)} ${f(y0)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${f(x1)} ${f(y1)}`;
}

/** The emblem's strokes and fills, in a 120-unit square centered on 60,60. `C` is the ink. */
function emblem(m: Medal, C: string): string {
  const s = (d: string, w = 2) => `<path d="${d}" fill="none" stroke="${C}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const dot = (x: number, y: number, r: number) => `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${C}"/>`;
  const ring = (r: number, w = 1.6) => `<circle cx="60" cy="60" r="${f(r)}" fill="none" stroke="${C}" stroke-width="${w}"/>`;
  const v = m.art;
  switch (m.id) {
    case "conductor": {
      const k = clamp(Math.round(v[0]), 1, 6);
      let out = dot(60, 60, 4.2);
      for (let i = 0; i < k; i++) {
        const r = 11 + (i * 21) / Math.max(1, k - 1 || 1);
        out += ring(k === 1 ? 20 : r, 1.4);
        const [x, y] = pt(k === 1 ? 20 : r, -50 + i * 67);
        out += dot(x, y, 2.6);
      }
      return out;
    }
    case "fullorbit": {
      const k = clamp(Math.round(v[0]), 1, 3);
      let out = dot(60, 60, 4.4);
      for (let i = 0; i < k; i++) {
        const a = i * 60 - 30;
        out += `<ellipse cx="60" cy="60" rx="30" ry="11" fill="none" stroke="${C}" stroke-width="1.6" transform="rotate(${a} 60 60)"/>`;
        const [x, y] = pt(30, a + 90);
        out += dot(x, y, 2.4);
      }
      return out;
    }
    case "worlds": {
      const k = clamp(Math.round(v[0]), 1, 12);
      let out = ring(7, 1.8);
      for (let i = 0; i < k; i++) {
        const [x, y] = pt(23, (i * 360) / k);
        out += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(3 + ((i * 7) % 3) * 0.7)}" fill="none" stroke="${C}" stroke-width="1.5"/>`;
      }
      return out;
    }
    case "autopilot": {
      const sweep = 300 * clamp(v[0], 0.12, 1);
      const a0 = -150;
      const [x, y] = pt(26, a0 + sweep);
      const [lx, ly] = pt(20.5, a0 + sweep - 9);
      const [rx, ry] = pt(31.5, a0 + sweep - 9);
      return `${s(arc(26, a0, a0 + sweep), 2.4)}${s(`M${f(lx)} ${f(ly)}L${f(x)} ${f(y)}L${f(rx)} ${f(ry)}`, 2.2)}<circle cx="60" cy="60" r="14" fill="none" stroke="${C}" stroke-width="1.2" stroke-dasharray="1.5 3.2"/>${dot(60, 60, 3.2)}`;
    }
    case "bigday": {
      const top = Math.max(0.0001, ...v);
      let out = dot(60, 60, 2.6);
      for (let h = 0; h < 24; h++) {
        const len = v[h] > 0 ? 4 + 18 * (v[h] / top) : 1.2;
        const [x0, y0] = pt(11, h * 15);
        const [x1, y1] = pt(11 + len, h * 15);
        out += `<line x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}" stroke="${C}" stroke-width="2.3" stroke-linecap="round" opacity="${v[h] > 0 ? 1 : 0.45}"/>`;
      }
      return out;
    }
    case "shipped": {
      const ticks = clamp(Math.round(Math.log10(v[0] + 1) * 8), 6, 32);
      let out = s("M47 61l9 9 18-20", 4);
      for (let i = 0; i < ticks; i++) {
        const [x0, y0] = pt(25, (i * 360) / ticks);
        const [x1, y1] = pt(29, (i * 360) / ticks);
        out += `<line x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}" stroke="${C}" stroke-width="1.6" stroke-linecap="round"/>`;
      }
      return out;
    }
    case "novelist": {
      const lines = clamp(Math.ceil(Math.log2(v[0] + 1)) + 1, 2, 6);
      let out = s("M60 44c-6-4-15-5-24-4v34c9-1 18 0 24 4 6-4 15-5 24-4V40c-9-1-18 0-24 4zM60 44v34", 2.2);
      for (let i = 0; i < lines; i++) {
        const y = 50 + i * (22 / lines);
        out += s(`M41 ${f(y)}c5-.6 9-.3 13 .9M66 ${f(y + 0.9)}c4-1.2 8-1.5 13-.9`, 1.3);
      }
      return out;
    }
    case "unblocked": {
      const sec = v[0] > 0 ? v[0] : 30;
      const a = clamp(sec / 60, 0, 1) * 360;
      const [x, y] = pt(19, a);
      let out = ring(24, 2) + s("M56 31h8M60 31v5", 2.2) + dot(60, 60, 3);
      for (let i = 0; i < 12; i++) {
        const [x0, y0] = pt(20, i * 30);
        const [x1, y1] = pt(i % 3 ? 21.5 : 18.5, i * 30);
        out += `<line x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}" stroke="${C}" stroke-width="1.4" stroke-linecap="round"/>`;
      }
      return out + s(`M60 60L${f(x)} ${f(y)}`, 2.4);
    }
    case "firsttry": {
      // "1st" struck in the middle, ringed by the share of your tasks that landed with no fixes.
      const share = clamp(v[0], 0.04, 1) * 360;
      return `<circle cx="60" cy="60" r="25" fill="none" stroke="${C}" stroke-width="1.2" opacity=".45"/>${share >= 359.9 ? ring(25, 4) : s(arc(25, 0, share), 4)}<text x="60" y="61" text-anchor="middle" dominant-baseline="central" font-size="22" font-weight="700" fill="${C}" style="font-stretch:120%">1<tspan font-size="11" dy="-7">st</tspan></text>`;
    }
    case "clearbrief": {
      // A speech bubble with three even lines: an ask that says what it wants. A clear month earns it a spark.
      let out = s("M36 42a8 8 0 0 1 8-8h32a8 8 0 0 1 8 8v20a8 8 0 0 1-8 8H58l-11 9v-9h-3a8 8 0 0 1-8-8z", 2.3);
      [45, 52, 59].forEach((y, i) => (out += s(`M45 ${y}h${i === 2 ? 18 : 30}`, 2)));
      if (v[0] < 0.15) out += `<path d="M85 27l1.3 3.7L90 32l-3.7 1.3L85 37l-1.3-3.7L80 32l3.7-1.3z" fill="${C}"/>`;
      return out;
    }
    case "zerowait":
      return `<path d="M64 33 46 63h13l-4 24 19-31H61z" fill="none" stroke="${C}" stroke-width="2.4" stroke-linejoin="round"/>`;
    case "unbroken": {
      const days = clamp(Math.round(v[0]), 7, 60);
      const C2 = 2 * Math.PI * 25;
      const seg = C2 / days;
      return `<circle cx="60" cy="60" r="25" fill="none" stroke="${C}" stroke-width="5" stroke-dasharray="${f(seg * 0.68)} ${f(seg * 0.32)}" transform="rotate(-90 60 60)"/><text x="60" y="61" text-anchor="middle" dominant-baseline="central" font-size="${v[0] >= 100 ? 14 : 17}" font-weight="700" fill="${C}" style="font-stretch:120%">${Math.round(v[0])}</text>`;
    }
    case "comeback": {
      const [x, y] = pt(24, 300);
      return `${s(arc(24, 0, 300), 2.6)}${s(`M${f(x - 7)} ${f(y - 3)}L${f(x)} ${f(y)}L${f(x - 2)} ${f(y + 7)}`, 2.4)}${dot(60, 60, 3.6)}`;
    }
    case "paid": {
      const x = v[0];
      const fill = clamp(x / 10, 0.04, 1) * 360;
      const label = x <= 0 ? "x" : `${x < 10 ? x.toFixed(1) : Math.round(x)}x`;
      return `<circle cx="60" cy="60" r="25" fill="none" stroke="${C}" stroke-width="1.2" opacity=".5"/>${fill >= 359.9 ? ring(25, 4) : s(arc(25, 0, fill), 4)}<text x="60" y="61" text-anchor="middle" dominant-baseline="central" font-size="${label.length > 3 ? 14 : 16}" font-weight="700" fill="${C}" style="font-stretch:120%">${label}</text>`;
    }
  }
}

/**
 * One medal at `size` pixels. `sheen` adds the light that sweeps across the metal (the earning moment
 * animates it); the disc itself never animates, so a page of medals costs nothing at rest.
 */
export function medalSvg(m: Medal, size: number, { sheen = false } = {}): string {
  const id = "md" + uid++;
  if (m.level === 0) {
    const C = 2 * Math.PI * 56;
    const progress = m.hidden ? "" : `<circle cx="60" cy="60" r="56" fill="none" stroke="var(--track)" stroke-width="3"/>${m.progress > 0 ? `<circle class="draw" cx="60" cy="60" r="56" fill="none" stroke="var(--ion)" stroke-width="3" stroke-linecap="round" stroke-dasharray="${f(C * m.progress)} ${f(C)}" transform="rotate(-90 60 60)"/>` : ""}`;
    const face = m.hidden
      ? `<text x="60" y="62" text-anchor="middle" dominant-baseline="central" font-size="30" font-weight="640" fill="var(--text-3)" opacity=".7">?</text>`
      : `<g opacity=".8">${emblem(m, "var(--text-3)")}</g>`;
    return `<svg class="medal-art locked" width="${size}" height="${size}" viewBox="0 0 120 120" aria-hidden="true">${progress}<circle cx="60" cy="60" r="49" fill="var(--raise)"/><circle cx="60" cy="60" r="49" fill="none" stroke="var(--hair-2)" stroke-width="1" stroke-dasharray="${m.hidden ? "2 4" : "none"}"/>${face}</svg>`;
  }
  const M = metalOf(m);
  const pips = m.hidden ? "" : [0, 1, 2].map((i) => `<circle cx="${50 + i * 10}" cy="103" r="2.2" fill="${i < m.level ? M.ink : "none"}" stroke="${M.ink}" stroke-width="1" opacity="${i < m.level ? 0.75 : 0.4}"/>`).join("");
  return `<svg class="medal-art" width="${size}" height="${size}" viewBox="0 0 120 120" aria-hidden="true">
<defs>
<radialGradient id="${id}f" cx="36%" cy="28%" r="82%"><stop offset="0" stop-color="${M.hi}"/><stop offset=".55" stop-color="${M.mid}"/><stop offset="1" stop-color="${M.lo}"/></radialGradient>
<linearGradient id="${id}r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${M.hi}"/><stop offset=".5" stop-color="${M.lo}"/><stop offset="1" stop-color="${M.mid}"/></linearGradient>
<linearGradient id="${id}s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".65"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<clipPath id="${id}c"><circle cx="60" cy="60" r="52"/></clipPath>
</defs>
<circle cx="60" cy="62" r="57" fill="#000" opacity=".28"/>
<circle cx="60" cy="60" r="57" fill="url(#${id}r)"/>
<circle cx="60" cy="60" r="54.5" fill="none" stroke="${M.lo}" stroke-opacity=".45" stroke-width="2.6" stroke-dasharray=".9 2.5"/>
<circle cx="60" cy="60" r="52" fill="url(#${id}f)"/>
<circle cx="60" cy="60" r="43.6" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width=".8"/>
<circle cx="60" cy="60" r="43" fill="none" stroke="${M.lo}" stroke-opacity=".5" stroke-width="1"/>
<g class="medal-emb"><g transform="translate(0 .9)" opacity=".42">${emblem(m, "#fff")}</g>${emblem(m, M.ink)}</g>
${pips}
<g clip-path="url(#${id}c)"><rect class="medal-sheen${sheen ? " on" : ""}" x="-70" y="-10" width="46" height="140" fill="url(#${id}s)" transform="skewX(-18)"/></g>
</svg>`;
}

/** A medal's three tier stars around its place: bronze, silver, gold. */
const TIER_STARS: [number, number][] = [[-9, 6], [0, -9], [9, 6]];
const TIER_WORDS = ["bronze", "silver", "gold"];

/** Each family's medals, as offsets from the cluster's center: four small constellations. */
const SHAPES: Record<string, [number, number][]> = {
  orchestrate: [[-32, -18], [10, -40], [30, 8]],
  delegate: [[-36, 20], [-12, -26], [18, -6], [38, 30]],
  handoff: [[-22, -14], [22, 18]],
  respond: [[-20, -16], [22, 20]],
  sustain: [[-28, 26], [0, -32], [32, 4]],
};

/**
 * Your medals as a sky: one constellation per family, a star per medal that brightens with each tier, and
 * lines between the medals you've earned. It fills in as you go.
 */
export function constellation(list: Medal[], families: { id: string; name: string }[], width = 600, height = 230): string {
  const id = "cn" + uid++;
  const step = width / families.length;
  let glow = "";
  let lines = "";
  let stars = "";
  let labels = "";
  families.forEach((fam, i) => {
    const cx = step * i + step / 2;
    const cy = height / 2 - 12;
    const members = list.filter((m) => m.family === fam.id);
    const pos = members.map((_, k) => {
      const [dx, dy] = SHAPES[fam.id]?.[k] ?? [0, 0];
      return [cx + dx, cy + dy] as [number, number];
    });
    for (let k = 1; k < members.length; k++) {
      const both = members[k - 1].level > 0 && members[k].level > 0;
      lines += `<line x1="${f(pos[k - 1][0])}" y1="${f(pos[k - 1][1])}" x2="${f(pos[k][0])}" y2="${f(pos[k][1])}" class="${both ? "cn-on" : "cn-off"}" stroke="${both ? "rgba(220,227,240,.42)" : "var(--hair-2)"}" stroke-width="${both ? 1.1 : 0.8}" ${both ? "" : 'stroke-dasharray="2 4"'}/>`;
    }
    let lit = 0;
    let all = 0;
    members.forEach((m, k) => {
      const [x, y] = pos[k];
      if (m.hidden && !m.level) return; // a hidden medal shows itself only once found
      // A medal's tiers, as stars in a small triangle: each lights in its metal when you earn it.
      const tiers = m.hidden ? [[0, 0]] : TIER_STARS;
      const tip = m.level ? `<b>${m.name}${m.hidden ? "" : `, ${TIER_WORDS[m.level - 1]}`}</b><br><span class='t3'>${tipText(m.level === m.tiers.length ? m.best : m.toNext)}</span>` : `<b>${m.name}</b><br><span class='t3'>${tipText(m.toNext)}</span>`;
      tiers.forEach(([dx, dy], t) => {
        const on = m.hidden || t < m.level;
        const sx = f(x + dx), sy = f(y + dy);
        all++;
        if (!on) {
          stars += `<circle cx="${sx}" cy="${sy}" r="2" fill="var(--text-2)" opacity=".4"/>`;
          return;
        }
        lit++;
        const g = m.hidden ? 3 : t;
        const r = m.hidden ? 5.4 : 3 + t * 0.6;
        glow += `<circle cx="${sx}" cy="${sy}" r="${f(r * 4.6)}" fill="url(#${id}g${g})"/>`;
        stars += `<circle class="cn-star ${m.hidden ? "tr" : `t${t + 1}`}" cx="${sx}" cy="${sy}" r="${f(r)}" fill="${METALS[g].hi}"/>`;
      });
      // One target for the whole medal, so its name shows wherever you point at it.
      stars += `<circle cx="${f(x)}" cy="${f(y)}" r="16" fill="transparent" data-tip="${tip}"/>`;
    });
    labels += `<text x="${f(cx)}" y="${height - 14}" text-anchor="middle" font-size="11.5" fill="var(--text-2)">${fam.name}</text><text x="${f(cx)}" y="${height - 0}" text-anchor="middle" font-size="10.5" fill="var(--text-3)">${lit} of ${all} stars</text>`;
  });
  const grads = METALS.map((M, i) => `<radialGradient id="${id}g${i}"><stop offset="0" stop-color="${M.glow}" stop-opacity=".55"/><stop offset="1" stop-color="${M.glow}" stop-opacity="0"/></radialGradient>`).join("");
  return `<svg class="cn" width="100%" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><defs>${grads}</defs>${glow}${lines}${stars}${labels}</svg>`;
}
