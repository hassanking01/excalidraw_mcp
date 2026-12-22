export type AnyEl = Record<string, any>;

export interface ViewState {
  scrollX: number;
  scrollY: number;
  zoom: number;
  manual?: boolean;
}

export interface Op {
  kind: "add" | "update" | "remove" | "clear" | "camera";
  set?: AnyEl[];
  ids?: string[];
  before?: AnyEl[];
  removeIds?: string[];
  duration?: number;
  pause?: number;
  camera?: boolean;
  targetIds?: string[];
  zoomFactor?: number;
  maxZoom?: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

function easeOutCubic(p: number): number {
  return 1 - Math.pow(1 - p, 3);
}
function easeInOutCubic(p: number): number {
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}
function lerp(a: number, b: number, p: number): number {
  return a + (b - a) * p;
}

function hexToRgb(c: string): [number, number, number] | null {
  if (typeof c !== "string") return null;
  if (/^#[0-9a-f]{6}$/i.test(c)) {
    return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  }
  if (/^#[0-9a-f]{3}$/i.test(c)) {
    return [parseInt(c[1] + c[1], 16), parseInt(c[2] + c[2], 16), parseInt(c[3] + c[3], 16)];
  }
  return null;
}

function lerpColor(a: string, b: string, p: number): string {
  if (a === b) return b;
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  if (!A || !B) return p >= 0.5 ? b : a;
  const r = Math.round(lerp(A[0], B[0], p));
  const g = Math.round(lerp(A[1], B[1], p));
  const bl = Math.round(lerp(A[2], B[2], p));
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${bl.toString(16).padStart(2, "0")}`;
}

const TWEEN_NUMERIC = ["x", "y", "width", "height", "angle", "opacity", "fontSize", "strokeWidth", "roughness"];

interface StrategyItem {
  kind: "pop" | "draw" | "type" | "tween" | "fade";
  final: AnyEl;
  before?: AnyEl;
  startChars?: number;
  startOpacity?: number;
}

function buildPathFrame(final: AnyEl, p: number): AnyEl {
  if (p >= 1) return { ...final };
  const pts: Array<[number, number]> = Array.isArray(final.points) ? final.points : [];
  const abs: Array<[number, number]> = pts.map(([px, py]) => [final.x + px, final.y + py]);
  if (abs.length < 2) return { ...final };
  let total = 0;
  const segLens: number[] = [];
  for (let i = 0; i < abs.length - 1; i++) {
    const l = Math.hypot(abs[i + 1][0] - abs[i][0], abs[i + 1][1] - abs[i][1]);
    segLens.push(l);
    total += l;
  }
  if (total <= 0) return { ...final };
  const target = total * p;
  const revealed: Array<[number, number]> = [abs[0]];
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    const l = segLens[i];
    if (acc + l <= target + 1e-6) {
      revealed.push(abs[i + 1]);
      acc += l;
    } else {
      const remain = target - acc;
      const t = l > 0 ? Math.max(0, Math.min(1, remain / l)) : 0;
      revealed.push([abs[i][0] + (abs[i + 1][0] - abs[i][0]) * t, abs[i][1] + (abs[i + 1][1] - abs[i][1]) * t]);
      break;
    }
  }
  if (revealed.length < 2) {
    // zero length so far: tiny stub at the start keeps Excalidraw happy
    const a = revealed[0];
    revealed.push([a[0] + 0.01, a[1] + 0.01]);
  }
  const minX = Math.min(...revealed.map((q) => q[0]));
  const minY = Math.min(...revealed.map((q) => q[1]));
  const maxX = Math.max(...revealed.map((q) => q[0]));
  const maxY = Math.max(...revealed.map((q) => q[1]));
  const rel = revealed.map(([x, y]) => [x - minX, y - minY]);
  const el: AnyEl = {
    ...final,
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
    points: rel,
  };
  if (el.type === "arrow") el.endArrowhead = null;
  if (el.type === "freedraw") {
    el.pressures = rel.map(() => 0.5);
    el.simulatePressure = false;
  }
  return el;
}

function frameFor(item: StrategyItem, p: number): AnyEl {
  const f = item.final;
  const b = item.before;
  switch (item.kind) {
    case "pop": {
      const e = easeOutCubic(p);
      const scale = 0.9 + 0.1 * e;
      const w = f.width * scale;
      const h = f.height * scale;
      return {
        ...f,
        x: f.x + (f.width - w) / 2,
        y: f.y + (f.height - h) / 2,
        width: w,
        height: h,
        opacity: (f.opacity ?? 100) * e,
      };
    }
    case "draw":
      return buildPathFrame(f, p);
    case "type": {
      const chars = Array.from(String(f.text ?? ""));
      const total = chars.length;
      if (p >= 1) return { ...f };
      const start = Math.min(item.startChars ?? 0, total);
      const n = Math.min(total, start + Math.ceil((total - start) * p));
      const snippet = chars.slice(0, n).join("");
      return { ...f, text: snippet, originalText: snippet };
    }
    case "tween": {
      if (!b) return frameFor({ ...item, kind: f.type === "text" ? "type" : "pop" }, p);
      const e = easeInOutCubic(p);
      const el: AnyEl = { ...f };
      for (const k of TWEEN_NUMERIC) {
        if (typeof b[k] === "number" && typeof f[k] === "number") el[k] = lerp(b[k], f[k], e);
      }
      if (typeof b.strokeColor === "string" && typeof f.strokeColor === "string") el.strokeColor = lerpColor(b.strokeColor, f.strokeColor, e);
      if (typeof b.backgroundColor === "string" && typeof f.backgroundColor === "string")
        el.backgroundColor = lerpColor(b.backgroundColor, f.backgroundColor, e);
      return el;
    }
    case "fade": {
      const e = easeInOutCubic(p);
      const src = b ?? f;
      return { ...src, opacity: (item.startOpacity ?? src.opacity ?? 100) * (1 - e) };
    }
  }
}

function strategyFor(mode: "add" | "update" | "remove", final: AnyEl, before?: AnyEl): StrategyItem {
  if (mode === "remove") {
    return { kind: "fade", final: before ?? final, before: before ?? final, startOpacity: before?.opacity ?? final.opacity ?? 100 };
  }
  if (mode === "add" || !before) {
    if (final.type === "arrow" || final.type === "line" || final.type === "freedraw") return { kind: "draw", final };
    if (final.type === "text") return { kind: "type", final, startChars: 0 };
    return { kind: "pop", final };
  }
  // update
  if (final.type === "text" && String(before.text ?? "") !== String(final.text ?? "")) {
    const fb = Array.from(String(final.text ?? ""));
    const bb = Array.from(String(before.text ?? ""));
    const isPrefix = bb.length < fb.length && bb.every((ch, i) => fb[i] === ch);
    return { kind: "type", final, before, startChars: isPrefix ? bb.length : 0 };
  }
  return { kind: "tween", final, before };
}

export class Animator {
  private api: any = null;
  private elements: AnyEl[] = [];
  private queue: Op[] = [];
  private current: Op | null = null;
  private token = 0;
  private loopActive = false;
  private fits = 0;
  private lastRenderAt = 0;
  onBusy: (busy: boolean) => void = () => {};
  onDebug: (msg: string) => void = () => {};
  onCameraLocked: () => void = () => {};
  debugEnabled = false;
  private cameraLocked = false;

  private debug(msg: string): void {
    if (this.debugEnabled) this.onDebug(msg);
  }

  /** True while the animator itself is driving updateScene (used to ignore echo onChange events). */
  isServerRendering(): boolean {
    return Date.now() - this.lastRenderAt < 140;
  }

  isCameraLocked(): boolean {
    return this.cameraLocked;
  }

  /** Called when the user touches the canvas (wheel/pointer/touch); stop all automatic camera moves. */
  lockCamera(): void {
    if (this.cameraLocked) return;
    this.cameraLocked = true;
    this.debug("camera locked by user interaction");
    this.onCameraLocked();
  }

  setApi(api: any): void {
    this.api = api;
    this.debug(`setApi working=${this.elements.length}`);
    this.render();
    if (this.elements.length) this.focus(undefined, 0.55, 1.15, 0);
    this.drain();
  }

  reset(elements: AnyEl[], view?: ViewState | null): void {
    this.token += 1;
    this.current = null;
    this.queue = [];
    this.elements = (elements ?? []).map((e) => ({ ...e, index: null }));
    this.debug(`reset n=${this.elements.length} api=${!!this.api} first=${JSON.stringify(this.elements[0]?.id)}`);
    this.render();
    if (view && Number.isFinite(view.scrollX) && Number.isFinite(view.scrollY) && Number.isFinite(view.zoom) && view.zoom > 0) {
      if (view.manual) this.cameraLocked = true;
      this.restoreView(view);
    } else if (this.elements.length) {
      this.focus(undefined, 0.55, 1.15, 0);
    }
    this.drain();
  }

  private restoreView(view: ViewState): void {
    if (!this.api) return;
    try {
      this.api.updateScene({
        appState: { scrollX: view.scrollX, scrollY: view.scrollY, zoom: { value: view.zoom } },
      });
    } catch (err) {
      console.warn("[animator] restoreView failed", err);
    }
  }

  enqueue(ops: Op[], _seq?: number): void {
    // Append to the queue instead of fast-forwarding the current animation.
    // This is what makes incremental tool calls play one after another, and prevents
    // a follow-up call (focus/save/next drawing step) from flashing the full diagram.
    this.queue.push(...ops);
    this.drain();
  }

  private find(id: string): AnyEl | undefined {
    return this.elements.find((e) => e.id === id);
  }

  /** Upsert an element, bumping its version above anything currently displayed. */
  private upsert(el: AnyEl): void {
    const i = this.elements.findIndex((e) => e.id === el.id);
    const next: AnyEl = { ...el, index: null };
    if (i >= 0) {
      const cur = this.elements[i];
      next.version = Math.max(cur.version ?? 1, next.version ?? 1) + 1;
      next.versionNonce = Math.floor(Math.random() * 2147483647);
      this.elements[i] = next;
    } else {
      next.version = Math.max(1, next.version ?? 1);
      next.versionNonce = next.versionNonce ?? Math.floor(Math.random() * 2147483647);
      this.elements.push(next);
    }
  }

  private render(): void {
    if (!this.api) return;
    this.lastRenderAt = Date.now();
    try {
      this.api.updateScene({ elements: this.elements.map((e) => ({ ...e, index: null })) });
      if (this.debugEnabled) {
        const scene = this.api.getSceneElements?.() ?? [];
        this.debug(`render working=${this.elements.length} scene=${scene.length}`);
      }
    } catch (err) {
      console.warn("[animator] updateScene failed", err);
    }
  }

  private focus(targetIds: string[] | undefined, zoomFactor = 0.55, maxZoom = 1.2, duration = 500): void {
    if (!this.api || this.cameraLocked) return;
    let targets = this.elements.filter((e) => !e.isDeleted);
    if (targetIds && targetIds.length) {
      const wanted = new Set(targetIds);
      const picked = targets.filter((e) => wanted.has(e.id));
      if (picked.length) targets = picked;
    }
    if (!targets.length) return;
    try {
      this.api.scrollToContent(targets, {
        fitToViewport: true,
        viewportZoomFactor: zoomFactor,
        animate: duration > 0,
        duration: Math.max(0, duration),
        minZoom: 0.15,
        maxZoom,
      });
    } catch (err) {
      console.warn("[animator] scrollToContent failed", err);
    }
  }

  private drain(): void {
    if (this.loopActive || !this.api) return;
    if (!this.queue.length) return;
    this.loopActive = true;
    this.onBusy(true);
    void (async () => {
      try {
        while (this.queue.length && this.api) {
          const token = ++this.token;
          const op = this.queue.shift()!;
          this.current = op;
          await this.runOp(op, token);
          if (token !== this.token) continue;
          this.current = null;
          if (op.kind !== "camera" && op.pause) {
            await sleep(op.pause);
          }
        }
      } finally {
        this.loopActive = false;
        if (!this.queue.length) this.onBusy(false);
        if (this.queue.length && this.api) this.drain();
      }
    })();
  }

  private async runOp(op: Op, token: number): Promise<void> {
    if (token !== this.token) return;

    if (op.kind === "camera") {
      this.focus(op.targetIds, op.zoomFactor ?? 0.55, op.maxZoom ?? 1.2, op.duration ?? 550);
      return;
    }

    if (op.kind === "clear") {
      const targets = this.elements.filter((e) => !e.isDeleted).map((e) => ({ final: e, before: e }));
      if (targets.length) {
        await this.animate(targets, "remove", op.duration ?? 220, token);
        if (token !== this.token) return;
      }
      this.elements = [];
      this.render();
      return;
    }

    const set = op.set ?? [];

    if (op.kind === "remove") {
      for (const el of set) this.upsert(el);
      this.render();
      const removeIds = op.removeIds ?? [];
      const targets = removeIds
        .map((id) => this.find(id))
        .filter((e): e is AnyEl => !!e)
        .map((e) => ({ final: e, before: e }));
      if (targets.length) {
        await this.animate(targets, "remove", op.duration ?? 200, token);
        if (token !== this.token) return;
      }
      const rm = new Set(removeIds);
      this.elements = this.elements.filter((e) => !rm.has(e.id));
      this.render();
      return;
    }

    // add / update
    const ids = new Set(op.ids ?? []);
    for (const el of set) if (!ids.has(el.id)) this.upsert(el);
    const beforeMap = new Map<string, AnyEl>();
    for (const b of op.before ?? []) beforeMap.set(b.id, b);
    const targets = set
      .filter((el) => ids.has(el.id))
      .map((final) => ({ final, before: beforeMap.get(final.id) ?? this.find(final.id) }));
    this.render();
    if (targets.length) {
      await this.animate(targets, op.kind === "update" ? "update" : "add", op.duration ?? 260, token);
      if (token !== this.token) return;
    }
    for (const el of set) this.upsert(el);
    this.render();
    if (op.camera) this.focus(undefined, 0.58, 1.15, 500);
  }

  private animate(
    targets: Array<{ final: AnyEl; before?: AnyEl }>,
    mode: "add" | "update" | "remove",
    duration: number,
    token: number,
  ): Promise<void> {
    const items = targets.map(({ final, before }) => strategyFor(mode, final, before));
    if (!items.length) return Promise.resolve();
    if (duration <= 0) {
      for (const it of items) {
        if (mode === "remove") {
          this.elements = this.elements.filter((e) => e.id !== it.final.id);
        } else {
          this.upsert(it.final);
        }
      }
      this.render();
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const start = now();
      let lastRender = -1;
      const finish = () => {
        try {
          this.api?.refresh?.();
        } catch {
          /* ignore */
        }
        resolve();
      };
      const tick = () => {
        if (token !== this.token) {
          resolve();
          return;
        }
        const p = Math.min(1, (now() - start) / duration);
        if (p >= 1) {
          for (const it of items) {
            if (mode === "remove") {
              this.elements = this.elements.filter((e) => e.id !== it.final.id);
            } else {
              this.upsert(it.final);
            }
          }
          this.render();
          finish();
          return;
        }
        const t = now();
        if (lastRender < 0 || t - lastRender >= 30) {
          lastRender = t;
          for (const it of items) {
            const frame = frameFor(it, p);
            this.upsert(frame);
          }
          this.render();
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }
}