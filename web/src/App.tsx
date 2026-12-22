import { Excalidraw, FONT_FAMILY, getSceneVersion } from "@excalidraw/excalidraw";
import { useEffect, useRef } from "react";
import { Animator } from "./animator";

// Register our single bundled font (Lexend) into Excalidraw's family-name lookup.
// The @font-face rule lives in styles.css; numeric id 4 avoids clashing with built-ins.
Object.assign(FONT_FAMILY as Record<string, number>, { Lexend: 4 });

function wsUrl(): string {
  const params = new URLSearchParams(window.location.search);
  let port = params.get("ws");
  if (!port) {
    port = window.location.port === "5173" ? "3001" : window.location.port || "3001";
  }
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${window.location.hostname}:${port}/ws`;
}

export function App() {
  const animatorRef = useRef<Animator | null>(null);
  if (!animatorRef.current) animatorRef.current = new Animator();
  const animator = animatorRef.current;
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const busyRef = useRef(false);
  const sceneLoadedRef = useRef(false);
  const pendingElementsRef = useRef<any[] | null>(null);
  const elementTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSceneSigRef = useRef<number | null>(null);
  const lastViewKeyRef = useRef<string>("");
  const sendMsg = (msg: any) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        /* ignore */
      }
    }
  };
  const sendLog = (level: string, text: string) => sendMsg({ type: "log", level, text: String(text).slice(0, 2000) });

  const handleCanvasChange = (elements: readonly any[], appState: any) => {
    if (!sceneLoadedRef.current) return;

    // Manual element edits -> debounce and sync back to the server (skip echoes from animator/render).
    if (!busyRef.current && !animator.isServerRendering()) {
      const sig = getSceneVersion(elements as any);
      if (sig !== lastSceneSigRef.current) {
        pendingElementsRef.current = elements as any[];
        if (elementTimerRef.current) clearTimeout(elementTimerRef.current);
        elementTimerRef.current = setTimeout(() => {
          if (!sceneLoadedRef.current || busyRef.current || animator.isServerRendering()) return;
          const pending = pendingElementsRef.current;
          if (!pending) return;
          const s = getSceneVersion(pending as any);
          if (s === lastSceneSigRef.current) return;
          lastSceneSigRef.current = s;
          pendingElementsRef.current = null;
          sendMsg({ type: "user_sync", elements: pending });
        }, 220);
      }
    }

    // Viewport (zoom/scroll/manual flag) -> save so reload restores the same view.
    const scrollX = Number(appState?.scrollX);
    const scrollY = Number(appState?.scrollY);
    const zoom = Number(appState?.zoom?.value);
    if (Number.isFinite(scrollX) && Number.isFinite(scrollY) && Number.isFinite(zoom) && zoom > 0) {
      const manual = animator.isCameraLocked();
      const key = `${scrollX.toFixed(2)}|${scrollY.toFixed(2)}|${zoom.toFixed(4)}|${manual}`;
      if (key !== lastViewKeyRef.current) {
        lastViewKeyRef.current = key;
        if (viewTimerRef.current) clearTimeout(viewTimerRef.current);
        viewTimerRef.current = setTimeout(() => {
          sendMsg({ type: "view", view: { scrollX, scrollY, zoom, manual } });
        }, 300);
      }
    }
  };

  useEffect(() => {
    const origError = console.error;
    const origWarn = console.warn;
    const fmt = (args: any[]) => args.map((a) => (a instanceof Error ? a.stack || a.message : typeof a === "string" ? a : JSON.stringify(a))).join(" ");
    console.error = (...args: any[]) => {
      sendLog("error", fmt(args));
      origError.apply(console, args);
    };
    console.warn = (...args: any[]) => {
      sendLog("warn", fmt(args));
      origWarn.apply(console, args);
    };
    const onErr = (ev: ErrorEvent) => sendLog("uncaught", `${ev.message} @ ${ev.filename}:${ev.lineno}`);
    const onRej = (ev: PromiseRejectionEvent) => sendLog("rejection", String(ev.reason?.stack ?? ev.reason));
    window.addEventListener("error", onErr);
    window.addEventListener("unhandledrejection", onRej);
    return () => {
      console.error = origError;
      console.warn = origWarn;
      window.removeEventListener("error", onErr);
      window.removeEventListener("unhandledrejection", onRej);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("debug")) {
      animator.debugEnabled = true;
      animator.onDebug = (msg) => sendLog("debug", msg);
    }
    animator.onBusy = (b) => {
      busyRef.current = b;
    };
  }, [animator]);

  // If the user touches the canvas (zoom/pan/click/touch), stop all automatic camera moves
  // for the rest of the page session so their viewport is never yanked while drawing continues.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const lock = () => animator.lockCamera();
    const events: Array<keyof HTMLElementEventMap> = ["wheel", "pointerdown", "touchstart"];
    for (const ev of events) el.addEventListener(ev, lock, { passive: true, capture: true });
    return () => {
      for (const ev of events) el.removeEventListener(ev, lock, { capture: true } as any);
    };
  }, [animator]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(wsUrl());
      } catch {
        retry = setTimeout(connect, 1200);
        return;
      }
      wsRef.current = ws;
      ws.onopen = () => {
        sendLog("info", "ws connected");
        try {
          ws?.send(JSON.stringify({ type: "hello" }));
        } catch {
          /* ignore */
        }
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === "scene") {
            sendLog("info", `scene ${Array.isArray(msg.elements) ? msg.elements.length : 0} elements`);
            const elements = Array.isArray(msg.elements) ? msg.elements : [];
            pendingElementsRef.current = null;
            if (elementTimerRef.current) clearTimeout(elementTimerRef.current);
            lastSceneSigRef.current = getSceneVersion(elements as any);
            animator.reset(elements, msg.view ?? null);
            sceneLoadedRef.current = true;
          } else if (msg.type === "animate") {
            pendingElementsRef.current = null;
            if (elementTimerRef.current) clearTimeout(elementTimerRef.current);
            animator.enqueue(Array.isArray(msg.ops) ? msg.ops : [], msg.seq);
          }
        } catch (err) {
          sendLog("message-error", String((err as any)?.stack ?? err));
        }
      };
      ws.onclose = () => {
        if (!disposed) retry = setTimeout(connect, 1200);
      };
      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          /* ignore */
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      sceneLoadedRef.current = false;
      if (retry) clearTimeout(retry);
      if (elementTimerRef.current) clearTimeout(elementTimerRef.current);
      if (viewTimerRef.current) clearTimeout(viewTimerRef.current);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    };
  }, [animator]);

  return (
    <div className="app">
      <div ref={canvasRef} style={{ position: "absolute", inset: 0 }}>
        <Excalidraw
          excalidrawAPI={(api) => animator.setApi(api)}
          onChange={handleCanvasChange}
          initialData={{ elements: [], appState: { showWelcomeScreen: false } as any, files: {} }}
          theme="light"
        />
      </div>
    </div>
  );
}