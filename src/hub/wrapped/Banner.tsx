import "./wrapped.css";
import { MASCOT } from "../../mascot";
import { Html } from "../ui";
import { stars } from "../viz";
import { season, seenKey } from "./year";

/** The way into your year: at the top of Overview from 15 December to 15 January, and in History after that. */
export function WrappedBanner({ where, onOpen }: { where: "overview" | "history"; onOpen: () => void }) {
  const s = season();
  if (!s.ready || (where === "overview" ? !s.open : s.open)) return null;
  const seen = !!localStorage.getItem(seenKey(s.year));
  return (
    <section className="tile s6 wr-banner">
      <Html html={stars(18, 100)} />
      <img className="wr-banner-m" src={MASCOT.cheer} alt="" draggable={false} />
      <div className="wr-banner-t">
        <div className="t-lbl">Your {s.year} recap</div>
        <div className="wr-banner-h">Your year with your agents</div>
        <p>{seen ? "Watch it again, or share your card." : "Every agent, the whole year, in a few slides. Made on your computer."}</p>
      </div>
      <button className="btn solid" onClick={onOpen}>
        {seen ? "Watch again" : "Watch"}
      </button>
    </section>
  );
}
