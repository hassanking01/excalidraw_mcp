export type Element = Record<string, any>;

/** Excalidraw-style palette. `stroke` is the line colour, `bg` the pastel fill. */
export const COLORS: Record<string, { stroke: string; bg: string }> = {
  gray: { stroke: "#495057", bg: "#e9ecef" },
  blue: { stroke: "#1971c2", bg: "#a5d8ff" },
  green: { stroke: "#2f9e44", bg: "#b2f2bb" },
  red: { stroke: "#e03131", bg: "#ffc9c9" },
  orange: { stroke: "#f08c00", bg: "#ffd8a8" },
  yellow: { stroke: "#e67700", bg: "#ffec99" },
  purple: { stroke: "#9c36b5", bg: "#eebefa" },
  teal: { stroke: "#0c8599", bg: "#99e9f2" },
  pink: { stroke: "#c2255c", bg: "#fcc2d7" },
  black: { stroke: "#1e1e1e", bg: "transparent" },
  white: { stroke: "#1e1e1e", bg: "#ffffff" },
  transparent: { stroke: "#1e1e1e", bg: "transparent" },
};

export const DARK = "#1e1e1e";
export const MUTED = "#495057";

/** Font families known to Excalidraw: 5 = Excalifont (hand-drawn, default), 2 = Helvetica, 3 = Cascadia (code). */
export const FONT_HAND = 5;
export const FONT_NORMAL = 2;
export const FONT_CODE = 3;

export function resolveFontFamily(v: unknown, fallback = FONT_HAND): number {
  if (typeof v === "number" && [1, 2, 3, 5, 6, 7, 8, 9].includes(v)) return v;
  if (typeof v === "string") {
    const s = v.toLowerCase();
    if (s === "normal" || s === "helvetica" || s === "sans" || s === "clean") return FONT_NORMAL;
    if (s === "code" || s === "mono" || s === "cascadia") return FONT_CODE;
    if (s === "hand" || s === "excalifont" || s === "virgil" || s === "sketch") return FONT_HAND;
    const n = Number(v);
    if ([1, 2, 3, 5, 6, 7, 8, 9].includes(n)) return n;
  }
  return fallback;
}

export function resolveColor(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (!s) return undefined;
  if (s.startsWith("#")) return s;
  if (/^rgba?\(/i.test(s)) return s;
  return COLORS[s.toLowerCase()]?.stroke ?? COLORS[s.toLowerCase()]?.bg;
}

export function resolveBg(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (!s) return undefined;
  if (s === "none" || s === "transparent") return "transparent";
  if (s.startsWith("#") || /^rgba?\(/i.test(s)) return s;
  return COLORS[s.toLowerCase()]?.bg;
}

export const SHAPE_ALIASES: Record<string, string> = {
  rect: "rectangle",
  box: "rectangle",
  rounded: "rectangle",
  square: "rectangle",
  ellipse: "ellipse",
  oval: "ellipse",
  circle: "ellipse",
  diamond: "diamond",
  decision: "diamond",
  rhombus: "diamond",
  note: "note",
  sticky: "note",
  text: "text",
  arrow: "arrow",
  line: "line",
  freedraw: "freedraw",
  draw: "freedraw",
  frame: "frame",
};

export function normalizeShape(v: unknown): string {
  if (typeof v !== "string") return "rectangle";
  return SHAPE_ALIASES[v.trim().toLowerCase()] ?? v.trim().toLowerCase();
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export function num(v: unknown, fallback: number): number {
  const n = typeof v === "string" ? Number(v) : (v as number);
  return typeof n === "number" && Number.isFinite(n) ? n : fallback;
}

export function round(n: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}