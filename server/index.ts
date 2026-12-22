#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { dispatch } from "./actions.js";
import { rpcCall, startBridge, type Bridge } from "./bridge.js";
import { registerTools, type Invoke } from "./tools.js";

function log(msg: string): void {
  process.stderr.write(`[excalidraw-mcp] ${msg}\n`);
}

function findRoot(): string {
  if (process.env.EXCALIDRAW_ROOT) return path.resolve(process.env.EXCALIDRAW_ROOT);
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    const pkg = path.join(dir, "package.json");
    if (fs.existsSync(pkg)) {
      try {
        const j = JSON.parse(fs.readFileSync(pkg, "utf8"));
        if (j?.name === "excalidraw-live-mcp") return dir;
      } catch {
        /* keep walking */
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const standalone = argv.includes("--standalone");
  const port = Number(process.env.EXCALIDRAW_MCP_PORT ?? 3001);
  const root = findRoot();
  const webDir = path.join(root, "dist", "web");

  let bridge: Bridge | null = null;
  let invoke: Invoke;

  try {
    bridge = await startBridge(root, port, webDir);
    const store = bridge.store;
    invoke = async (method, args) => dispatch(store, method, args);
    log(`bridge listening on http://127.0.0.1:${port}`);
  } catch (err: any) {
    if (err?.code === "EADDRINUSE" || err?.cause?.code === "EADDRINUSE") {
      if (standalone) {
        log(`port ${port} is already in use — a bridge is already running at http://127.0.0.1:${port}`);
        process.exit(0);
      }
      log(`port ${port} already in use — forwarding tool calls to the running bridge over HTTP`);
      invoke = (method, args) => rpcCall(port, method, args);
    } else {
      throw err;
    }
  }

  if (standalone) {
    const url = `http://127.0.0.1:${port}`;
    process.stdout.write(`\n  Excalidraw Live MCP bridge\n  ────────────────────────────────────────────\n  Open the canvas: ${url}\n  MCP tools are served to OpenCode automatically on port ${port}.\n  Keep this process running while you chat.\n\n`);
    const stop = () => {
      if (bridge) bridge.close().finally(() => process.exit(0));
      else process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    if (bridge) {
      const keepAlive = setInterval(() => undefined, 1 << 30);
      keepAlive.unref?.();
    }
    return;
  }

  // MCP stdio server
  const server = new McpServer(
    { name: "excalidraw-live", version: "0.2.0" },
    {
      instructions:
        "You are drawing live on a shared Excalidraw canvas the user is watching. " +
        "Stream the drawing: call draw_elements in many small sequential calls (1–3 elements per call) as you think, starting with a shape or text then arrows/labels/notes. Never batch a whole diagram into one call. " +
        "Never call clear_canvas unless the user explicitly asks to clear/reset/wipe. For a new question, leave old drawings untouched and start in fresh space: call get_scene and use nextArea, or pass place:'right' to draw_elements. If the user asks about what is currently visible, use get_scene and update/annotate those elements instead of redrawing. " +
        "Keep lines away from writing: connect shapes with arrows using from/to element ids (server routes around nodes/labels/notes), and do not draw lines across text. Every call animates immediately and queues smoothly behind previous calls.",
    },
  );
  registerTools(server, invoke);
  const transport = new StdioServerTransport();

  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    const done = () => process.exit(0);
    if (bridge) bridge.close().finally(done);
    else done();
    setTimeout(done, 800).unref?.();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.stdin.on("end", shutdown);
  process.stdin.on("close", shutdown);
  process.on("uncaughtException", (e) => log(`uncaught: ${e?.stack ?? e}`));
  process.on("unhandledRejection", (e: any) => log(`unhandled: ${e?.stack ?? e}`));

  transport.onclose = shutdown;
  await server.connect(transport);
  log("MCP stdio server connected");
}

main().catch((err) => {
  log(`fatal: ${err?.stack ?? err}`);
  process.exit(1);
});