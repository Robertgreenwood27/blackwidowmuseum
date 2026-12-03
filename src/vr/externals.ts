/**
 * DOORS OUT OF THE BUILDING — experiences that live on their own sites but
 * open off a gallery, like a museum's annexe across the street.
 *
 * Each appears as a doorway in its room (after the room's own exhibits).
 * Going through leaves the museum; the destination is told where to send
 * visitors back (?from=museum&return=…). Links, not science: nothing here
 * is a fact about widows, so it lives beside the plan rather than in content/.
 */
export type ExternalDoor = {
  id: string;
  /** the gallery it opens off (a room id in the plan) */
  room: string;
  url: string;
  title: string;
  kicker: string;
  /** small print on the lintel */
  note: string;
  /** a frame of what's through the door, glimpsed dimly at the end of the passage */
  glimpse?: string;
};

export const EXTERNAL_DOORS: ExternalDoor[] = [
  {
    id: "external.vesper",
    room: "web",
    url: "https://vesper-kohl-pi.vercel.app/",
    title: "Vesper",
    kicker: "A living widow, in her jar",
    note: "Leaves the museum · a live habitat",
    glimpse: "/vr/vesper-glimpse.webp",
  },
];
