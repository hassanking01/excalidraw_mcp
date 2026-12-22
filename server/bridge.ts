import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { dispatch } from "./actions.js";
import { SceneStore } from "./store.js";

export interface Bridge {
  port: number;
  store: SceneStore;
  server: http.Server;
  wss: WebSocketServer;
  close: () => Promise<void>;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".ico": "image/x-icon",
  ".map": "application/json",
};

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > 20 * 1024 * 1024) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * Start the local bridge: static web app + WebSocket scene sync + HTTP RPC.
 * Binds to 127.0.0.1 only (unless EXCALIDRAW_HOST is set).
 */
export function startBridge(rootDir: string, port: number, webDir: string): Promise<Bridge> {
  const log = (msg: string) => process.stderr.write(`[excalidraw-bridge] ${msg}\n`);
  const store = new SceneStore(rootDir);
  const host = process.env.EXCALIDRAW_HOST || "127.0.0.1";

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      if (req.method === "GET" && url.pathname === "/api/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, clients: store.clients.size, elements: store.elements.length }));
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/scene") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(store.scenePayload()));
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/slow") {
        // test helper: delayed 1x1 gif used to hold the page "load" event for screenshots
        const ms = Math.min(20000, Math.max(0, Number(url.searchParams.get("ms") ?? 3000)));
        setTimeout(() => {
          res.writeHead(200, { "content-type": "image/gif" });
          res.end(Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"));
        }, ms);
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/rpc") {
        const raw = await readBody(req);
        let payload: any;
        try {
          payload = JSON.parse(raw || "{}");
        } catch {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Invalid JSON" }));
          return;
        }
        try {
          const result = dispatch(store, String(payload.method), payload.args ?? {});
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true, result }));
        } catch (err: any) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: err?.message ?? String(err) }));
        }
        return;
      }

      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { "content-type": "text/plain" });
        res.end("Method not allowed");
        return;
      }

      // static files
      let rel = decodeURIComponent(url.pathname);
      if (rel === "/" || rel === "") rel = "/index.html";
      let file = path.normalize(path.join(webDir, rel));
      if (!file.startsWith(webDir)) {
        res.writeHead(403, { "content-type": "text/plain" });
        res.end("Forbidden");
        return;
      }
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        const indexFile = path.join(webDir, "index.html");
        if (!path.extname(rel) && fs.existsSync(indexFile)) file = indexFile;
        else {
          res.writeHead(404, { "content-type": "text/plain" });
          res.end("Not found");
          return;
        }
      }
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        "content-type": MIME[ext] ?? "application/octet-stream",
        "cache-control": ext === ".html" ? "no-cache" : "public, max-age=3600",
      });
      fs.createReadStream(file).pipe(res);
    } catch (err: any) {
      if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
      res.end(`Server error: ${err?.message ?? err}`);
    }
  });

  const wss = new WebSocketServer({ server, path: "/ws" });
  // The HTTP server emits the real startup error (e.g. EADDRINUSE); swallow ws's mirrored error event.
  wss.on("error", () => undefined);
  wss.on("connection", (ws: WebSocket) => {
    store.clients.add(ws);
    store.sendScene(ws);
    ws.on("close", () => store.clients.delete(ws));
    ws.on("error", () => store.clients.delete(ws));
    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(String(data));
        if (msg?.type === "log") log(`[page:${msg.level ?? "log"}] ${msg.text ?? ""}`);
        if (msg?.type === "sync") store.sendScene(ws);
        if (msg?.type === "user_sync") store.applyUserElements(msg.elements);
        if (msg?.type === "view") store.setView(msg.view);
      } catch {
        /* ignore non-JSON */
      }
    });
  });

  return new Promise((resolve, reject) => {
    const onError = (err: any) => {
      server.removeListener("listening", onListening);
      wss.close();
      reject(err);
    };
    const onListening = () => {
      server.removeListener("error", onError);
      resolve({
        port,
        store,
        server,
        wss,
        close: () =>
          new Promise<void>((res) => {
            for (const ws of store.clients) {
              try {
                ws.close();
              } catch {
                /* ignore */
              }
            }
            wss.close();
            server.close(() => res());
          }),
      });
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

/** Call the bridge over HTTP (used when another process already owns the port). */
export async function rpcCall(port: number, method: string, args: any): Promise<any> {
  const resp = await fetch(`http://127.0.0.1:${port}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method, args }),
  });
  const data: any = await resp.json();
  if (!data?.ok) throw new Error(data?.error ?? `RPC failed (${resp.status})`);
  return data.result;
}