import fs from "node:fs";
import path from "node:path";
import type { WebSocket } from "ws";
import type { Element } from "./constants.js";
import { sanitizeId } from "./elements.js";

export interface Op {
  kind: "add" | "update" | "remove" | "clear" | "camera";
  /** Elements to upsert (final state) before/after animating. */
  set?: Element[];
  /** Element ids that should animate in this op. */
  ids?: string[];
  /** Previous state for tweened updates. */
  before?: Element[];
  /** Element ids to fade out and remove. */
  removeIds?: string[];
  /** Animation duration in ms. */
  duration?: number;
  /** Extra pause after finishing the op. */
  pause?: number;
  /** Ask the page to (re)fit the camera to the current content. */
  camera?: boolean;
  /** For camera-only ops: ids to focus on. */
  targetIds?: string[];
  zoomFactor?: number;
  maxZoom?: number;
}

export class SceneStore {
  readonly rootDir: string;
  readonly scenesDir: string;
  readonly currentFile: string;
  elements: Element[] = [];
  files: Record<string, any> = {};
  clients = new Set<WebSocket>();
  seq = 0;
  private counters = new Map<string, number>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    this.scenesDir = path.join(rootDir, "scenes");
    this.currentFile = path.join(this.scenesDir, "current.excalidraw");
    fs.mkdirSync(this.scenesDir, { recursive: true });
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.currentFile)) return;
      const raw = JSON.parse(fs.readFileSync(this.currentFile, "utf8"));
      const loaded = Array.isArray(raw?.elements) ? raw.elements : [];
      this.elements = loaded
        .filter((e: any) => e && typeof e === "object" && !e.isDeleted)
        .map((e: any) => ({ ...e, index: null }));
      this.files = raw?.files && typeof raw.files === "object" ? raw.files : {};
    } catch {
      this.elements = [];
    }
  }

  scenePayload(): { type: "excalidraw"; version: number; source: string; elements: Element[]; appState: Record<string, any>; files: Record<string, any> } {
    return { type: "excalidraw", version: 2, source: "excalidraw-live-mcp", elements: this.elements, appState: {}, files: this.files };
  }

  schedulePersist(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        fs.writeFileSync(this.currentFile, JSON.stringify(this.scenePayload()));
      } catch {
        /* non-fatal */
      }
    }, 250);
  }

  saveNamed(name?: string): string {
    const base = (name ?? "diagram").replace(/[^A-Za-z0-9_-]/g, "-").replace(/-+/g, "-").slice(0, 60) || "diagram";
    const file = path.join(this.scenesDir, base.endsWith(".excalidraw") ? base : `${base}.excalidraw`);
    fs.writeFileSync(file, JSON.stringify(this.scenePayload(), null, 1));
    return file;
  }

  get(id: string): Element | undefined {
    return this.elements.find((e) => e.id === id);
  }

  has(id: string): boolean {
    return this.elements.some((e) => e.id === id);
  }

  /** Allocate a unique id: use `desired` if free, else append -2, -3...; otherwise prefix+number. */
  uniqueId(desired: unknown, prefix: string): string {
    const used = new Set(this.elements.map((e) => e.id));
    // also reserve ids present in pending ops? created elements are added sequentially, so fine.
    const base = sanitizeId(desired);
    if (base) {
      if (!used.has(base)) return base;
      let i = 2;
      while (used.has(`${base}-${i}`)) i++;
      return `${base}-${i}`;
    }
    let n = (this.counters.get(prefix) ?? 0) + 1;
    while (used.has(`${prefix}${n}`)) n++;
    this.counters.set(prefix, n);
    return `${prefix}${n}`;
  }

  replaceElement(next: Element): void {
    const i = this.elements.findIndex((e) => e.id === next.id);
    if (i >= 0) this.elements[i] = next;
    else this.elements.push(next);
  }

  removeElement(id: string): void {
    this.elements = this.elements.filter((e) => e.id !== id);
  }

  broadcast(msg: unknown): void {
    const data = JSON.stringify(msg);
    for (const ws of this.clients) {
      if (ws.readyState === 1) {
        try {
          ws.send(data);
        } catch {
          /* ignore */
        }
      }
    }
  }

  sendScene(ws: WebSocket): void {
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: "scene", elements: this.elements, files: this.files, seq: this.seq }));
  }

  sendOps(ops: Op[]): number {
    if (!ops.length) return this.seq;
    this.seq += 1;
    this.broadcast({ type: "animate", seq: this.seq, ops });
    this.schedulePersist();
    return this.seq;
  }

  /** Let pages know someone is thinking / a prompt just arrived (optional status toast). */
  sendStatus(status: { phase: "thinking" | "done"; text?: string }): void {
    this.broadcast({ type: "status", ...status });
  }
}