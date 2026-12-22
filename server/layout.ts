export type Direction = "LR" | "TB";

export interface LayoutInputNode {
  id: string;
  width: number;
  height: number;
  index: number;
}

export interface LayoutEdge {
  from: string;
  to: string;
}

export interface LayoutResult {
  positions: Map<string, { x: number; y: number }>;
  layers: Map<string, number>;
}

function computeLayers(nodes: LayoutInputNode[], edges: LayoutEdge[]): Map<string, number> {
  const ids = nodes.map((n) => n.id);
  const idSet = new Set(ids);
  const order = new Map(ids.map((id, i) => [id, i]));
  const out = new Map<string, string[]>();
  const inc = new Map<string, string[]>();
  for (const id of ids) {
    out.set(id, []);
    inc.set(id, []);
  }
  for (const e of edges) {
    if (!idSet.has(e.from) || !idSet.has(e.to) || e.from === e.to) continue;
    if (!out.get(e.from)!.includes(e.to)) {
      out.get(e.from)!.push(e.to);
      inc.get(e.to)!.push(e.from);
    }
  }

  const layer = new Map<string, number>();
  const indeg = new Map<string, number>();
  for (const id of ids) indeg.set(id, inc.get(id)!.length);
  const queue: string[] = ids.filter((id) => indeg.get(id) === 0);
  for (const id of queue) layer.set(id, 0);
  let head = 0;
  while (head < queue.length) {
    const u = queue[head++];
    for (const v of out.get(u)!) {
      const cand = (layer.get(u) ?? 0) + 1;
      layer.set(v, Math.max(layer.get(v) ?? 0, cand));
      indeg.set(v, (indeg.get(v) ?? 1) - 1);
      if (indeg.get(v) === 0) queue.push(v);
    }
  }

  // Nodes left over are part of cycles. Seed them from already layered predecessors,
  // then walk their outgoing edges (bounded) to spread them across layers.
  const leftover = ids.filter((id) => !layer.has(id));
  if (leftover.length) {
    // start with the first leftover (input order)
    const start = leftover[0];
    const predLayers = inc.get(start)!.filter((p) => layer.has(p)).map((p) => layer.get(p)!);
    layer.set(start, predLayers.length ? Math.max(...predLayers) + 1 : 0);
    const bfs: string[] = [start];
    const seen = new Set<string>([start]);
    let h = 0;
    while (h < bfs.length) {
      const u = bfs[h++];
      for (const v of out.get(u)!) {
        if (seen.has(v)) continue;
        seen.add(v);
        const preds = inc.get(v)!.map((p) => layer.get(p)).filter((x): x is number => x !== undefined);
        layer.set(v, preds.length ? Math.max(...preds) + 1 : (layer.get(u) ?? 0) + 1);
        bfs.push(v);
      }
    }
    for (const id of leftover) {
      if (!layer.has(id)) {
        const preds = inc.get(id)!.map((p) => layer.get(p)).filter((x): x is number => x !== undefined);
        layer.set(id, preds.length ? Math.max(...preds) + 1 : 0);
      }
    }
  }

  // merge accidental same-layer collisions for unrelated components? keep as-is.
  // sort stability is handled later by original index
  void order;
  return layer;
}

export function autoLayout(
  nodes: LayoutInputNode[],
  edges: LayoutEdge[],
  direction: Direction,
  opts: { gap?: number; grid?: boolean } = {},
): LayoutResult {
  const positions = new Map<string, { x: number; y: number }>();
  if (!nodes.length) return { positions, layers: new Map() };

  const edgeList = edges.filter((e) => e.from !== e.to && nodes.some((n) => n.id === e.from) && nodes.some((n) => n.id === e.to));

  if (opts.grid || edgeList.length === 0) {
    const n = nodes.length;
    const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(n))));
    const gapX = opts.gap ?? 70;
    const gapY = opts.gap ?? 56;
    const colW: number[] = [];
    const rowH: number[] = [];
    for (let i = 0; i < n; i++) {
      const c = i % cols;
      const r = Math.floor(i / cols);
      colW[c] = Math.max(colW[c] ?? 0, nodes[i].width);
      rowH[r] = Math.max(rowH[r] ?? 0, nodes[i].height);
    }
    const colX: number[] = [];
    for (let c = 0; c < cols; c++) colX[c] = (c === 0 ? 0 : colX[c - 1] + colW[c - 1] + gapX);
    const rows = Math.ceil(n / cols);
    const rowY: number[] = [];
    for (let r = 0; r < rows; r++) rowY[r] = r === 0 ? 0 : rowY[r - 1] + rowH[r - 1] + gapY;
    for (let i = 0; i < n; i++) {
      const c = i % cols;
      const r = Math.floor(i / cols);
      const nd = nodes[i];
      positions.set(nd.id, {
        x: colX[c] + (colW[c] - nd.width) / 2,
        y: rowY[r] + (rowH[r] - nd.height) / 2,
      });
    }
    return { positions, layers: new Map(nodes.map((n) => [n.id, Math.floor(n.index / cols)])) };
  }

  const layer = computeLayers(nodes, edgeList);
  const maxLayer = Math.max(...Array.from(layer.values()));
  const byLayer: LayoutInputNode[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const nd of nodes) byLayer[layer.get(nd.id) ?? 0].push(nd);
  for (const arr of byLayer) arr.sort((a, b) => a.index - b.index);

  const gapPrimary = opts.gap ?? (direction === "LR" ? 175 : 120);
  const gapCross = direction === "LR" ? 64 : 84;

  if (direction === "LR") {
    const colW = byLayer.map((arr) => Math.max(0, ...arr.map((n) => n.width)));
    const colX: number[] = [];
    for (let l = 0; l <= maxLayer; l++) colX[l] = l === 0 ? 0 : colX[l - 1] + colW[l - 1] + gapPrimary;
    for (let l = 0; l <= maxLayer; l++) {
      const arr = byLayer[l];
      if (!arr.length) continue;
      const total = arr.reduce((s, n) => s + n.height, 0) + gapCross * (arr.length - 1);
      let y = -total / 2;
      for (const nd of arr) {
        positions.set(nd.id, { x: colX[l] + (colW[l] - nd.width) / 2, y });
        y += nd.height + gapCross;
      }
    }
  } else {
    const rowH = byLayer.map((arr) => Math.max(0, ...arr.map((n) => n.height)));
    const rowY: number[] = [];
    for (let l = 0; l <= maxLayer; l++) rowY[l] = l === 0 ? 0 : rowY[l - 1] + rowH[l - 1] + gapPrimary;
    for (let l = 0; l <= maxLayer; l++) {
      const arr = byLayer[l];
      if (!arr.length) continue;
      const total = arr.reduce((s, n) => s + n.width, 0) + gapCross * (arr.length - 1);
      let x = -total / 2;
      for (const nd of arr) {
        positions.set(nd.id, { x, y: rowY[l] + (rowH[l] - nd.height) / 2 });
        x += nd.width + gapCross;
      }
    }
  }

  return { positions, layers: layer };
}