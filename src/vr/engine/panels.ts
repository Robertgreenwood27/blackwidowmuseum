/**
 * PANELS — museum typography, painted onto canvases and hung as textures.
 *
 * Text in VR must be big and sharp: a placard 1 m wide is drawn at ~1100 px
 * per metre, roughly what a Quest 3 resolves at reading distance. Fonts are
 * the website's own (next/font's Fraunces / Inter Tight / IBM Plex Mono),
 * read from the CSS variables so a font change on the site carries over.
 *
 * A panel is a flow of blocks, measured first and then painted, so its
 * height always fits its text.
 */
import * as THREE from "three";

export type Fonts = { display: string; text: string; mono: string };

export async function loadFonts(): Promise<Fonts> {
  const cs = getComputedStyle(document.documentElement);
  const get = (v: string, fb: string) => cs.getPropertyValue(v).trim() || fb;
  const f: Fonts = {
    display: get("--font-display", "Georgia, serif"),
    text: get("--font-text", "Arial, sans-serif"),
    mono: get("--font-mono", "monospace"),
  };
  await Promise.all(
    [`600 64px ${f.display}`, `italic 400 64px ${f.display}`, `400 32px ${f.text}`, `500 24px ${f.mono}`].map((s) =>
      document.fonts.load(s).catch(() => undefined),
    ),
  );
  return f;
}

export const SILK = "#ece6d9";
export const SILK_2 = "rgba(236,230,217,.62)";
export const SILK_3 = "rgba(236,230,217,.34)";
export const THREAD = "rgba(236,230,217,.13)";
export const SIGNAL = "#e3241c";

export type Block =
  | { t: "label"; text: string; color?: string; size?: number; gap?: number }
  | { t: "title"; text: string; size?: number; gap?: number; italic?: boolean; color?: string }
  | { t: "text"; text: string; size?: number; color?: string; gap?: number; italic?: boolean; font?: "text" | "display" }
  | { t: "rule"; gap?: number; color?: string }
  | { t: "figures"; items: { value: string; unit?: string; label: string; note?: string }[]; cols?: number; size?: number; gap?: number }
  | { t: "list"; items: { text: string; mark?: string; markColor?: string }[]; size?: number; gap?: number; spacing?: number }
  | { t: "terms"; items: { term: string; def: string }[]; size?: number; gap?: number };

type Op = (g: CanvasRenderingContext2D, x: number, y: number) => void;

function wrap(g: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? line + " " + w : w;
    if (g.measureText(test).width > max && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

/** Lays out one column of blocks; returns paint operations and the height used (px). */
function layout(g: CanvasRenderingContext2D, F: Fonts, blocks: Block[], width: number, center = false): { ops: Op[]; height: number } {
  const ax = (x: number) => (center ? x + width / 2 : x);
  const align = (c: CanvasRenderingContext2D) => (c.textAlign = center ? "center" : "left");
  const ops: Op[] = [];
  let y = 0;
  const font = (s: string) => ((g.font = s), s);
  for (const b of blocks) {
    y += b.gap ?? 0;
    switch (b.t) {
      case "label": {
        const size = b.size ?? 22;
        const f = `500 ${size}px ${F.mono}`;
        font(f);
        g.letterSpacing = `${size * 0.14}px`;
        const lines = wrap(g, b.text.toUpperCase(), width);
        g.letterSpacing = "0px";
        const y0 = y;
        ops.push((c, x, oy) => {
          c.font = f;
          c.letterSpacing = `${size * 0.14}px`;
          c.fillStyle = b.color ?? SILK_2;
          align(c);
          lines.forEach((l, i) => c.fillText(l, ax(x), oy + y0 + size + i * size * 1.45));
          c.textAlign = "left";
          c.letterSpacing = "0px";
        });
        y += lines.length * size * 1.45 + size * 0.3;
        break;
      }
      case "title": {
        const size = b.size ?? 64;
        const f = `${b.italic ? "italic 400" : "600"} ${size}px ${F.display}`;
        font(f);
        const lines = wrap(g, b.text, width);
        const y0 = y;
        ops.push((c, x, oy) => {
          c.font = f;
          c.fillStyle = b.color ?? SILK;
          align(c);
          lines.forEach((l, i) => c.fillText(l, ax(x), oy + y0 + size * 0.92 + i * size * 1.06));
          c.textAlign = "left";
        });
        y += lines.length * size * 1.06 + size * 0.18;
        break;
      }
      case "text": {
        const size = b.size ?? 30;
        const fam = b.font === "display" ? F.display : F.text;
        const f = `${b.italic ? "italic " : ""}400 ${size}px ${fam}`;
        font(f);
        const lines = wrap(g, b.text, width);
        const y0 = y;
        ops.push((c, x, oy) => {
          c.font = f;
          c.fillStyle = b.color ?? SILK;
          align(c);
          lines.forEach((l, i) => c.fillText(l, ax(x), oy + y0 + size + i * size * 1.38));
          c.textAlign = "left";
        });
        y += lines.length * size * 1.38 + size * 0.35;
        break;
      }
      case "rule": {
        const y0 = y + 10;
        ops.push((c, x, oy) => {
          c.fillStyle = b.color ?? THREAD;
          c.fillRect(x, oy + y0, width, 2);
        });
        y += 24;
        break;
      }
      case "figures": {
        const cols = b.cols ?? 2;
        const size = b.size ?? 96;
        const colW = (width - (cols - 1) * 32) / cols;
        let rowY = y;
        for (let r = 0; r < b.items.length; r += cols) {
          let rowH = 0;
          b.items.slice(r, r + cols).forEach((it, ci) => {
            const cx = ci * (colW + 32);
            // the numeral shrinks to fit its column
            let vs = size;
            const vf = () => `600 ${vs}px ${F.display}`;
            g.font = vf();
            const unitW = () => (it.unit ? (g.font = `500 ${vs * 0.32}px ${F.mono}`, g.measureText(" " + it.unit).width) : 0);
            while (vs > 36) {
              g.font = vf();
              const w = g.measureText(it.value).width + unitW();
              if (w <= colW) break;
              vs -= 4;
            }
            g.font = vf();
            const vw = g.measureText(it.value).width;
            const fv = vf();
            const labelSize = Math.round(size * 0.27);
            const lf = `400 ${labelSize}px ${F.text}`;
            g.font = lf;
            const lines = wrap(g, it.label, colW);
            const nf = `500 ${Math.round(labelSize * 0.8)}px ${F.mono}`;
            g.font = nf;
            const notes = it.note ? wrap(g, it.note, colW) : [];
            const yy = rowY;
            ops.push((c, x, oy) => {
              c.font = fv;
              c.fillStyle = SILK;
              c.fillText(it.value, x + cx, oy + yy + vs * 0.9);
              if (it.unit) {
                c.font = `500 ${vs * 0.32}px ${F.mono}`;
                c.fillStyle = SILK_2;
                c.fillText(" " + it.unit, x + cx + vw, oy + yy + vs * 0.9);
              }
              c.font = lf;
              c.fillStyle = SILK;
              lines.forEach((l, i) => c.fillText(l, x + cx, oy + yy + vs * 1.05 + labelSize * (1 + i * 1.3)));
              c.font = nf;
              c.fillStyle = SILK_3;
              notes.forEach((l, i) =>
                c.fillText(l, x + cx, oy + yy + vs * 1.05 + labelSize * (1.2 + lines.length * 1.3) + labelSize * 0.8 * (1 + i * 1.3)),
              );
            });
            const h = vs * 1.05 + labelSize * (lines.length * 1.3 + 0.4) + (notes.length ? labelSize * 0.8 * (notes.length * 1.3 + 0.4) : 0);
            rowH = Math.max(rowH, h);
          });
          rowY += rowH + 26;
        }
        y = rowY;
        break;
      }
      case "list": {
        const size = b.size ?? 28;
        const f = `400 ${size}px ${F.text}`;
        g.font = f;
        const indent = size * 1.5;
        for (const it of b.items) {
          const lines = wrap(g, it.text, width - indent);
          const y0 = y;
          ops.push((c, x, oy) => {
            c.font = `500 ${size * 0.72}px ${F.mono}`;
            c.fillStyle = it.markColor ?? SILK_3;
            c.fillText(it.mark ?? "—", x, oy + y0 + size);
            c.font = f;
            c.fillStyle = SILK;
            lines.forEach((l, i) => c.fillText(l, x + indent, oy + y0 + size + i * size * 1.36));
          });
          y += lines.length * size * 1.36 + (b.spacing ?? size * 0.55);
        }
        break;
      }
      case "terms": {
        const size = b.size ?? 26;
        for (const it of b.items) {
          const tf = `italic 400 ${size * 1.08}px ${F.display}`;
          const df = `400 ${size}px ${F.text}`;
          g.font = df;
          const lines = wrap(g, it.def, width);
          const y0 = y;
          ops.push((c, x, oy) => {
            c.font = tf;
            c.fillStyle = SILK;
            c.fillText(it.term, x, oy + y0 + size);
            c.font = df;
            c.fillStyle = SILK_2;
            lines.forEach((l, i) => c.fillText(l, x, oy + y0 + size * 2.3 + i * size * 1.34));
          });
          y += size * 1.3 + lines.length * size * 1.34 + size * 0.7;
        }
        break;
      }
    }
  }
  return { ops, height: y };
}

export type PanelOptions = {
  /** physical width in metres */
  width: number;
  /** pixels per metre (sharpness) */
  ppm?: number;
  /** inner padding, metres */
  pad?: number;
  /** board colour; null = transparent (text straight on the wall) */
  board?: string | null;
  /** hairline border around the board */
  border?: boolean;
  /** extra columns beside the first (each gets an equal share of the width) */
  columns?: Block[][];
  minHeight?: number;
  maxAnisotropy?: number;
  /** centre labels, titles and text (lintels, title walls) */
  center?: boolean;
  /** vertically centre the content when minHeight leaves room */
  middle?: boolean;
};

export type Panel = { mesh: THREE.Mesh; width: number; height: number; dispose: () => void };

const MAX_PX = 4096;

/** Paints blocks into a canvas and returns a plane mesh (origin at its top-left corner). */
export function makePanel(F: Fonts, blocks: Block[], o: PanelOptions): Panel {
  let ppm = o.ppm ?? 1100;
  const cols = [blocks, ...(o.columns ?? [])];
  const scratch = document.createElement("canvas").getContext("2d")!;

  const measure = (p: number) => {
    const pad = (o.pad ?? 0.06) * p;
    const W = Math.round(o.width * p);
    const gutter = cols.length > 1 ? 0.08 * p : 0;
    const colW = (W - pad * 2 - gutter * (cols.length - 1)) / cols.length;
    const scale = p / 1100; // block sizes are authored at 1100 ppm
    scratch.setTransform(1, 0, 0, 1, 0, 0);
    const laid = cols.map((c) => layout(scratch, F, c, colW / scale, o.center));
    const H = Math.max(
      Math.round(Math.max(...laid.map((l) => l.height)) * scale + pad * 2),
      Math.round((o.minHeight ?? 0) * p),
    );
    return { pad, W, H, colW, gutter, scale, laid };
  };

  let m = measure(ppm);
  if (m.H > MAX_PX || m.W > MAX_PX) {
    ppm = ppm * Math.min(MAX_PX / m.H, MAX_PX / m.W);
    m = measure(ppm);
  }
  const { pad, W, H, colW, gutter, scale, laid } = m;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d")!;
  if (o.board !== null) {
    c.fillStyle = o.board ?? "#0c0b0e";
    c.fillRect(0, 0, W, H);
  }
  if (o.border) {
    c.strokeStyle = THREAD;
    c.lineWidth = 3;
    c.strokeRect(1.5, 1.5, W - 3, H - 3);
  }
  c.textBaseline = "alphabetic";
  laid.forEach((l, i) => {
    c.save();
    const slack = o.middle ? (H - pad * 2 - l.height * scale) / 2 : 0;
    c.translate(pad + i * (colW + gutter), pad + slack);
    c.scale(scale, scale);
    l.ops.forEach((op) => op(c, 0, 0));
    c.restore();
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = o.maxAnisotropy ?? 8;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  const w = o.width, h = H / ppm;
  const geo = new THREE.PlaneGeometry(w, h).translate(w / 2, -h / 2, 0);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: o.board === null, toneMapped: false });
  const mesh = new THREE.Mesh(geo, mat);
  return {
    mesh,
    width: w,
    height: h,
    dispose: () => {
      tex.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}

/** A soft radial glow texture, shared by light pools and wall washes. */
let glowTex: THREE.Texture | null = null;
export function glowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.35, "rgba(255,255,255,.45)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}
