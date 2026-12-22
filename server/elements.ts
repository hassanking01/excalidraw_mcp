import {
  COLORS,
  DARK,
  FONT_HAND,
  FONT_NORMAL,
  FONT_CODE,
  resolveBg,
  resolveColor,
  resolveFontFamily,
  normalizeShape,
  clamp,
  num,
  round,
  type Element,
} from "./constants.js";

let seqCounter = 0;

export function randInt(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

/** Short, unique-ish generated id (server only guarantees uniqueness, not readability). */
export function uid(prefix = "el"): string {
  seqCounter += 1;
  return `${prefix}-${seqCounter.toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;
}

export const LINE_HEIGHT = 1.25;

function charWeight(ch: string, family: number): number {
  const cp = ch.codePointAt(0)!;
  if (cp > 0x2e80) return 1.0; // CJK & friends
  if (ch === " ") return 0.3;
  if (/[ilI.,:;'|!`]/.test(ch)) return 0.33;
  if (/[mwMW@]/.test(ch)) return 0.92;
  if (/[A-Z]/.test(ch)) return 0.68;
  if (/[0-9]/.test(ch)) return 0.58;
  if (/[a-z]/.test(ch)) return family === 2 ? 0.54 : 0.56;
  if (/[^a-zA-Z0-9]/.test(ch)) return 0.5;
  return 0.58;
}

export function lineWidth(line: string, fontSize: number, fontFamily: number): number {
  let w = 0;
  for (const ch of Array.from(line)) w += charWeight(ch, fontFamily);
  return w * fontSize;
}

export interface MeasuredText {
  text: string;
  lines: string[];
  width: number;
  height: number;
}

/** Estimate text dimensions for Excalidraw fonts and optionally word-wrap to maxWidth. */
export function measureText(
  raw: string,
  fontSize = 20,
  fontFamily = FONT_HAND,
  maxWidth?: number,
): MeasuredText {
  const source = String(raw ?? "").replace(/\r/g, "");
  const out: string[] = [];
  for (const para of source.split("\n")) {
    if (!maxWidth || lineWidth(para, fontSize, fontFamily) <= maxWidth) {
      out.push(para);
      continue;
    }
    const words = para.split(/\s+/).filter((w) => w.length > 0);
    if (!words.length) {
      out.push("");
      continue;
    }
    let cur = "";
    for (const word of words) {
      const trial = cur ? `${cur} ${word}` : word;
      if (lineWidth(trial, fontSize, fontFamily) <= maxWidth) {
        cur = trial;
        continue;
      }
      if (cur) {
        out.push(cur);
        cur = "";
      }
      if (lineWidth(word, fontSize, fontFamily) <= maxWidth) {
        cur = word;
        continue;
      }
      // hard-break a word that is longer than the line
      let part = "";
      for (const ch of Array.from(word)) {
        if (part && lineWidth(part + ch, fontSize, fontFamily) > maxWidth) {
          out.push(part);
          part = ch;
        } else {
          part += ch;
        }
      }
      cur = part;
    }
    if (cur) out.push(cur);
  }
  const lines = out.length ? out : [""];
  const width = Math.max(1, ...lines.map((l) => lineWidth(l, fontSize, fontFamily)));
  const height = Math.max(1, lines.length) * LINE_HEIGHT * fontSize;
  return {
    text: lines.join("\n"),
    lines,
    width: Math.ceil(width),
    height: Math.ceil(height),
  };
}

export function baseElement(type: string, opts: Record<string, any> = {}): Element {
  return {
    id: opts.id ?? uid(type),
    type,
    x: opts.x ?? 0,
    y: opts.y ?? 0,
    width: opts.width ?? 0,
    height: opts.height ?? 0,
    angle: opts.angle ?? 0,
    strokeColor: opts.strokeColor ?? DARK,
    backgroundColor: opts.backgroundColor ?? "transparent",
    fillStyle: opts.fillStyle ?? "solid",
    strokeWidth: opts.strokeWidth ?? 2,
    strokeStyle: opts.strokeStyle ?? "solid",
    roughness: opts.roughness ?? 1,
    opacity: opts.opacity ?? 100,
    roundness: opts.roundness ?? null,
    seed: randInt(),
    version: opts.version ?? 1,
    versionNonce: randInt(),
    index: null,
    isDeleted: false,
    groupIds: opts.groupIds ?? [],
    frameId: opts.frameId ?? null,
    boundElements: opts.boundElements ?? null,
    updated: Date.now(),
    link: opts.link ?? null,
    locked: opts.locked ?? false,
  };
}

/** Clone an element with bumped version fields (for edits). */
export function bump(el: Element, patch: Record<string, any> = {}): Element {
  return {
    ...el,
    ...patch,
    version: (el.version ?? 1) + 1,
    versionNonce: randInt(),
    updated: Date.now(),
  };
}

function shapeRoundness(shape: string): Element["roundness"] {
  if (shape === "rectangle" || shape === "note") return { type: 3 };
  if (shape === "diamond") return { type: 2 };
  return null;
}

export interface NodeSize {
  width: number;
  height: number;
  fontSize: number;
  fontFamily: number;
}

export function nodeTextMaxWidth(shape: string, boxWidth: number): number {
  if (shape === "diamond") return Math.max(40, boxWidth * 0.58);
  if (shape === "ellipse") return Math.max(40, boxWidth * 0.7);
  return Math.max(40, boxWidth - 32);
}

/** Two-pass size estimation using the actual wrapped label height. */
export function estimateNodeSize(spec: Record<string, any>): NodeSize {
  const shape = normalizeShape(spec.shape);
  const fontSize = num(spec.fontSize, 20);
  const fontFamily = resolveFontFamily(spec.fontFamily, FONT_HAND);
  const label = String(spec.label ?? spec.text ?? "");
  const natural = measureText(label, fontSize, fontFamily);
  const explicitW = num(spec.w ?? spec.width, NaN);
  const explicitH = num(spec.h ?? spec.height, NaN);

  let width: number;
  if (Number.isFinite(explicitW) && explicitW > 0) {
    width = explicitW;
  } else {
    const pad = shape === "diamond" ? 1.45 : shape === "ellipse" ? 1.3 : 1;
    const basePad = shape === "diamond" ? 64 : 64;
    width = clamp(natural.width * pad + basePad, shape === "diamond" ? 170 : 140, shape === "diamond" ? 380 : 340);
  }

  const wrapped = measureText(label, fontSize, fontFamily, nodeTextMaxWidth(shape, width));
  let height: number;
  if (Number.isFinite(explicitH) && explicitH > 0) {
    height = explicitH;
  } else {
    const extra = shape === "diamond" ? 1.45 : shape === "ellipse" ? 1.35 : 1;
    const pad = shape === "diamond" ? 46 : 40;
    height = clamp(wrapped.height * extra + pad, shape === "diamond" ? 96 : 64, 480);
  }

  return { width: round(width), height: round(height), fontSize, fontFamily };
}

/**
 * Build a labeled shape (container) plus its bound text child.
 * The returned text is undefined when there is no label.
 */
export function buildNode(
  spec: Record<string, any>,
  box: { x: number; y: number; width: number; height: number },
  ids: { id: string; textId?: string },
): { node: Element; text?: Element } {
  const shapeRaw = normalizeShape(spec.shape);
  const shape = shapeRaw === "note" ? "rectangle" : shapeRaw;
  const fontSize = num(spec.fontSize, 20);
  const fontFamily = resolveFontFamily(spec.fontFamily, FONT_HAND);
  const paletteName = typeof spec.color === "string" && COLORS[spec.color.toLowerCase()] ? spec.color.toLowerCase() : "blue";
  const palette = COLORS[paletteName] ?? COLORS.blue;
  let strokeColor = resolveColor(spec.stroke ?? spec.strokeColor) ?? palette.stroke;
  let backgroundColor = resolveBg(spec.bg ?? spec.fill ?? spec.backgroundColor) ?? palette.bg;
  if (shapeRaw === "note") {
    strokeColor = resolveColor(spec.stroke ?? spec.strokeColor) ?? COLORS.yellow.stroke;
    backgroundColor = resolveBg(spec.bg ?? spec.fill ?? spec.backgroundColor) ?? COLORS.yellow.bg;
  }
  const groupIds: string[] = spec.group ? [String(spec.group)] : [];
  const label = spec.label !== undefined ? String(spec.label) : spec.text !== undefined ? String(spec.text) : "";

  const node: Element = baseElement(shape, {
    id: ids.id,
    x: round(box.x),
    y: round(box.y),
    width: round(box.width),
    height: round(box.height),
    strokeColor,
    backgroundColor,
    fillStyle: spec.fillStyle ?? "solid",
    strokeWidth: num(spec.strokeWidth, 2),
    strokeStyle: spec.strokeStyle ?? "solid",
    roughness: num(spec.roughness, 1),
    opacity: num(spec.opacity, 100),
    roundness: spec.roundness === null ? null : shapeRoundness(shape),
    groupIds,
    angle: num(spec.angle, 0),
    link: spec.link ?? null,
    locked: spec.locked ?? false,
  });

  const textId = ids.textId ?? uid("t");
  if (label && ids.textId) {
    const m = measureText(label, fontSize, fontFamily, nodeTextMaxWidth(shape, box.width));
    const textColor = resolveColor(spec.textColor) ?? DARK;
    const text: Element = baseElement("text", {
      id: textId,
      x: round(box.x + (box.width - m.width) / 2),
      y: round(box.y + (box.height - m.height) / 2),
      width: m.width,
      height: m.height,
      strokeColor: textColor,
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 1,
      strokeStyle: "solid",
      roughness: 0,
      opacity: num(spec.opacity, 100),
      roundness: null,
      groupIds,
      angle: 0,
    });
    text.text = m.text;
    text.originalText = m.text;
    text.fontSize = fontSize;
    text.fontFamily = fontFamily;
    text.textAlign = "center";
    text.verticalAlign = "middle";
    text.containerId = node.id;
    text.autoResize = false;
    text.lineHeight = LINE_HEIGHT;
    node.boundElements = [{ type: "text", id: textId }];
    return { node, text };
  }
  return { node };
}

/** Standalone (unbound) text element. Wraps when `width`/`maxWidth` is given. */
export function buildText(spec: Record<string, any>, id: string): Element {
  const fontSize = num(spec.fontSize, 20);
  const fontFamily = resolveFontFamily(spec.fontFamily, FONT_HAND);
  const raw = String(spec.text ?? spec.label ?? "");
  const wrapW = num(spec.width ?? spec.maxWidth, NaN);
  const m = measureText(raw, fontSize, fontFamily, Number.isFinite(wrapW) && wrapW > 0 ? wrapW : undefined);
  const color = resolveColor(spec.color ?? spec.textColor ?? spec.strokeColor) ?? DARK;
  const el = baseElement("text", {
    id,
    x: round(num(spec.x, 0)),
    y: round(num(spec.y, 0)),
    width: m.width,
    height: m.height,
    strokeColor: color,
    backgroundColor: "transparent",
    strokeWidth: 1,
    roughness: 0,
    opacity: num(spec.opacity, 100),
    roundness: null,
    groupIds: spec.group ? [String(spec.group)] : [],
    angle: num(spec.angle, 0),
  });
  el.text = m.text;
  el.originalText = m.text;
  el.fontSize = fontSize;
  el.fontFamily = fontFamily;
  el.textAlign = spec.textAlign ?? spec.align ?? "left";
  el.verticalAlign = "top";
  el.containerId = null;
  el.autoResize = false;
  el.lineHeight = LINE_HEIGHT;
  return el;
}

export interface LinearOpts {
  id: string;
  strokeColor?: string;
  strokeWidth?: number;
  strokeStyle?: string;
  roughness?: number;
  opacity?: number;
  roundness?: any;
  startBinding?: any;
  endBinding?: any;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
  groupIds?: string[];
  locked?: boolean;
  link?: string | null;
}

function absoluteToLinear(kind: "arrow" | "line", absPts: Array<[number, number]>, opts: LinearOpts): Element {
  const minX = Math.min(...absPts.map((p) => p[0]));
  const minY = Math.min(...absPts.map((p) => p[1]));
  const maxX = Math.max(...absPts.map((p) => p[0]));
  const maxY = Math.max(...absPts.map((p) => p[1]));
  const points = absPts.map(([x, y]) => [round(x - minX), round(y - minY)]);
  const el = baseElement(kind, {
    id: opts.id,
    x: round(minX),
    y: round(minY),
    width: Math.max(0, round(maxX - minX)),
    height: Math.max(0, round(maxY - minY)),
    strokeColor: opts.strokeColor ?? DARK,
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: opts.strokeWidth ?? 2,
    strokeStyle: opts.strokeStyle ?? "solid",
    roughness: opts.roughness ?? 1,
    opacity: opts.opacity ?? 100,
    roundness: opts.roundness === undefined ? (absPts.length > 2 ? null : { type: 2 }) : opts.roundness,
    groupIds: opts.groupIds ?? [],
    locked: opts.locked ?? false,
    link: opts.link ?? null,
  });
  el.points = points;
  el.lastCommittedPoint = null;
  el.startBinding = opts.startBinding ?? null;
  el.endBinding = opts.endBinding ?? null;
  el.startArrowhead = kind === "arrow" ? (opts.startArrowhead ?? null) : null;
  el.endArrowhead = kind === "arrow" ? (opts.endArrowhead === undefined ? "arrow" : opts.endArrowhead) : null;
  if (kind === "arrow") el.elbowed = false;
  return el;
}

export function buildLinearFromAbs(
  kind: "arrow" | "line",
  absPts: Array<[number, number]>,
  opts: LinearOpts,
): Element {
  return absoluteToLinear(kind, absPts, opts);
}

export function buildFreedraw(
  absPts: Array<[number, number]>,
  opts: { id: string; strokeColor?: string; strokeWidth?: number; opacity?: number; roughness?: number; simulatePressure?: boolean },
): Element {
  const pts = absPts.length === 1 ? ([absPts[0], [absPts[0][0] + 0.01, absPts[0][1] + 0.01]] as Array<[number, number]>) : absPts;
  const el = absoluteToLinear("line", pts, {
    id: opts.id,
    strokeColor: opts.strokeColor,
    strokeWidth: opts.strokeWidth ?? 2,
    opacity: opts.opacity ?? 100,
    roughness: opts.roughness ?? 1,
    roundness: null,
  });
  el.type = "freedraw";
  delete el.startArrowhead;
  delete el.endArrowhead;
  delete el.startBinding;
  delete el.endBinding;
  el.pressures = el.points.map(() => 0.5);
  el.simulatePressure = opts.simulatePressure ?? false;
  el.lastCommittedPoint = null;
  return el;
}

function center(el: Element): { x: number; y: number } {
  return { x: el.x + el.width / 2, y: el.y + el.height / 2 };
}

/** Point on the border of `el` in the direction of `toward`, pushed out by `gap`. */
export function borderPoint(
  el: Element,
  toward: { x: number; y: number },
  gap = 6,
): { x: number; y: number; focus: number } {
  const c = center(el);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return { x: c.x, y: c.y, focus: 0 };
  const ux = dx / len;
  const uy = dy / len;
  const hw = Math.max(1, el.width / 2 + gap);
  const hh = Math.max(1, el.height / 2 + gap);
  const tx = hw / Math.max(1e-6, Math.abs(ux));
  const ty = hh / Math.max(1e-6, Math.abs(uy));
  const t = Math.min(tx, ty);
  const x = c.x + ux * t;
  const y = c.y + uy * t;
  const focus =
    tx <= ty ? clamp((y - c.y) / Math.max(1, el.height / 2), -0.95, 0.95) : clamp((x - c.x) / Math.max(1, el.width / 2), -0.95, 0.95);
  return { x, y, focus };
}

export function sidePoint(el: Element, side: "left" | "right" | "top" | "bottom", gap = 6): { x: number; y: number } {
  const c = center(el);
  if (side === "right") return { x: el.x + el.width + gap, y: c.y };
  if (side === "left") return { x: el.x - gap, y: c.y };
  if (side === "bottom") return { x: c.x, y: el.y + el.height + gap };
  return { x: c.x, y: el.y - gap };
}

function bindingFor(el: Element, focus: number, gap = 6): any {
  return { elementId: el.id, focus: round(focus, 3), gap };
}

export type Routing = "straight" | "elbow" | "below" | "right" | "above" | "far-right";

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ArrowOpts {
  id: string;
  routing?: Routing;
  startSide?: "left" | "right" | "top" | "bottom";
  endSide?: "left" | "right" | "top" | "bottom";
  strokeColor?: string;
  strokeWidth?: number;
  strokeStyle?: string;
  roughness?: number;
  opacity?: number;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
  groupIds?: string[];
  gap?: number;
  /** Bounding box of surrounding boxes; used to route "below"/"above"/"far-right" around everything. */
  outside?: Box;
}

/** Build an arrow (possibly elbow/looping) between two existing elements, with bindings. */
export function buildArrowBetween(src: Element, dst: Element, opts: ArrowOpts): Element | null {
  const gap = opts.gap ?? 6;
  let routing: Routing = opts.routing ?? "straight";

  // self loop
  if (src.id === dst.id) {
    const right = src.x + src.width;
    const top = src.y;
    const s: [number, number] = [right + gap, src.y + src.height * 0.3];
    const abs: Array<[number, number]> = [
      s,
      [right + 42, src.y + src.height * 0.3 - 26],
      [right + 42, top - 44 - gap],
      [src.x + src.width / 2, top - 44 - gap],
      [src.x + src.width / 2, top - gap],
    ];
    const arrow = absoluteToLinear("arrow", abs, {
      id: opts.id,
      strokeColor: opts.strokeColor,
      strokeWidth: opts.strokeWidth,
      strokeStyle: opts.strokeStyle,
      roughness: opts.roughness,
      opacity: opts.opacity,
      roundness: { type: 2 },
      startArrowhead: opts.startArrowhead ?? null,
      endArrowhead: opts.endArrowhead === undefined ? "arrow" : opts.endArrowhead,
      groupIds: opts.groupIds,
      startBinding: bindingFor(src, -0.4, gap),
      endBinding: bindingFor(src, 0, gap),
    });
    return arrow;
  }

  if (opts.startSide && opts.endSide && routing === "straight") {
    const s = sidePoint(src, opts.startSide, gap);
    const e = sidePoint(dst, opts.endSide, gap);
    return absoluteToLinear("arrow", [[s.x, s.y], [e.x, e.y]], {
      id: opts.id,
      strokeColor: opts.strokeColor,
      strokeWidth: opts.strokeWidth,
      strokeStyle: opts.strokeStyle,
      roughness: opts.roughness,
      opacity: opts.opacity,
      startBinding: bindingFor(src, 0, gap),
      endBinding: bindingFor(dst, 0, gap),
      startArrowhead: opts.startArrowhead ?? null,
      endArrowhead: opts.endArrowhead === undefined ? "arrow" : opts.endArrowhead,
      groupIds: opts.groupIds,
    });
  }

  if (routing === "straight") {
    const c1 = center(src);
    const c2 = center(dst);
    const s = borderPoint(src, c2, gap);
    const e = borderPoint(dst, c1, gap);
    const abs: Array<[number, number]> = [
      [s.x, s.y],
      [e.x, e.y],
    ];
    return absoluteToLinear("arrow", abs, {
      id: opts.id,
      strokeColor: opts.strokeColor,
      strokeWidth: opts.strokeWidth,
      strokeStyle: opts.strokeStyle,
      roughness: opts.roughness,
      opacity: opts.opacity,
      startBinding: bindingFor(src, s.focus, gap),
      endBinding: bindingFor(dst, e.focus, gap),
      startArrowhead: opts.startArrowhead ?? null,
      endArrowhead: opts.endArrowhead === undefined ? "arrow" : opts.endArrowhead,
      groupIds: opts.groupIds,
    });
  }

  if (routing === "elbow") {
    const c1 = center(src);
    const c2 = center(dst);
    let startSide = opts.startSide;
    let endSide = opts.endSide;
    if (!startSide || !endSide) {
      const dx = c2.x - c1.x;
      const dy = c2.y - c1.y;
      if (Math.abs(dx) >= Math.abs(dy)) {
        startSide = dx >= 0 ? "right" : "left";
        endSide = dx >= 0 ? "left" : "right";
      } else {
        startSide = dy >= 0 ? "bottom" : "top";
        endSide = dy >= 0 ? "top" : "bottom";
      }
    }
    const s = sidePoint(src, startSide, gap);
    const e = sidePoint(dst, endSide, gap);
    const horizontal = startSide === "left" || startSide === "right";
    const abs: Array<[number, number]> = [];
    if (horizontal) {
      const aligned = Math.abs(s.y - e.y) < 3;
      if (aligned) {
        abs.push([s.x, s.y], [e.x, e.y]);
      } else {
        const midX = (s.x + e.x) / 2;
        abs.push([s.x, s.y], [midX, s.y], [midX, e.y], [e.x, e.y]);
      }
    } else {
      const aligned = Math.abs(s.x - e.x) < 3;
      if (aligned) {
        abs.push([s.x, s.y], [e.x, e.y]);
      } else {
        const midY = (s.y + e.y) / 2;
        abs.push([s.x, s.y], [s.x, midY], [e.x, midY], [e.x, e.y]);
      }
    }
    return absoluteToLinear("arrow", abs, {
      id: opts.id,
      strokeColor: opts.strokeColor,
      strokeWidth: opts.strokeWidth,
      strokeStyle: opts.strokeStyle,
      roughness: opts.roughness,
      opacity: opts.opacity,
      roundness: null,
      startBinding: bindingFor(src, 0, gap),
      endBinding: bindingFor(dst, 0, gap),
      startArrowhead: opts.startArrowhead ?? null,
      endArrowhead: opts.endArrowhead === undefined ? "arrow" : opts.endArrowhead,
      groupIds: opts.groupIds,
    });
  }

  // "below" | "right" | "above": route around the graph
  if (routing === "below" || routing === "above") {
    const s = sidePoint(src, "bottom", gap);
    const e = sidePoint(dst, "bottom", gap);
    const dir = routing === "below" ? 1 : -1;
    const sPt = routing === "below" ? s : sidePoint(src, "top", gap);
    const ePt = routing === "below" ? e : sidePoint(dst, "top", gap);
    const outerLocal = dir > 0 ? Math.max(sPt.y, ePt.y) + 44 : Math.min(sPt.y, ePt.y) - 44;
    const outer = opts.outside
      ? dir > 0
        ? Math.max(opts.outside.maxY + 44, outerLocal)
        : Math.min(opts.outside.minY - 44, outerLocal)
      : outerLocal;
    const abs: Array<[number, number]> = [
      [sPt.x, sPt.y],
      [sPt.x, outer],
      [ePt.x, outer],
      [ePt.x, ePt.y],
    ];
    return absoluteToLinear("arrow", abs, {
      id: opts.id,
      strokeColor: opts.strokeColor,
      strokeWidth: opts.strokeWidth,
      strokeStyle: opts.strokeStyle,
      roughness: opts.roughness,
      opacity: opts.opacity,
      roundness: null,
      startBinding: bindingFor(src, 0, gap),
      endBinding: bindingFor(dst, 0, gap),
      startArrowhead: opts.startArrowhead ?? null,
      endArrowhead: opts.endArrowhead === undefined ? "arrow" : opts.endArrowhead,
      groupIds: opts.groupIds,
    });
  }

  // "far-right" | "right": route around the right side (far-right uses the global outside box)
  {
    const sPt = sidePoint(src, "right", gap);
    const ePt = sidePoint(dst, "right", gap);
    const localOuter = Math.max(src.x + src.width, dst.x + dst.width) + 44 + gap;
    const outer =
      routing === "far-right" && opts.outside ? Math.max(opts.outside.maxX + 44, localOuter) : localOuter;
    const abs: Array<[number, number]> = [
      [sPt.x, sPt.y],
      [outer, sPt.y],
      [outer, ePt.y],
      [ePt.x, ePt.y],
    ];
    return absoluteToLinear("arrow", abs, {
      id: opts.id,
      strokeColor: opts.strokeColor,
      strokeWidth: opts.strokeWidth,
      strokeStyle: opts.strokeStyle,
      roughness: opts.roughness,
      opacity: opts.opacity,
      roundness: null,
      startBinding: bindingFor(src, 0, gap),
      endBinding: bindingFor(dst, 0, gap),
      startArrowhead: opts.startArrowhead ?? null,
      endArrowhead: opts.endArrowhead === undefined ? "arrow" : opts.endArrowhead,
      groupIds: opts.groupIds,
    });
  }
}

/** Bounding box of an element in scene coordinates. */
export function elementBounds(el: Element): { minX: number; minY: number; maxX: number; maxY: number } {
  return { minX: el.x, minY: el.y, maxX: el.x + el.width, maxY: el.y + el.height };
}

export function boundsOf(elements: Element[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const els = elements.filter((e) => e && !e.isDeleted);
  if (!els.length) return null;
  return els.reduce<{ minX: number; minY: number; maxX: number; maxY: number }>(
    (acc, el) => {
      const b = elementBounds(el);
      return {
        minX: Math.min(acc.minX, b.minX),
        minY: Math.min(acc.minY, b.minY),
        maxX: Math.max(acc.maxX, b.maxX),
        maxY: Math.max(acc.maxY, b.maxY),
      };
    },
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
  );
}

/** Label anchors (midpoint of each segment, longest first) for an edge label. */
export function polylineLabelAnchors(el: Element): Array<{ x: number; y: number; horizontal: boolean; length: number }> {
  const abs = (el.points as Array<[number, number]>).map(([px, py]) => [el.x + px, el.y + py] as [number, number]);
  const out: Array<{ x: number; y: number; horizontal: boolean; length: number }> = [];
  for (let i = 0; i < abs.length - 1; i++) {
    const ax = abs[i][0];
    const ay = abs[i][1];
    const bx = abs[i + 1][0];
    const by = abs[i + 1][1];
    const length = Math.hypot(bx - ax, by - ay);
    out.push({ x: (ax + bx) / 2, y: (ay + by) / 2, horizontal: Math.abs(bx - ax) >= Math.abs(by - ay), length });
  }
  return out.sort((a, b) => b.length - a.length);
}

function overlaps(a: Box, b: Box, pad = 4): boolean {
  return !(a.maxX <= b.minX - pad || a.minX >= b.maxX + pad || a.maxY <= b.minY - pad || a.minY >= b.maxY + pad);
}

/**
 * Pick a position for an edge label near the arrow that does not overlap any node box.
 * Returns top-left coordinates for the label text.
 */
export function placeEdgeLabel(
  arrow: Element,
  labelWidth: number,
  labelHeight: number,
  obstacles: Element[],
): { x: number; y: number } {
  const anchors = polylineLabelAnchors(arrow);
  const boxes: Box[] = obstacles.map((o) => ({ minX: o.x, minY: o.y, maxX: o.x + o.width, maxY: o.y + o.height }));
  let fallback: { x: number; y: number } | null = null;
  for (const a of anchors) {
    const candidates: Array<{ x: number; y: number }> = a.horizontal
      ? [
          { x: a.x - labelWidth / 2, y: a.y - labelHeight - 7 },
          { x: a.x - labelWidth / 2, y: a.y + 7 },
        ]
      : [
          { x: a.x + 10, y: a.y - labelHeight / 2 },
          { x: a.x - labelWidth - 10, y: a.y - labelHeight / 2 },
        ];
    for (const c of candidates) {
      if (!fallback) fallback = c;
      const labelBox: Box = { minX: c.x, minY: c.y, maxX: c.x + labelWidth, maxY: c.y + labelHeight };
      if (!boxes.some((b) => overlaps(labelBox, b))) return c;
    }
  }
  return fallback ?? { x: arrow.x, y: arrow.y - labelHeight - 8 };
}

/** Sanitize a user-provided element id. */
export function sanitizeId(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim().replace(/[^A-Za-z0-9_-]/g, "-").replace(/-+/g, "-").slice(0, 48);
  return s || null;
}