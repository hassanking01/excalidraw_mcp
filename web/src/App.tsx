import { Excalidraw } from "@excalidraw/excalidraw";
import { useEffect, useRef, useState } from "react";
import { Animator } from "./animator";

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

  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const sendLog = (level: string, text: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: "log", level, text: String(text).slice(0, 2000) }));
      } catch {
        /* ignore */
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
      setBusy(b);
      if (!b) setNote("");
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
        setConnected(true);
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
            animator.reset(Array.isArray(msg.elements) ? msg.elements : []);
          } else if (msg.type === "animate") {
            animator.enqueue(Array.isArray(msg.ops) ? msg.ops : [], msg.seq);
          } else if (msg.type === "status") {
            setNote(String(msg.text ?? ""));
          }
        } catch (err) {
          sendLog("message-error", String((err as any)?.stack ?? err));
        }
      };
      ws.onclose = () => {
        setConnected(false);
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
      if (retry) clearTimeout(retry);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    };
  }, [animator]);

  const statusText = !connected
    ? "Waiting for the MCP bridge — start it with npm start"
    : busy
      ? note || "Drawing…"
      : "Live MCP connected — ask your LLM to explain something";

  return (
    <div className="app">
      <Excalidraw
        excalidrawAPI={(api) => animator.setApi(api)}
        initialData={{ elements: [], appState: { showWelcomeScreen: false } as any, files: {} }}
        theme="light"
      />
      <div className={`hud ${connected ? "on" : "off"} ${busy ? "busy" : ""}`}>
        <span className="dot" />
        <span>{statusText}</span>
      </div>
    </div>
  );
}