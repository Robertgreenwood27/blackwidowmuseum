/**
 * THE FLOOR PLAN — the catalogue, read as architecture.
 *
 * The website's rule "folders are the floor plan" is taken literally:
 *
 *   the museum root            → the Rotunda (one door per vault)
 *   a vault                    → a gallery; its exhibits hang in bays
 *   an exhibit with halls      → a doorway in its parent's gallery, leading
 *                                to its own, smaller gallery of halls
 *   any other exhibit          → a bay: framed plate + placard
 *
 * Nothing here is drawn; this is pure data, built on the server from the
 * validated catalogue and shipped to the walkthrough as one static JSON
 * file (src/app/vr/plan.json). Presentation (sizes, themes, lighting) is
 * decided by src/vr/engine/, just as src/stage/ decides it for the website.
 */
import { catalogue, type Catalogue } from "@/museum/catalogue";
import { roman, shortAccession } from "@/museum/format";
import { mediaUrl } from "@/museum/media";
import type { ExhibitNode } from "@/museum/schema";

import { EXTERNAL_DOORS } from "./externals";
import { ROTUNDA, type Bay, type Plan, type PlanText, type Room } from "./types";

export type { Bay, Plan, PlanText, Room };
export { ROTUNDA };

const str = (v: string | number) => (typeof v === "number" ? v.toLocaleString("en-US") : v);

/*
 * The catalogue is read ONCE per plan and walked from that snapshot. In dev,
 * catalogue() re-reads every exhibit.yaml on each call (so edits show up
 * live); the shared helpers (children(), ancestry()…) each call it, which
 * is fine for one page but far too slow for a walk over the whole museum.
 */
let cat: Catalogue;
const byId = (id: string) => cat.byId.get(id)!;
const children = (n: ExhibitNode) => n.childIds.map(byId);
const descendants = (n: ExhibitNode): ExhibitNode[] => children(n).flatMap((c) => [c, ...descendants(c)]);
const ancestry = (n: ExhibitNode): ExhibitNode[] => (n.parentId ? [...ancestry(byId(n.parentId)), n] : [n]);

function text(n: ExhibitNode): PlanText {
  const img = n.media.find((m) => m.kind === "image");
  const parent = n.parentId ? byId(n.parentId) : null;
  let hall: string | undefined;
  if (parent && parent.depth > 1) {
    const sibs = children(parent);
    hall = `Hall ${roman(sibs.findIndex((s) => s.id === n.id) + 1)} of ${roman(sibs.length)} · ${parent.title}`;
  }
  const keys = new Set<string>();
  n.figures.forEach((f) => f.sources.forEach((k) => keys.add(k)));
  n.observations.forEach((o) => o.sources.forEach((k) => keys.add(k)));
  return {
    id: n.id,
    href: n.href,
    accession: shortAccession(n.accession),
    title: n.title,
    kicker: n.kicker,
    summary: n.summary,
    figures: n.figures.map((f) => ({ value: str(f.value), unit: f.unit, label: f.label, note: f.note })),
    observations: n.observations.map((o) => ({ text: o.text, debated: o.confidence === "debated" })),
    terms: n.terms,
    sources: keys.size,
    image: img && mediaUrl(img.src) ? { src: mediaUrl(img.src), alt: img.alt, pending: img.review === "pending", generated: img.generated } : undefined,
    hall,
  };
}

function bay(n: ExhibitNode): Bay {
  if (n.status !== "open") {
    return { kind: "planned", id: n.id, accession: shortAccession(n.accession), title: n.title, kicker: n.kicker };
  }
  const kids = children(n);
  if (kids.length) return { kind: "door", target: n.id, halls: kids.length, ...text(n) };
  return { kind: "case", ...text(n) };
}

/** Open exhibits first, in order; then the cases still in preparation (as on the vault page). */
const ordered = (list: ExhibitNode[]) => [
  ...list.filter((e) => e.status === "open"),
  ...list.filter((e) => e.status !== "open"),
];

export function buildPlan(): Plan {
  cat = catalogue();
  const { vaults } = cat;
  const rooms: Record<string, Room> = {};
  const where: Record<string, string> = {};

  rooms[ROTUNDA] = {
    id: ROTUNDA,
    kind: "rotunda",
    theme: "rotunda",
    intro: null,
    bays: vaults.map((v, i) => ({ kind: "door" as const, target: v.id, halls: children(v).length, ...text(v), hall: `Vault ${roman(i + 1)}` })),
    back: null,
    onward: null,
  };

  const addRoom = (n: ExhibitNode) => {
    const vaultIdx = vaults.findIndex((v) => v.id === n.vaultId);
    const parent = n.parentId ? byId(n.parentId) : null;
    const kids = ordered(children(n));
    const next = n.depth === 1 ? vaults[(vaultIdx + 1) % vaults.length] : null;
    rooms[n.id] = {
      id: n.id,
      kind: n.depth === 1 ? "vault" : "halls",
      theme: n.vaultId,
      numeral: roman(vaultIdx + 1),
      intro: text(n),
      bays: kids.map(bay),
      back: parent ? { room: parent.id, title: parent.title } : { room: ROTUNDA, title: "The Rotunda" },
      onward: next && next.id !== n.id ? { room: next.id, title: next.title } : null,
    };
    where[n.id] = n.id;
    for (const k of kids) {
      where[k.id] ??= n.id;
      if (k.status === "open" && k.childIds.length) addRoom(k);
    }
  };
  vaults.forEach(addRoom);

  // doors out of the building open after a room's own exhibits
  for (const d of EXTERNAL_DOORS) {
    if (!rooms[d.room]) continue;
    rooms[d.room].bays.push({ kind: "external", ...d });
    where[d.id] = d.room; // /vr?at=external.vesper brings a returning visitor back to that door
  }

  // deep links into planned sub-folders still resolve to the nearest room
  for (const n of cat.byId.values()) {
    if (where[n.id]) continue;
    const room = ancestry(n).reverse().find((a) => rooms[a.id]);
    if (room) where[n.id] = room.id;
  }

  const all = vaults.flatMap((v) => descendants(v));
  return {
    rooms,
    where,
    stats: {
      vaults: vaults.length,
      open: all.filter((e) => e.status === "open").length,
      observations: all.reduce((s, e) => s + e.observations.length, 0),
    },
  };
}
