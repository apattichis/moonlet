import claudeMark from "../assets/brands/claude.svg";
import codexMark from "../assets/brands/codex.png";
import cursorMark from "../assets/brands/grok-build.png";
import type { AgentId } from "../types";

const MARKS: Record<AgentId, string> = { claude: claudeMark, codex: codexMark, cursor: cursorMark };

export function AgentMark({ agent, size = 16 }: { agent: AgentId; size?: number }) {
  return <img src={MARKS[agent]} width={size} height={size} alt="" draggable={false} className="mark" data-agent={agent} />;
}
