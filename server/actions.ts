import {
  COLORS,
  DARK,
  FONT_DEFAULT,
  MUTED,
  clamp,
  normalizeShape,
  num,
  resolveBg,
  resolveColor,
  resolveFontFamily,
  round,
  type Element,
} from "./constants.js";
import {
  LINE_HEIGHT,
  baseElement,
  boundsOf,
  buildArrowBetween,
  buildFreedraw,
  buildLinearFromAbs,
  buildNode,
  buildText,
  bump,
  estimateNodeSize,
  lineCrossesObstacles,
  measureText,
  nodeTextMaxWidth,
  placeEdgeLabel,
} from "./elements.js";
import { autoLayout, type Direction, type LayoutEdge } from "./layout.js";
import type { Op, SceneStore } from "./store.js";

const PALETTE_CYCLE = ["blue", "green", "orange", "purple", "teal", "red", "pink", "gray"];
const HEAD_TYPES = new Set([
  "arrow",
  "bar",
  "dot",
  "circle",
  "circle_outline",
  "triangle",
  "triangle_outline",
  "diamond",
  "diamond_outline",
  "crowfoot_one",
  "crowfoot_many",
  "crowfoot_one_or_many",
]);

function normHead(v: any, fallback: string | null): string | null {
  if (v === undefined) return fallback;
  if (v === null || v === false || v === "none") return null;
  if (v === true) return "arrow";
  if (v === "open") return "arrow";
  if (v === "solid" || v === "filled") return "triangle";
  const s = String(v);
  return HEAD_TYPES.has(s) ? s : "arrow";
}

function typeDuration(text: string): number {
  const n = Array.from(text ?? "").length;
  return clamp(Math.round(n * 14), 140, 1800);
}

function polylineLength(el: Element): number {
  const pts: Array<[number, number]> = Array.isArray(el.points) ? el.points : [];
  let len = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  }
  return len;
}

function drawDuration(el: Element): number {
  const len = polylineLength(el);
  if (el.type === "freedraw") return clamp(Math.round(len * 0.75), 240, 1100);
  return clamp(Math.round(len * 0.9), 220, 700);
}

function applySpeed(ops: Op[], speed: any): Op[] {
  const f = speed === "fast" ? 0.65 : speed === "slow" ? 1.5 : 1;
  if (f === 1) return ops;
  return ops.map((op) => ({
    ...op,
    duration: op.duration !== undefined ? Math.round(op.duration * f) : undefined,
    pause: op.pause !== undefined ? Math.round(op.pause * f) : undefined,
  }));
}

function opsTotalMs(ops: Op[]): number {
  return ops.reduce((sum, op) => sum + (op.duration ?? 0) + (op.pause ?? 0), 0);
}

function boundTextOf(store: SceneStore, el: Element): Element | undefined {
  const ref = (el.boundElements ?? []).find((b: any) => b.type === "text");
  return ref ? store.get(ref.id) : undefined;
}

function shapeOfContainer(el: Element): string {
  if (el.type === "diamond") return "diamond";
  if (el.type === "ellipse") return "ellipse";
  return "rectangle";
}

/* ------------------------------------------------------------------ */
/* draw_diagram: semantic nodes + edges + notes, auto-laid out         */
/* ------------------------------------------------------------------ */

export function drawDiagram(store: SceneStore, args: any) {
  const nodesIn: any[] = Array.isArray(args.nodes) ? args.nodes : [];
  const edgesIn: any[] = Array.isArray(args.edges) ? args.edges : [];
  const textsIn: any[] = Array.isArray(args.texts) ? args.texts : [];
  if (!nodesIn.length && !textsIn.length) {
    throw new Error("draw_diagram needs at least one node or text");
  }

  /* ---- nodes: keys, sizes, element ids ---- */
  interface Plan {
    key: string;
    label: string;
    size: { width: number; height: number; fontSize: number; fontFamily: number };
    id: string;
    textId?: string;
    spec: any;
    index: number;
    x?: number;
    y?: number;
    hasFree?: boolean;
  }
  const plans: Plan[] = [];
  const keySet = new Set<string>();
  nodesIn.forEach((raw, i) => {
    if (!raw || typeof raw !== "object") return;
    const spec = { ...raw };
    const label = spec.label !== undefined ? String(spec.label) : spec.text !== undefined ? String(spec.text) : "";
    let key = spec.id !== undefined && spec.id !== null ? String(spec.id) : `node${i + 1}`;
    while (keySet.has(key)) key = `${key}-${i + 1}`;
    keySet.add(key);
    const size = estimateNodeSize(spec);
    const hasLabel = label.length > 0;
    plans.push({
      key,
      label,
      size,
      id: store.uniqueId(spec.id, "n"),
      textId: hasLabel ? store.uniqueId(null, "t") : undefined,
      spec,
      index: i,
      x: num(spec.x, NaN),
      y: num(spec.y, NaN),
      hasFree: Number.isFinite(num(spec.x, NaN)) && Number.isFinite(num(spec.y, NaN)),
    });
  });

  const edges = edgesIn.map((raw, i) => {
    const e = raw && typeof raw === "object" ? raw : {};
    const from = e.from !== undefined ? String(e.from) : "";
    const to = e.to !== undefined ? String(e.to) : "";
    if (!keySet.has(from)) throw new Error(`edges[${i}]: unknown node "${from}"`);
    if (!keySet.has(to)) throw new Error(`edges[${i}]: unknown node "${to}"`);
    return { ...e, from, to };
  });

  /* ---- layout ---- */
  const layoutMode = String(args.layout ?? "").toLowerCase();
  const dirRaw = String(args.direction ?? "").toLowerCase();
  const direction: Direction = dirRaw === "tb" || dirRaw === "vertical" || dirRaw === "down" || dirRaw === "v" ? "TB" : "LR";
  const grid = layoutMode === "grid" || dirRaw === "grid";
  const freePlacement = plans.length > 0 && plans.every((p) => p.hasFree);
  const gap = Number.isFinite(num(args.gap, NaN)) ? num(args.gap, undefined as any) : undefined;

  const layoutNodes = plans.map((p) => ({ id: p.key, width: p.size.width, height: p.size.height, index: p.index }));
  const layoutEdges: LayoutEdge[] = edges.filter((e) => e.from !== e.to).map((e) => ({ from: e.from, to: e.to }));
  const layout = autoLayout(layoutNodes, layoutEdges, direction, { gap, grid });

  const positions = new Map<string, { x: number; y: number }>();
  if (freePlacement) {
    for (const p of plans) positions.set(p.key, { x: p.x as number, y: p.y as number });
  } else {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of plans) {
      const pos = layout.positions.get(p.key) ?? { x: 0, y: 0 };
      minX = Math.min(minX, pos.x);
      minY = Math.min(minY, pos.y);
      maxX = Math.max(maxX, pos.x + p.size.width);
      maxY = Math.max(maxY, pos.y + p.size.height);
    }
    if (!Number.isFinite(minX)) {
      minX = 0;
      minY = 0;
      maxX = 0;
      maxY = 0;
    }
    const existing = boundsOf(store.elements);
    const place = String(args.place ?? "right").toLowerCase();
    const explicitX = num(args.x, NaN);
    const explicitY = num(args.y, NaN);
    let originX: number;
    let originY: number;
    if (Number.isFinite(explicitX) || Number.isFinite(explicitY)) {
      originX = Number.isFinite(explicitX) ? explicitX : 100;
      originY = Number.isFinite(explicitY) ? explicitY : 100;
    } else if (!existing || place === "here" || place === "origin") {
      originX = 100;
      originY = 100;
    } else {
      const margin = 180;
      const w = maxX - minX;
      const h = maxY - minY;
      if (place === "below" || place === "down" || place === "bottom") {
        originX = existing.minX;
        originY = existing.maxY + margin;
      } else if (place === "left") {
        originX = existing.minX - w - margin;
        originY = existing.minY;
      } else if (place === "above" || place === "top" || place === "up") {
        originX = existing.minX;
        originY = existing.minY - h - margin;
      } else {
        // Default for a new question: put the new diagram in fresh space to the right.
        originX = existing.maxX + margin;
        originY = existing.minY;
      }
    }
    const offX = originX - minX;
    const offY = originY - minY;
    for (const p of plans) {
      const pos = layout.positions.get(p.key) ?? { x: 0, y: 0 };
      positions.set(p.key, { x: pos.x + offX, y: pos.y + offY });
    }
  }

  /* ---- build node elements ---- */
  const nodeMap = new Map<string, { node: Element; text?: Element }>();
  for (const p of plans) {
    const pos = positions.get(p.key)!;
    const spec: any = { ...p.spec, shape: p.spec.shape ?? "rectangle" };
    if (spec.color === undefined && !spec.bg && !spec.fill && !spec.backgroundColor) {
      spec.color = PALETTE_CYCLE[p.index % PALETTE_CYCLE.length];
    }
    const built = buildNode(spec, { x: round(pos.x), y: round(pos.y), width: p.size.width, height: p.size.height }, { id: p.id, textId: p.textId });
    nodeMap.set(p.key, built);
  }
  const keyByElementId = new Map<string, string>();
  for (const [key, pair] of nodeMap) keyByElementId.set(pair.node.id, key);

  /* ---- notes / texts (placed before edges so arrows/labels can avoid them) ---- */
  const nodeEls = plans.flatMap((p) => {
    const np = nodeMap.get(p.key)!;
    return np.text ? [np.node, np.text] : [np.node];
  });
  const nb = boundsOf(nodeEls);
  let cursorX = nb ? nb.minX : 100;
  let cursorY = nb ? nb.maxY + 70 : 100;
  const noteEls: Element[] = [];
  for (const raw of textsIn) {
    const spec = typeof raw === "string" ? { text: raw } : { ...raw };
    const rawText = String(spec.text ?? spec.label ?? "");
    if (!rawText.trim()) continue;
    const hasX = Number.isFinite(num(spec.x, NaN));
    const hasY = Number.isFinite(num(spec.y, NaN));
    const wrapW = num(spec.width ?? spec.maxWidth, 480);
    const id = store.uniqueId(spec.id, "t");
    const x = hasX ? num(spec.x, cursorX) : cursorX;
    const y = hasY ? num(spec.y, cursorY) : cursorY;
    const el = buildText(
      {
        ...spec,
        text: rawText,
        x,
        y,
        width: wrapW,
        fontSize: num(spec.fontSize, 19),
        color: resolveColor(spec.color ?? spec.textColor) ?? DARK,
      },
      id,
    );
    noteEls.push(el);
    if (!hasX && !hasY) {
      cursorY = el.y + el.height + 20;
    }
  }

  /* ---- build edges: arrows first (avoiding all writing), then labels ---- */
  const containerFinal = new Map<string, Element>();
  const nodeBoxes = plans.map((p) => nodeMap.get(p.key)!.node);
  const arrowObstacles: Element[] = [...nodeBoxes, ...noteEls];
  const allBoxes = boundsOf(arrowObstacles) ?? undefined;
  const arrowDrafts: Array<{ e: any; arrow: Element; patched: Element[] }> = [];
  for (const e of edges) {
    const srcPair = nodeMap.get(e.from)!;
    const dstPair = nodeMap.get(e.to)!;
    const arrowId = store.uniqueId(null, "e");
    let routing: any = e.routing ?? e.route;
    if (!routing) {
      if (freePlacement) routing = "straight";
      else {
        const sl = layout.layers.get(e.from) ?? 0;
        const dl = layout.layers.get(e.to) ?? 0;
        if (sl < dl) routing = "elbow";
        else if (sl === dl) routing = "right";
        else if (direction === "TB") routing = "far-right";
        else {
          // backward LR edge: route around the top or the bottom, whichever corridor is clear
          const src = srcPair.node;
          const dst = dstPair.node;
          const cols = [src.x + src.width / 2, dst.x + dst.width / 2];
          let blocksBelow = false;
          let blocksAbove = false;
          for (const o of nodeBoxes) {
            if (o.id === src.id || o.id === dst.id) continue;
            if (!cols.some((cx) => cx >= o.x - 4 && cx <= o.x + o.width + 4)) continue;
            if (o.y >= Math.min(src.y + src.height, dst.y + dst.height) - 2) blocksBelow = true;
            if (o.y + o.height <= Math.max(src.y, dst.y) + 2) blocksAbove = true;
          }
          routing = blocksBelow && !blocksAbove ? "above" : "below";
        }
      }
    }
    const strokeColor = resolveColor(e.color ?? e.stroke ?? e.strokeColor) ?? MUTED;
    const strokeStyle = e.style ?? e.strokeStyle ?? "solid";
    const strokeWidth = num(e.strokeWidth, 2);
    const endHead = normHead(e.endArrowhead ?? e.arrowhead, "arrow");
    const startHead = normHead(e.startArrowhead, e.both ? "arrow" : null);
    const arrow = buildArrowBetween(srcPair.node, dstPair.node, {
      id: arrowId,
      routing,
      strokeColor,
      strokeWidth,
      strokeStyle,
      roughness: num(e.roughness, 1),
      opacity: num(e.opacity, 100),
      endArrowhead: endHead,
      startArrowhead: startHead,
      groupIds: e.group ? [String(e.group)] : undefined,
      outside: allBoxes,
      obstacles: arrowObstacles,
    });
    if (!arrow) continue;

    const patched: Element[] = [];
    const addBinding = (targetKey: string) => {
      const pair = nodeMap.get(targetKey)!;
      const cur = containerFinal.get(targetKey) ?? pair.node;
      const be: any[] = Array.isArray(cur.boundElements) ? cur.boundElements : [];
      if (be.some((b) => b.id === arrow.id)) return;
      const next = bump(cur, { boundElements: [...be, { type: "arrow", id: arrow.id }] });
      containerFinal.set(targetKey, next);
      patched.push(next);
    };
    addBinding(e.from);
    if (e.to !== e.from) addBinding(e.to);
    arrowDrafts.push({ e, arrow, patched });
  }

  const allArrows = arrowDrafts.map((d) => d.arrow);
  const labelBoxes: Element[] = [];
  const edgeResults: Array<{ arrow: Element; label?: Element; patched: Element[] }> = [];
  for (const draft of arrowDrafts) {
    const { e, arrow, patched } = draft;
    let labelEl: Element | undefined;
    if (e.label !== undefined && e.label !== null && String(e.label).trim().length > 0) {
      const raw = String(e.label);
      const labelFs = num(e.labelFontSize, 15);
      const labelColor = resolveColor(e.labelColor) ?? MUTED;
      const wrapped = measureText(raw, labelFs, FONT_DEFAULT, 180);
      const pos = placeEdgeLabel(
        arrow,
        wrapped.width,
        wrapped.height,
        [...arrowObstacles, ...labelBoxes],
        allArrows,
      );
      labelBoxes.push({ x: pos.x, y: pos.y, width: wrapped.width, height: wrapped.height });
      const labelId = store.uniqueId(null, "t");
      labelEl = buildText(
        { text: raw, x: pos.x, y: pos.y, width: 180, fontSize: labelFs, color: labelColor, textAlign: "center", group: e.group },
        labelId,
      );
    }
    edgeResults.push({ arrow, label: labelEl, patched });
  }

  /* ---- ops (ordered): nodes, edges, notes ---- */
  const ops: Op[] = [];
  for (const p of plans) {
    const np = nodeMap.get(p.key)!;
    ops.push({ kind: "add", set: [np.node], ids: [np.node.id], duration: 240, pause: 25, camera: true });
    if (np.text) {
      ops.push({
        kind: "add",
        set: [np.text],
        ids: [np.text.id],
        duration: typeDuration(np.text.text),
        pause: 55,
        camera: false,
      });
    }
  }
  for (const er of edgeResults) {
    ops.push({
      kind: "add",
      set: [er.arrow, ...er.patched],
      ids: [er.arrow.id],
      duration: drawDuration(er.arrow),
      pause: 25,
      camera: true,
    });
    if (er.label) {
      ops.push({
        kind: "add",
        set: [er.label],
        ids: [er.label.id],
        duration: typeDuration(er.label.text),
        pause: 55,
        camera: false,
      });
    }
  }
  for (const note of noteEls) {
    ops.push({ kind: "add", set: [note], ids: [note.id], duration: typeDuration(note.text), pause: 100, camera: true });
  }
  const finalOps = applySpeed(ops, args.speed);

  /* ---- commit canonical scene ---- */
  const finalElements: Element[] = [];
  for (const p of plans) {
    const np = nodeMap.get(p.key)!;
    finalElements.push(containerFinal.get(p.key) ?? np.node);
    if (np.text) finalElements.push(np.text);
  }
  for (const er of edgeResults) {
    finalElements.push(er.arrow);
    if (er.label) finalElements.push(er.label);
  }
  finalElements.push(...noteEls);
  store.elements.push(...finalElements);
  store.sendOps(finalOps);

  const nodeIds: Record<string, string> = {};
  for (const p of plans) nodeIds[p.key] = p.id;
  return {
    ok: true,
    nodes: nodeIds,
    edges: edgeResults.map((er) => er.arrow.id),
    texts: noteEls.map((t) => t.id),
    animationMs: opsTotalMs(finalOps),
  };
}

/* ------------------------------------------------------------------ */
/* draw_elements: low-level Excalidraw-ish elements, drawn in order    */
/* ------------------------------------------------------------------ */

function prefixForType(type: string): string {
  if (type === "text") return "t";
  if (type === "arrow") return "e";
  if (type === "line") return "l";
  if (type === "freedraw") return "f";
  if (type === "frame") return "fr";
  return "n";
}

export function drawElements(store: SceneStore, args: any) {
  const specsIn: any[] = Array.isArray(args.elements) ? args.elements : [];
  if (!specsIn.length) throw new Error("draw_elements needs an elements array");
  const MAX_PER_CALL = 6;
  if (specsIn.length > MAX_PER_CALL) {
    throw new Error(
      `draw_elements is for live incremental drawing: got ${specsIn.length} elements in one call. Send 1–3 elements per call (max ${MAX_PER_CALL}) and call draw_elements again for the next pieces.`,
    );
  }
  const snapshot = store.elements.slice();
  const created: Element[] = [];
  const createdById = new Map<string, number>();
  const ops: Op[] = [];

  // Optional placement of a whole new batch in fresh space (right/below/left/above of existing content).
  const place = String(args.place ?? "").toLowerCase();
  let specs = specsIn;
  if (["right", "below", "left", "above", "new", "down", "top", "bottom", "up"].includes(place)) {
    const existing = boundsOf(store.elements);
    if (existing) {
      const hasBindings = specsIn.some((s) => s && typeof s === "object" && (s.from !== undefined || s.to !== undefined));
      if (!hasBindings) {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const s of specsIn) {
          if (!s || typeof s !== "object") continue;
          const sx = num(s.x, 0);
          const sy = num(s.y, 0);
          const sw = num(s.w ?? s.width, 100);
          const sh = num(s.h ?? s.height, 100);
          minX = Math.min(minX, sx);
          minY = Math.min(minY, sy);
          maxX = Math.max(maxX, sx + sw);
          maxY = Math.max(maxY, sy + sh);
        }
        if (Number.isFinite(minX)) {
          const margin = 180;
          let originX: number;
          let originY: number;
          if (place === "below" || place === "down" || place === "bottom") {
            originX = existing.minX;
            originY = existing.maxY + margin;
          } else if (place === "left") {
            originX = existing.minX - (maxX - minX) - margin;
            originY = existing.minY;
          } else if (place === "above" || place === "top" || place === "up") {
            originX = existing.minX;
            originY = existing.minY - (maxY - minY) - margin;
          } else {
            originX = existing.maxX + margin;
            originY = existing.minY;
          }
          const dx = originX - minX;
          const dy = originY - minY;
          specs = specsIn.map((s) => (s && typeof s === "object" ? { ...s, x: num(s.x, 0) + dx, y: num(s.y, 0) + dy } : s));
        }
      }
    }
  }

  const obstacleSnapshot = (): Element[] => [...store.elements, ...created];

  const findAny = (id: string): Element | undefined => {
    const idx = createdById.get(id);
    return idx !== undefined ? created[idx] : store.get(id);
  };
  const pushCreated = (el: Element) => {
    createdById.set(el.id, created.length);
    created.push(el);
  };
  const patchTarget = (target: Element, arrowId: string): Element => {
    const be: any[] = Array.isArray(target.boundElements) ? target.boundElements : [];
    if (be.some((b) => b.id === arrowId)) return target;
    const next = bump(target, { boundElements: [...be, { type: "arrow", id: arrowId }] });
    const idx = createdById.get(target.id);
    if (idx !== undefined) created[idx] = next;
    else store.replaceElement(next);
    return next;
  };

  try {
    for (let i = 0; i < specs.length; i++) {
      const raw = specs[i];
      if (!raw || typeof raw !== "object") throw new Error(`elements[${i}] must be an object`);
      const spec = { ...raw };
      let type = normalizeShape(spec.type ?? (spec.points ? "freedraw" : spec.text !== undefined ? "text" : "rectangle"));
      if (type === "draw") type = "freedraw";
      if (type === "box" || type === "rounded" || type === "rect") type = "rectangle";
      if (type === "sticky" || type === "note") type = "note";
      const id = store.uniqueId(spec.id, prefixForType(type));

      /* ---------- shapes / containers ---------- */
      if (["rectangle", "ellipse", "diamond", "note"].includes(type)) {
        const size = estimateNodeSize({ ...spec, shape: type });
        const x = num(spec.x, 0);
        const y = num(spec.y, 0);
        const label = spec.label !== undefined ? String(spec.label) : spec.text !== undefined ? String(spec.text) : "";
        const textId = label.length ? store.uniqueId(null, "t") : undefined;
        const built = buildNode({ ...spec, shape: type }, { x, y, width: size.width, height: size.height }, { id, textId });
        pushCreated(built.node);
        ops.push({ kind: "add", set: [built.node], ids: [built.node.id], duration: 240, pause: 25, camera: true });
        if (built.text) {
          pushCreated(built.text);
          ops.push({
            kind: "add",
            set: [built.text],
            ids: [built.text.id],
            duration: typeDuration(built.text.text),
            pause: 50,
            camera: false,
          });
        }
        continue;
      }

      /* ---------- text ---------- */
      if (type === "text") {
        if (spec.text === undefined && spec.label === undefined) throw new Error(`elements[${i}]: text element needs "text"`);
        const el = buildText(spec, id);
        pushCreated(el);
        ops.push({ kind: "add", set: [el], ids: [el.id], duration: typeDuration(el.text), pause: 40, camera: true });
        continue;
      }

      /* ---------- arrow / line ---------- */
      if (type === "arrow" || type === "line") {
        const strokeColor = resolveColor(spec.color ?? spec.stroke ?? spec.strokeColor) ?? DARK;
        const common = {
          id,
          strokeColor,
          strokeWidth: num(spec.strokeWidth, 2),
          strokeStyle: spec.style ?? spec.strokeStyle ?? "solid",
          roughness: num(spec.roughness, 1),
          opacity: num(spec.opacity, 100),
          groupIds: spec.group ? [String(spec.group)] : undefined,
        };
        let el: Element | null = null;
        const boundTargets: Element[] = [];
        if (spec.from !== undefined && spec.to !== undefined) {
          const src = findAny(String(spec.from));
          const dst = findAny(String(spec.to));
          if (!src) throw new Error(`elements[${i}]: "from" element "${spec.from}" not found (create it first or earlier in the same call)`);
          if (!dst) throw new Error(`elements[${i}]: "to" element "${spec.to}" not found (create it first or earlier in the same call)`);
          const routing = spec.routing ?? spec.route ?? (spec.elbow ? "elbow" : "straight");
          const obstacles = obstacleSnapshot();
          el = buildArrowBetween(src, dst, {
            ...common,
            routing,
            startSide: spec.startSide,
            endSide: spec.endSide,
            startArrowhead: type === "arrow" ? normHead(spec.startArrowhead, spec.both || spec.startArrow ? "arrow" : null) : null,
            endArrowhead: type === "arrow" ? normHead(spec.endArrowhead ?? spec.arrowhead, "arrow") : null,
            obstacles,
          });
          if (el) {
            if (type === "line") {
              el.type = "line";
              el.startArrowhead = null;
              el.endArrowhead = null;
              delete el.elbowed;
            }
            for (const eb of [el.startBinding, el.endBinding]) {
              const target = eb ? findAny(String((eb as any).elementId)) : undefined;
              if (target && !boundTargets.some((t) => t.id === target.id)) {
                boundTargets.push(patchTarget(target, el.id));
              }
            }
          }
        } else {
          const x = num(spec.x, 0);
          const y = num(spec.y, 0);
          let abs: Array<[number, number]> = [];
          if (Array.isArray(spec.points) && spec.points.length) {
            abs = spec.points.map((p: any) =>
              Array.isArray(p) ? ([x + num(p[0], 0), y + num(p[1], 0)] as [number, number]) : ([x + num(p.x, 0), y + num(p.y, 0)] as [number, number]),
            );
          } else {
            const dx = num(spec.width ?? spec.dx, 160);
            const dy = num(spec.height ?? spec.dy, 0);
            abs = [
              [x, y],
              [x + dx, y + dy],
            ];
          }
          if (abs.length === 1) abs.push([abs[0][0] + 0.01, abs[0][1] + 0.01]);
          let roundness = spec.roundness === undefined ? (abs.length > 2 ? null : { type: 2 }) : spec.roundness;
          // Explicit straight lines must not be painted across existing writing; reroute around it.
          if (abs.length === 2) {
            const near = (pt: [number, number], el: Element) =>
              pt[0] >= el.x - 8 &&
              pt[0] <= el.x + el.width + 8 &&
              pt[1] >= el.y - 8 &&
              pt[1] <= el.y + el.height + 8;
            const obstacles = obstacleSnapshot().filter((o) => !near(abs[0], o) && !near(abs[1], o));
            if (lineCrossesObstacles(abs, obstacles)) {
              const mk = (pt: [number, number], tag: string): Element =>
                baseElement("rectangle", { id: `__tmp_${tag}`, x: pt[0] - 0.0005, y: pt[1] - 0.0005, width: 0.001, height: 0.001 });
              const srcTmp = mk(abs[0], "src");
              const dstTmp = mk(abs[1], "dst");
              const routed = buildArrowBetween(srcTmp, dstTmp, {
                id: `${id}__route`,
                routing: "straight",
                gap: 0,
                obstacles,
              });
              if (routed && Array.isArray(routed.points) && routed.points.length > 2) {
                abs = (routed.points as Array<[number, number]>).map(([px, py]) => [routed.x + px, routed.y + py] as [number, number]);
                roundness = null;
              }
            }
          }
          el = buildLinearFromAbs(type as "arrow" | "line", abs, {
            ...common,
            startArrowhead: type === "arrow" ? normHead(spec.startArrowhead, spec.both || spec.startArrow ? "arrow" : null) : null,
            endArrowhead: type === "arrow" ? normHead(spec.endArrowhead ?? spec.arrowhead, "arrow") : null,
            roundness,
          });
        }
        if (!el) throw new Error(`elements[${i}]: could not build ${type}`);
        pushCreated(el);
        ops.push({
          kind: "add",
          set: [el, ...boundTargets],
          ids: [el.id],
          duration: drawDuration(el),
          pause: 25,
          camera: true,
        });
        continue;
      }

      /* ---------- freedraw ---------- */
      if (type === "freedraw") {
        if (!Array.isArray(spec.points) || !spec.points.length) throw new Error(`elements[${i}]: freedraw needs "points": [[x,y], ...]`);
        const x = num(spec.x, 0);
        const y = num(spec.y, 0);
        const abs = spec.points.map((p: any) =>
          Array.isArray(p) ? ([x + num(p[0], 0), y + num(p[1], 0)] as [number, number]) : ([x + num(p.x, 0), y + num(p.y, 0)] as [number, number]),
        );
        const el = buildFreedraw(abs, {
          id,
          strokeColor: resolveColor(spec.color ?? spec.stroke ?? spec.strokeColor) ?? DARK,
          strokeWidth: num(spec.strokeWidth ?? spec.stroke, 2),
          opacity: num(spec.opacity, 100),
          roughness: num(spec.roughness, 1),
        });
        pushCreated(el);
        ops.push({ kind: "add", set: [el], ids: [el.id], duration: drawDuration(el), pause: 35, camera: true });
        continue;
      }

      /* ---------- frame ---------- */
      if (type === "frame") {
        const el = baseElement("frame", {
          id,
          x: num(spec.x, 0),
          y: num(spec.y, 0),
          width: num(spec.w ?? spec.width, 400),
          height: num(spec.h ?? spec.height, 300),
          strokeColor: resolveColor(spec.strokeColor ?? spec.color) ?? MUTED,
          backgroundColor: "transparent",
          fillStyle: "solid",
          strokeWidth: num(spec.strokeWidth, 1),
          strokeStyle: "solid",
          roughness: 0,
          opacity: num(spec.opacity, 100),
          roundness: null,
        });
        el.name = String(spec.name ?? spec.label ?? "Frame");
        pushCreated(el);
        ops.push({ kind: "add", set: [el], ids: [el.id], duration: 260, pause: 30, camera: true });
        continue;
      }

      throw new Error(`elements[${i}]: unsupported element type "${spec.type}"`);
    }
  } catch (err) {
    // roll back any store patches made before the failure
    store.elements = snapshot;
    throw err;
  }

  /* ---- commit ---- */
  for (const el of created) {
    if (!store.has(el.id)) store.elements.push(el);
  }
  const finalOps = applySpeed(ops, args.speed);
  store.sendOps(finalOps);
  return {
    ok: true,
    ids: created.filter((e) => !e.containerId).map((e) => e.id),
    count: created.length,
    animationMs: opsTotalMs(finalOps),
  };
}

/* ------------------------------------------------------------------ */
/* update_elements                                                     */
/* ------------------------------------------------------------------ */

function parseUpdate(el: Element, upd: any) {
  const own: Record<string, any> = {};
  let newText: string | undefined;
  let textColor: string | undefined;
  let textColorSet = false;
  for (const [k, v] of Object.entries(upd)) {
    if (k === "id" || v === undefined) continue;
    switch (k) {
      case "w":
        own.width = num(v, el.width);
        break;
      case "h":
        own.height = num(v, el.height);
        break;
      case "x":
      case "y":
      case "width":
      case "height":
      case "angle":
      case "opacity":
      case "strokeWidth":
      case "roughness":
        own[k] = Number(v);
        break;
      case "color": {
        const c = resolveColor(v);
        if (c) {
          own.strokeColor = c;
          if (el.type !== "text" && !("bg" in upd) && !("backgroundColor" in upd) && !("fill" in upd)) {
            const pal = COLORS[String(v).toLowerCase()];
            if (pal) own.backgroundColor = pal.bg;
          }
        }
        break;
      }
      case "stroke":
      case "strokeColor":
        own.strokeColor = resolveColor(v) ?? v;
        break;
      case "bg":
      case "fill":
      case "backgroundColor":
        own.backgroundColor = resolveBg(v) ?? v;
        break;
      case "fillStyle":
      case "strokeStyle":
      case "locked":
      case "link":
      case "roundness":
        own[k] = v;
        break;
      case "startArrowhead":
      case "endArrowhead":
        own[k] = normHead(v, null);
        break;
      case "text":
      case "label":
        newText = String(v);
        break;
      case "textColor":
        textColor = resolveColor(v) ?? String(v);
        textColorSet = true;
        break;
      case "fontSize":
        own.fontSize = Number(v);
        break;
      case "fontFamily":
        own.fontFamily = resolveFontFamily(v, el.fontFamily ?? FONT_DEFAULT);
        break;
      case "group":
        own.groupIds = v ? [String(v)] : [];
        break;
      default:
        break;
    }
  }
  return { own, newText, textColor, textColorSet };
}

export function updateElements(store: SceneStore, args: any) {
  const updates: any[] = Array.isArray(args.updates) ? args.updates : [];
  const ops: Op[] = [];
  let applied = 0;
  for (const upd of updates) {
    if (!upd || upd.id === undefined) throw new Error("Each update needs an id");
    const id = String(upd.id);
    const el = store.get(id);
    if (!el) throw new Error(`No element with id "${id}"`);
    const op = buildUpdateOp(store, el, upd);
    if (op) {
      ops.push(op);
      applied++;
    }
  }
  if (ops.length) store.sendOps(applySpeed(ops, args.speed));
  return { ok: true, updated: applied };
}

function buildUpdateOp(store: SceneStore, el: Element, upd: any): Op | null {
  const { own, newText, textColor, textColorSet } = parseUpdate(el, upd);

  /* ---- text element itself ---- */
  if (el.type === "text") {
    const old = el;
    const fs = own.fontSize !== undefined ? own.fontSize : old.fontSize;
    const ff = FONT_DEFAULT;
    const textChanged =
      newText !== undefined ||
      own.fontSize !== undefined ||
      own.fontFamily !== undefined ||
      old.fontFamily !== FONT_DEFAULT;
    const container = old.containerId ? store.get(old.containerId) : undefined;
    const patch: Record<string, any> = { ...own };
    if (textColorSet) patch.strokeColor = textColor;
    let finalText = old.text;
    if (textChanged) {
      const raw = newText !== undefined ? newText : old.text;
      const wrapW = old.containerId
        ? nodeTextMaxWidth(shapeOfContainer(container ?? { type: "rectangle" }), container?.width ?? old.width + 32)
        : Number.isFinite(num(own.width, NaN))
          ? own.width
          : undefined;
      const m = measureText(raw, fs, ff, wrapW);
      patch.text = m.text;
      patch.originalText = m.text;
      patch.width = m.width;
      patch.height = m.height;
      patch.fontSize = fs;
      patch.fontFamily = ff;
      finalText = m.text;
      if (container) {
        patch.x = round(container.x + (container.width - m.width) / 2);
        patch.y = round(container.y + (container.height - m.height) / 2);
      }
    }
    const final = bump(old, patch);
    store.replaceElement(final);
    return {
      kind: "update",
      set: [final],
      ids: [final.id],
      before: [old],
      duration: textChanged ? typeDuration(finalText) : 260,
      pause: 20,
      camera: false,
    };
  }

  /* ---- containers / other elements ---- */
  const oldBound = boundTextOf(store, el);
  const shape = shapeOfContainer(el);
  const hasOwn = Object.keys(own).length > 0;
  const textPropsChanged = newText !== undefined || textColorSet || own.fontSize !== undefined || own.fontFamily !== undefined;
  const extraOwn: Record<string, any> = {};
  // font size/family on a container belong to its label, not the container
  const containerOwn = { ...own };
  if ("fontSize" in containerOwn && el.type !== "text") {
    extraOwn.fontSize = containerOwn.fontSize;
    delete containerOwn.fontSize;
  }
  if ("fontFamily" in containerOwn && el.type !== "text") {
    extraOwn.fontFamily = containerOwn.fontFamily;
    delete containerOwn.fontFamily;
  }
  const geometryKeys = ["x", "y", "width", "height", "angle", "opacity"];
  const geomChanged = geometryKeys.some((k) => k in containerOwn);
  const hasContainerChange = Object.keys(containerOwn).length > 0;

  /* no existing label, but caller wants to add one */
  if (!oldBound && newText !== undefined) {
    const next = { ...el, ...containerOwn };
    const fs = extraOwn.fontSize ?? 20;
    const ff = extraOwn.fontFamily ?? FONT_DEFAULT;
    const m = measureText(newText, fs, ff, nodeTextMaxWidth(shape, next.width));
    const textId = store.uniqueId(null, "t");
    const t = buildText(
      {
        text: newText,
        x: next.x + (next.width - m.width) / 2,
        y: next.y + (next.height - m.height) / 2,
        fontSize: fs,
        fontFamily: ff,
        color: textColor ?? DARK,
        textAlign: "center",
      },
      textId,
    );
    t.containerId = el.id;
    t.verticalAlign = "middle";
    t.autoResize = false;
    t.lineHeight = LINE_HEIGHT;
    const containerFinal = bump(el, { ...containerOwn, boundElements: [...(el.boundElements ?? []), { type: "text", id: textId }] });
    store.replaceElement(containerFinal);
    store.replaceElement(t);
    return {
      kind: "update",
      set: [containerFinal, t],
      ids: [t.id],
      before: [],
      duration: typeDuration(m.text),
      pause: 20,
      camera: false,
    };
  }

  /* label exists: recompute its geometry when text, size, position or opacity changed */
  let textFinal: Element | undefined;
  let textChanged = false;
  if (oldBound) {
    const fs = extraOwn.fontSize ?? oldBound.fontSize ?? 20;
    const ff = FONT_DEFAULT;
    const raw = newText !== undefined ? newText : oldBound.text;
    const next = { ...el, ...containerOwn };
    const needLayout =
      newText !== undefined ||
      extraOwn.fontSize !== undefined ||
      extraOwn.fontFamily !== undefined ||
      oldBound.fontFamily !== FONT_DEFAULT ||
      "width" in containerOwn ||
      "height" in containerOwn ||
      "x" in containerOwn ||
      "y" in containerOwn ||
      "opacity" in containerOwn;
    if (needLayout) {
      const m = measureText(raw, fs, ff, nodeTextMaxWidth(shape, next.width));
      const patch: Record<string, any> = {
        text: m.text,
        originalText: m.text,
        width: m.width,
        height: m.height,
        x: round(next.x + (next.width - m.width) / 2),
        y: round(next.y + (next.height - m.height) / 2),
        fontSize: fs,
        fontFamily: ff,
        opacity: next.opacity ?? oldBound.opacity,
      };
      textChanged = m.text !== oldBound.text || fs !== oldBound.fontSize || ff !== oldBound.fontFamily;
      if (textColorSet) patch.strokeColor = textColor;
      textFinal = bump(oldBound, patch);
    } else if (textColorSet) {
      textFinal = bump(oldBound, { strokeColor: textColor });
    }
  }

  if (!hasContainerChange && !textFinal) return null;

  const containerFinal = hasContainerChange ? bump(el, containerOwn) : el;
  const set: Element[] = [];
  const before: Element[] = [];
  const ids: string[] = [];
  if (hasContainerChange) {
    store.replaceElement(containerFinal);
    // if label geometry didn't change but container moved/resized in a way that didn't trigger layout, that can't happen
    set.push(containerFinal);
    before.push(el);
    ids.push(containerFinal.id);
  }
  if (textFinal) {
    store.replaceElement(textFinal);
    set.push(textFinal);
    before.push(oldBound!);
    ids.push(textFinal.id);
  }
  const dur = textChanged && textFinal ? typeDuration(textFinal.text) : 260;
  void geomChanged;
  return { kind: "update", set, ids, before, duration: dur, pause: 20, camera: false };
}

/* ------------------------------------------------------------------ */
/* delete_elements                                                     */
/* ------------------------------------------------------------------ */

export function deleteElements(store: SceneStore, args: any) {
  const ids: string[] = Array.isArray(args.ids) ? args.ids.map((x: any) => String(x)) : [];
  const removeSet = new Set<string>();
  for (const id of ids) {
    const el = store.get(id);
    if (!el) continue;
    removeSet.add(el.id);
    if (el.type !== "text") {
      for (const b of el.boundElements ?? []) if (b.type === "text") removeSet.add(b.id);
    }
  }
  if (!removeSet.size) return { ok: true, removed: 0 };

  const survivors = new Map<string, Element>();
  for (const el of store.elements) {
    if (removeSet.has(el.id)) continue;
    let cur = el;
    if ((cur.type === "arrow" || cur.type === "line") && (cur.startBinding || cur.endBinding)) {
      const sb = cur.startBinding && removeSet.has(cur.startBinding.elementId) ? null : cur.startBinding;
      const eb = cur.endBinding && removeSet.has(cur.endBinding.elementId) ? null : cur.endBinding;
      if (sb !== cur.startBinding || eb !== cur.endBinding) cur = bump(cur, { startBinding: sb, endBinding: eb });
    }
    if (Array.isArray(cur.boundElements) && cur.boundElements.some((b: any) => removeSet.has(b.id))) {
      cur = bump(cur, { boundElements: cur.boundElements.filter((b: any) => !removeSet.has(b.id)) });
    }
    if (cur !== el) survivors.set(cur.id, cur);
  }

  store.elements = store.elements.filter((e) => !removeSet.has(e.id)).map((e) => survivors.get(e.id) ?? e);
  const ops: Op[] = [
    { kind: "remove", removeIds: [...removeSet], set: [...survivors.values()], duration: 200, pause: 20, camera: false },
  ];
  store.sendOps(applySpeed(ops, args.speed));
  return { ok: true, removed: removeSet.size };
}

/* ------------------------------------------------------------------ */
/* clear / get_scene / focus / save                                    */
/* ------------------------------------------------------------------ */

export function clearCanvas(store: SceneStore, args: any) {
  const n = store.elements.length;
  store.elements = [];
  store.sendOps([{ kind: "clear", duration: 220, camera: false, pause: 0 }]);
  return { ok: true, cleared: n };
}

export function getScene(store: SceneStore, args: any) {
  const includeText = args?.includeText === true;
  const items: any[] = [];
  for (const el of store.elements) {
    if (el.type === "text" && el.containerId && !includeText) continue;
    const item: any = { id: el.id, type: el.type };
    if (el.type === "text") item.text = el.text;
    if (el.type === "rectangle" || el.type === "ellipse" || el.type === "diamond") {
      const bt = boundTextOf(store, el);
      if (bt) item.label = bt.text;
    }
    if (el.type === "frame") item.name = el.name;
    if (el.type === "arrow" || el.type === "line") {
      if (el.startBinding?.elementId) item.from = el.startBinding.elementId;
      if (el.endBinding?.elementId) item.to = el.endBinding.elementId;
    }
    item.x = round(el.x);
    item.y = round(el.y);
    item.w = round(el.width);
    item.h = round(el.height);
    if (el.type === "text" && el.containerId) item.container = el.containerId;
    items.push(item);
  }
  const b = boundsOf(store.elements);
  const margin = 180;
  return {
    ok: true,
    count: items.length,
    items,
    bounds: b ? { x: round(b.minX), y: round(b.minY), w: round(b.maxX - b.minX), h: round(b.maxY - b.minY) } : null,
    // Fresh empty space to the right of existing content; use these coordinates when starting a new drawing
    // without clearing the canvas.
    nextArea: b
      ? { x: round(b.maxX + margin), y: round(b.minY) }
      : { x: 100, y: 100 },
  };
}

export function focusCamera(store: SceneStore, args: any) {
  const targetIds: string[] | undefined = Array.isArray(args.ids) ? args.ids.map((x: any) => String(x)) : undefined;
  const zoomFactor = Number.isFinite(num(args.zoomFactor, NaN)) ? clamp(num(args.zoomFactor, 0.55), 0.1, 1) : 0.55;
  const maxZoom = Number.isFinite(num(args.maxZoom, NaN)) ? clamp(num(args.maxZoom, 1.2), 0.2, 3) : 1.2;
  store.sendOps([
    { kind: "camera", camera: true, targetIds, zoomFactor, maxZoom, duration: Math.round(num(args.duration, 550)), pause: 0 },
  ]);
  return { ok: true };
}

export function saveDiagram(store: SceneStore, args: any) {
  const path = store.saveNamed(args.name !== undefined ? String(args.name) : undefined);
  return { ok: true, path };
}

export const METHODS = {
  draw_diagram: drawDiagram,
  draw_elements: drawElements,
  update_elements: updateElements,
  delete_elements: deleteElements,
  clear_canvas: clearCanvas,
  get_scene: getScene,
  focus: focusCamera,
  save_diagram: saveDiagram,
} as const;

export type MethodName = keyof typeof METHODS;

export function dispatch(store: SceneStore, method: string, args: any): any {
  const fn = (METHODS as Record<string, (s: SceneStore, a: any) => any>)[method];
  if (!fn) throw new Error(`Unknown method "${method}"`);
  return fn(store, args ?? {});
}