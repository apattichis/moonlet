import "./wrapped.css";
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { mark } from "../../brand";
import { isTauri } from "../../live";
import { reducedMotion } from "../../moondust";
import { soundNow, type Prefs } from "../../prefs";
import { renderPng } from "../exportImage";
import { Html, Icon } from "../ui";
import { esc, stars } from "../viz";
import { shortBig, slide, SIZE, moon, type Fmt } from "./slides";
import { startSoundtrack, type Soundtrack } from "./soundtrack";
import { bigText, facts, pick, type Facts, type SlideId } from "./story";
import { loadYear, seenKey, type Year } from "./year";

/** How long a slide stays before the next (ms). The last card stays until you leave. */
const DWELL: Partial<Record<SlideId, number>> = { hello: 6500, projects: 8500, words: 8500, sky: 9000, crew: 8000 };
const DWELL_MS = 7000;
/** A press this soon after the window comes forward is the one that brought it. */
const BRING_MS = 300;

/** The title card: nothing moves or plays until you choose to start. */
function intro(year: number, data: Year | null, failed: string | null, f: Facts | null) {
  const line = failed
    ? "Something went wrong reading your agents' logs."
    : !data
      ? "Reading your agents' logs. The first time takes a few seconds."
      : !f?.activeDays
        ? "There isn't enough here yet. Work with your agents a little, then come back."
        : "Every agent, the whole year, in a few slides. Sound on, if you like.";
  return `<div class="card f-story wr wr-intro${data || failed ? "" : " wr-loading"}">${stars(30, 80)}
    <div class="wr-top"><span class="cd-mark">${mark(14)}moonlet</span><span>${year} recap</span></div>
    <div class="wr-art">${moon(150)}</div>
    <div class="wr-body wr-center"><div class="wr-k">Moonlet recap</div><div class="wr-t wr-xl">Your ${year} recap is ready</div><div class="wr-s">${esc(line)}</div></div></div>`;
}

/** The card's scale: as large as the window allows around it. */
function useFit() {
  const calc = () => Math.max(0.5, Math.min(1.08, (window.innerHeight - 136) / 640, (window.innerWidth - 120) / 360));
  const [s, setS] = useState(calc);
  useEffect(() => {
    const on = () => setS(calc());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return s;
}

const fmtNumber = (v: number, kind: string) =>
  kind === "usd" ? `$${Math.round(v).toLocaleString("en-US")}` : kind === "dec" ? (Math.round(v * 10) / 10).toLocaleString("en-US") : kind === "big" ? bigText(v) : kind === "short" ? shortBig(v) : Math.round(v).toLocaleString("en-US");

const Arrow = ({ back }: { back?: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d={back ? "M8.5 2.5 4 7l4.5 4.5" : "M5.5 2.5 10 7l-4.5 4.5"} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * Your year with your agents, one card at a time: they move on by themselves (Space holds), a click on the left goes
 * back and anywhere else goes on, and every card saves or copies as the picture you see.
 */
export function Wrapped({ year, prefs, attention, onClose }: { year: number; prefs: Prefs; attention: boolean; onClose: () => void }) {
  const [data, setData] = useState<Year | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hideNames, setHideNames] = useState(false);
  const [fmt, setFmt] = useState<Fmt>("story");
  const [muted, setMuted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const music = useRef<Soundtrack | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const scale = useFit();

  useEffect(() => {
    let live = true;
    loadYear(year).then(
      (y) => live && setData(y),
      (e) => live && setFailed(String(e)),
    );
    return () => {
      live = false;
    };
  }, [year]);

  const f = useMemo(() => (data ? facts(data, hideNames) : null), [data, hideNames]);
  const ids = useMemo(() => (f ? pick(f) : []), [f]);
  const id = started ? ids[Math.min(at, ids.length - 1)] : undefined;
  const cardFmt: Fmt = id === "card" ? fmt : "story";
  const html = useMemo(() => (f && id ? slide(id, f, { fmt: cardFmt, hideNames }) : intro(year, data, failed, f)), [f, id, cardFmt, hideNames, year, data, failed]);
  const [w, h, big] = SIZE[cardFmt];
  const last = at >= ids.length - 1;
  const held = paused || !attention;

  // The click that brings the window forward only brings it forward: pressed within a moment of the window coming to
  // the front, it doesn't also go back or on a card (the window may have been behind, with your first card waiting).
  const frontAt = useRef(0);
  const bringing = useRef(false);
  useEffect(() => {
    const front = () => (frontAt.current = performance.now());
    const press = () => (bringing.current = performance.now() - frontAt.current < BRING_MS);
    window.addEventListener("focus", front);
    window.addEventListener("pointerdown", press, true);
    return () => {
      window.removeEventListener("focus", front);
      window.removeEventListener("pointerdown", press, true);
    };
  }, []);
  const tapped = (move: () => void) => () => {
    if (!bringing.current) move();
  };

  const stopMusic = () => {
    music.current?.stop();
    music.current = null;
  };
  useEffect(() => stopMusic, []);
  useEffect(() => music.current?.mute(muted || !attention), [muted, attention]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const close = useCallback(() => {
    setClosing(true);
    stopMusic();
    setTimeout(() => onCloseRef.current(), 220);
  }, []);

  const go = useCallback(
    (k: number) => {
      setAt(Math.max(0, Math.min(ids.length - 1, k)));
      setNote(null);
    },
    [ids.length],
  );
  const begin = useCallback(() => {
    if (!ids.length) return;
    localStorage.setItem(seenKey(year), String(Date.now()));
    setStarted(true);
    setAt(0);
    setPaused(false);
    if (soundNow(prefs) !== "off" && !music.current) {
      music.current = startSoundtrack();
      setPlaying(music.current !== null);
    }
  }, [ids.length, year, prefs]);

  // Each new card brings a small rise in the music.
  useEffect(() => {
    if (started) music.current?.reveal();
  }, [started, at]);

  // It opens by itself on its day: a key meant for the app you're in mustn't start it behind your back, so only "Let's
  // go" does (by click, or by keyboard on the button itself).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (!started) {
        return;
      } else if (e.key === "ArrowRight") go(at + 1);
      else if (e.key === "ArrowLeft") go(at - 1);
      else if (e.key === " ") {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [started, at, go, close]);

  // Numbers count up to themselves as their card arrives.
  useLayoutEffect(() => {
    if (!box.current || reducedMotion()) return;
    const els = Array.from(box.current.querySelectorAll<HTMLElement>(".wr-n"));
    if (!els.length) return;
    const finals = els.map((el) => el.textContent ?? "");
    const start = performance.now() + 380;
    let raf = 0;
    const frame = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 1500));
      const e = 1 - (1 - t) ** 3;
      els.forEach((el, i) => (el.textContent = t >= 1 ? finals[i] : fmtNumber(Number(el.dataset.to) * e, el.dataset.fmt ?? "int")));
      if (t < 1) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      els.forEach((el, i) => (el.textContent = finals[i]));
    };
  }, [html]);

  const name = `moonlet-${year}-${id ?? "intro"}${id === "card" ? `-${fmt}` : ""}.png`;
  const png = () => renderPng(html, w, h, big);
  const copy = async () => {
    setBusy(true);
    setPaused(true);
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
    setPaused(true);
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

  return (
    <div className={`wr-player${held ? " wr-paused" : ""}${closing ? " closing" : ""}`} role="dialog" aria-modal="true" aria-label={`Your ${year} recap`}>
      <div className="wr-drag" data-tauri-drag-region />
      <button className="wr-x" aria-label="Close" onClick={close}>
        <Icon id="i-x" />
      </button>
      <div className="wr-stage">
        <div className="wr-bars" style={{ width: w * scale, visibility: started ? "visible" : "hidden" }}>
          {(started ? ids : ["hello" as SlideId]).map((x, k) => (
            <button key={x} className={k < at ? "past" : k === at ? `on${x === "card" ? " held" : ""}` : ""} aria-label={`Card ${k + 1} of ${ids.length}`} aria-current={k === at} onClick={tapped(() => go(k))}>
              <i key={k === at ? `${x} on ${at}` : x} style={{ ["--dur" as string]: `${DWELL[x] ?? DWELL_MS}ms` }} onAnimationEnd={() => k === at && started && !last && go(k + 1)} />
            </button>
          ))}
        </div>
        <div className="wr-box" ref={box} style={{ width: w * scale, height: h * scale, ["--s" as string]: scale }}>
          <div className="wr-swap" key={`${id ?? "intro"} ${cardFmt}`}>
            <Html className="wr-scale" style={{ transform: `scale(${scale})` }} html={html} />
          </div>
          {started && (
            <div className={`wr-hit${last ? " last" : ""}`}>
              <span onClick={tapped(() => go(at - 1))} />
              <span onClick={tapped(() => !last && go(at + 1))} />
            </div>
          )}
        </div>
        <div className="wr-ctl">
          {!started ? (
            <button className="wr-btn primary" disabled={!ids.length} onClick={begin}>
              {failed ? "Couldn't read your year" : !data ? "Getting your year ready" : ids.length ? "Let's go" : "Not enough yet"}
            </button>
          ) : (
            <>
              <button className="wr-btn round" aria-label="Back" disabled={at === 0} onClick={() => go(at - 1)}>
                <Arrow back />
              </button>
              <button className="wr-btn round" aria-label={paused ? "Play" : "Pause"} onClick={() => setPaused((p) => !p)}>
                {paused ? (
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                    <path d="M3 1.8v8.4L10 6z" fill="currentColor" />
                  </svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                    <path d="M3 2v8M9 2v8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                )}
              </button>
              {last ? (
                <button className="wr-btn" onClick={() => go(0)}>
                  Watch again
                </button>
              ) : (
                <button className="wr-btn round" aria-label="Next" onClick={() => go(at + 1)}>
                  <Arrow />
                </button>
              )}
              <span className="wr-sep" />
              <button className="wr-btn" disabled={busy} onClick={() => void save()}>
                Save image
              </button>
              <button className="wr-btn" disabled={busy} onClick={() => void copy()}>
                Copy
              </button>
              <span className="wr-sep" />
              {id === "card" && (
                <div className="wr-seg" role="group" aria-label="Size">
                  <button className={fmt === "story" ? "on" : ""} onClick={() => setFmt("story")}>
                    Story
                  </button>
                  <button className={fmt === "post" ? "on" : ""} onClick={() => setFmt("post")}>
                    Post
                  </button>
                </div>
              )}
              <button className={`wr-btn${hideNames ? " on" : ""}`} aria-pressed={hideNames} onClick={() => setHideNames((v) => !v)}>
                Hide names
              </button>
              {playing && (
                <button className="wr-btn round" aria-label={muted ? "Sound on" : "Sound off"} aria-pressed={!muted} onClick={() => setMuted((m) => !m)}>
                  <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M2.5 6h2.2L8 3v10L4.7 10H2.5z" fill="currentColor" />
                    {muted ? <path d="M11 6l4 4M15 6l-4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /> : <path d="M10.8 5.4a3.6 3.6 0 0 1 0 5.2M12.6 3.8a6 6 0 0 1 0 8.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />}
                  </svg>
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {note && <div className={`wr-msg${note.ok ? "" : " bad"}`}>{note.text}</div>}
    </div>
  );
}
