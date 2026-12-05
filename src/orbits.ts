import { AGENT_ORDER, type AgentId } from "./types";

/**
 * Where the orbits sit on the orb's 48-unit grid: one per agent shown, inner to outer in
 * AGENT_ORDER (Claude Code, Codex, Cursor). The gaps from the center disc out to the rim stay
 * even, so with three orbits the moonlets are a little smaller.
 *
 *   two:   center 5.6 | 2.6 | moonlets 2.4 on 10.6 | 2.2 | on 17.6 | rim
 *   three: center 5.6 | 1.4 | moonlets 1.8 on 8.8 | 1.4 | on 13.8 | 1.4 | on 18.8 | rim
 */
export interface OrbitLayout {
  /** Orbit radius per agent shown. */
  r: Partial<Record<AgentId, number>>;
  /** Radius of an orbit, inner to outer. */
  radii: number[];
  moon: number;
}

export function orbitLayout(count: number): Omit<OrbitLayout, "r"> {
  if (count >= 3) return { radii: [8.8, 13.8, 18.8], moon: 1.8 };
  if (count === 2) return { radii: [10.6, 17.6], moon: 2.4 };
  return { radii: count === 1 ? [14.1] : [], moon: 2.4 };
}

export function orbitsFor(agents: AgentId[]): OrbitLayout {
  const shown = AGENT_ORDER.filter((a) => agents.includes(a));
  const { radii, moon } = orbitLayout(shown.length);
  return { r: Object.fromEntries(shown.map((a, i) => [a, radii[i]])), radii, moon };
}

/** Neighbouring orbits turn opposite ways, so moonlets never sweep along side by side. */
export const clockwise = (i: number) => i % 2 === 0;
