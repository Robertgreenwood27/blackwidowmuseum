/**
 * THEMES — one architecture per vault, so a room says where you are before
 * any placard does. Every gallery is built by the same code (bays, portals,
 * placards); a theme changes only its proportions, its light and the one
 * feature that gives it character.
 *
 * The house rules still hold everywhere: darkness, silk, and one red,
 * rationed like the hourglass. No theme gets a red of its own except Venom,
 * which earns exactly one drop.
 */
export type Feature = "web" | "ribs" | "lab" | "silk" | "rings" | "sacs" | "cabinet" | "beams";
export type FloorPattern = "stone" | "tiles" | "boards" | "terrazzo" | "slate";

export type Theme = {
  name: string;
  /** gallery width and ceiling height, metres */
  width: number;
  height: number;
  wall: number;
  floor: number;
  ceiling: number;
  /** colour of the gallery light (hemisphere sky + key) */
  light: number;
  lightIntensity: number;
  /** colour of the soft washes behind each plate */
  wash: number;
  washOpacity: number;
  fog: number;
  fogDensity: number;
  pattern: FloorPattern;
  feature: Feature;
  /** where the centrepiece goes, if any */
  centrepiece: "widow" | "drop" | null;
};

const base: Omit<Theme, "name" | "feature" | "pattern"> = {
  width: 10,
  height: 5,
  wall: 0x1b181c,
  floor: 0x0f0e10,
  ceiling: 0x09080a,
  light: 0xe8e2d6,
  lightIntensity: 1.1,
  wash: 0xece6d9,
  washOpacity: 0.11,
  fog: 0x050506,
  fogDensity: 0.035,
  centrepiece: null,
};

export const THEMES: Record<string, Theme> = {
  rotunda: { ...base, name: "The Rotunda", height: 11, feature: "web", pattern: "slate", fogDensity: 0.022, centrepiece: "widow", lightIntensity: 1.7, washOpacity: 0.16, wall: 0x1e1b1f },
  // anatomical theatre: ribbed vault overhead, the specimen in the middle
  body: { ...base, name: "Anatomical theatre", height: 5.6, feature: "ribs", pattern: "stone", wall: 0x1d191b, centrepiece: "widow" },
  // laboratory: cool light, tiled floor, a grid of ceiling lamps, one drop of red
  venom: { ...base, name: "Laboratory", height: 4.4, feature: "lab", pattern: "tiles", light: 0xd9e2ec, wash: 0xdfe8f2, wall: 0x16181b, centrepiece: "drop" },
  // a room strung with silk, gumfoot lines dropping to the floor
  web: { ...base, name: "Silk room", height: 6.2, feature: "silk", pattern: "slate", wall: 0x141316, fogDensity: 0.045 },
  // senses: darkest room; the floor carries vibration
  senses: { ...base, name: "Listening room", height: 4.6, feature: "rings", pattern: "terrazzo", wall: 0x111013, lightIntensity: 0.7, washOpacity: 0.14 },
  // life cycle: egg-sac lanterns hanging on threads
  life: { ...base, name: "Nursery", height: 5.4, feature: "sacs", pattern: "stone", light: 0xf0e6d2, wash: 0xf2e7cf, wall: 0x1c1a19 },
  // genus: a long cabinet of species, panelled and railed in brass
  genus: { ...base, name: "Cabinet of species", height: 4.8, feature: "cabinet", pattern: "boards", wall: 0x1a1513, light: 0xf1e3cc, wash: 0xf1e3cc },
  // humans: a house — timber beams, warm lamplight
  humans: { ...base, name: "The house", height: 4.2, feature: "beams", pattern: "boards", wall: 0x201b18, light: 0xf4dcb8, wash: 0xf6dcb5, lightIntensity: 1.25 },
};

export const themeFor = (key: string): Theme => THEMES[key] ?? { ...base, name: key, feature: "ribs", pattern: "stone" };

/** Halls are side galleries of their vault: same language, more intimate. */
export const hallsTheme = (t: Theme): Theme => ({
  ...t,
  width: 8,
  height: Math.max(3.9, t.height - 0.9),
  centrepiece: null,
});
