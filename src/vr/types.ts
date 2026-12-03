/**
 * The floor plan's shape, shared by the server (src/vr/plan.ts builds it)
 * and the browser (src/vr/engine/ walks it). Types and constants only:
 * nothing here may import server code, or the catalogue's filesystem reads
 * would be pulled into the browser bundle.
 */
export type PlanFigure = { value: string; unit?: string; label: string; note?: string };
export type PlanImage = { src: string; alt: string; pending: boolean; generated: boolean };

/** Everything a visitor can read about one exhibit, in the order the plate gives it. */
export type PlanText = {
  id: string;
  href: string;
  accession: string;
  title: string;
  kicker?: string;
  summary?: string;
  figures: PlanFigure[];
  observations: { text: string; debated: boolean }[];
  terms: { term: string; def: string }[];
  sources: number;
  image?: PlanImage;
  /** "Hall III of X · The Hourglass" when this exhibit is a hall. */
  hall?: string;
};

export type Bay =
  | ({ kind: "case" } & PlanText)
  | ({ kind: "door"; target: string; halls: number } & PlanText)
  | { kind: "planned"; id: string; accession: string; title: string; kicker?: string }
  | { kind: "external"; id: string; url: string; title: string; kicker: string; note: string; glimpse?: string };

export type Room = {
  id: string;
  kind: "rotunda" | "vault" | "halls";
  /** Vault id: picks the room's architecture theme. "rotunda" for the root. */
  theme: string;
  /** Vault numeral (I, II …) for vault rooms and their halls. */
  numeral?: string;
  /** The room's own exhibit text, shown on the far wall. */
  intro: PlanText | null;
  bays: Bay[];
  /** Where the entrance door leads (the room this one opens off). */
  back: { room: string; title: string } | null;
  /** A second door on the far wall (vault → next vault). */
  onward: { room: string; title: string } | null;
};

export type Plan = {
  rooms: Record<string, Room>;
  /** exhibit id → the room that holds it (as a bay, or as the room itself) */
  where: Record<string, string>;
  stats: { vaults: number; open: number; observations: number };
};

export const ROTUNDA = "rotunda";
