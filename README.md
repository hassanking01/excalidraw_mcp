# Excalidraw Live MCP

A small local server and a local Excalidraw page. You ask an LLM (in OpenCode) to explain something, the LLM calls tools on this server, and the drawing appears on the page in your browser step by step.

```
OpenCode (LLM) --MCP over stdio--> server/index.js --WebSocket--> browser page (Excalidraw)
                                        |
                                        +--> scenes/current.excalidraw  (auto-saved scene)
```

## How MCP works here (short version)

OpenCode can start an external program called an **MCP server**. That program exposes **tools**: functions with a name, an input schema, and a return value. When the LLM wants to use one, OpenCode sends the call to the program over stdin/stdout (JSON-RPC) and gives the result back to the LLM. That's it — MCP is just the agreed format for "here are my functions, call them".

This one program does two jobs:

1. **MCP server (stdio)** — the tools listed below.
2. **Local bridge (HTTP + WebSocket on `127.0.0.1:3001`)** — serves the browser page, and pushes scene updates / animation plans to it over `/ws`. It also stores the scene on disk.

The page is real Excalidraw (the official `@excalidraw/excalidraw` package). For every tool call the server sends an **animation plan** (add shape, type text, draw arrow, move camera), and the page plays it locally using Excalidraw's own JS API (`updateScene`, `scrollToContent`). The agent streams the drawing in small `draw_elements` calls (1–3 elements per call) as it thinks; the browser queues each call and animates it smoothly one after another.

If port 3001 is already taken (a standalone bridge is running), the MCP process does not start a second server; it just forwards tool calls to the running bridge over HTTP (`/api/rpc`). So `npm start` and OpenCode never fight over the port.

## Setup

Requirements: Node.js 20+ (tested on 26) and npm.

```bash
git clone https://github.com/hassanking01/excalidraw_mcp.git
cd excalidraw_mcp
npm install
npm run build        # builds page -> dist/web and server -> dist/server
```

`dist/` is git-ignored, so build after every fresh clone.

Add this to `~/.config/opencode/opencode.json` (use your real absolute path):

```json
{
  "mcp": {
    "servers": {
      "excalidraw": {
        "type": "local",
        "command": ["node", "/path/to/excalidraw_mcp/dist/server/index.js"],
        "cwd": "/path/to/excalidraw_mcp",
        "protocol": "legacy"
      }
    }
  }
}
```

Fully restart OpenCode. `opencode mcp list` should show `✓ excalidraw connected`. In OpenCode the tools show up as `tools.excalidraw.*`.

Env vars if needed: `EXCALIDRAW_MCP_PORT` (default `3001`), `EXCALIDRAW_HOST` (default `127.0.0.1`).

## Run the server (and the page)

```bash
npm start            # standalone bridge on http://127.0.0.1:3001
```

Keep it running. Open **http://127.0.0.1:3001** — the page connects to the bridge and shows a green "Live MCP connected" pill when it's ready. Then ask OpenCode:

> explain how DNS resolution works using excalidraw

New questions/drawings are placed in fresh space to the right of existing content (never clearing unless you explicitly ask). You can also say "clear the canvas and ..." to reset.

`npm start` is optional, but recommended: without it the MCP process starts the bridge itself when OpenCode spawns it, so the page only works while that OpenCode session is alive. With `npm start`, the page exists before you chat and reconnects automatically.

**Hosting:** it's a single local server; there is no auth or multi-user support. It binds to localhost only. To reach it from another machine, change `EXCALIDRAW_HOST` or put a reverse proxy (with WebSocket upgrade on `/ws`) in front of it. The page is static files from `dist/web`; nothing else is needed. Don't run two standalone bridges on the same port.

**Dev:** `npm run dev` runs Vite for the page on `:5173` plus the bridge on `:3001` (via `tsx`). Rebuild and restart the bridge after changing server code.

## Tools

| Tool | What it does |
|---|---|
| `draw_elements` | **Live streaming tool.** Call it repeatedly with 1–3 elements (max 6 per call) as the explanation unfolds; each call animates immediately and queues behind previous calls. Specs: `rectangle`, `ellipse`, `diamond`, `note` (optional `label`), `text`, `arrow`/`line` (bound via `from`/`to` ids or explicit points), `freedraw`, `frame`. `place: right|below|left|above` shifts a new batch into fresh space without clearing. Arrows are auto-routed around nodes, labels, notes and text. |
| `update_elements` | Updates by id: label/text, color, `x`/`y`, `width`/`height`, opacity, arrowheads, etc. Tweened/typed animation. Use this to annotate existing content instead of redrawing. |
| `delete_elements` | Fades out elements; bound labels go too, attached arrows stay but unbind. |
| `clear_canvas` | Fades out everything. Only for explicit "clear/reset" requests — never used automatically for a new question. |
| `get_scene` | Compact summary of the canvas (ids, types, labels, arrow bindings, bounds) plus `nextArea` (fresh empty x/y to the right) for starting a new drawing without clearing. |
| `focus` | Moves/zooms the camera, all content or specific ids. |
| `save_diagram` | Saves `scenes/<name>.excalidraw`. |

Shapes: rectangle (rounded), ellipse, diamond, note (sticky yellow). Colors: `blue green orange purple teal red pink yellow gray` or hex via `stroke`/`bg`. Edge `style`: `solid dashed dotted`. `speed`: `fast|normal|slow`.

**Typical agent use:** call `get_scene` for `nextArea` (or `draw_elements` with `place:'right'`) → stream the drawing with many small `draw_elements` calls → reply to you in text. For follow-ups about what is on screen, use `get_scene` and `update_elements` / `draw_elements` (appends) rather than clearing. Tool results return immediately with `animationMs`; animations play while the LLM keeps talking and queue in order if new calls arrive mid-animation.

## Animation

- shapes: scale/fade pop in
- labels and notes: type out character by character
- arrows, lines, freedraw: draw progressively along their points (arrowhead appears at the end)
- updates: position/size/opacity/color tween; changed labels re-type
- deletes/clear: fade out
- camera: Excalidraw's built-in `scrollToContent(..., { animate: true })` glides to fit the growing content
- new tool calls **queue** behind the current animation instead of jumping the current one to its final state, so streaming stays visible end to end.

The page runs this with `requestAnimationFrame` (~30 fps) and `excalidrawAPI.updateScene`.

## Files

```
server/   index.ts (entry: MCP + bridge)  bridge.ts (HTTP/WS/RPC)  actions.ts (tools)
          elements.ts (element builders/bindings)  layout.ts  tools.ts  store.ts  constants.ts
web/      src/App.tsx (Excalidraw + WS)  src/animator.ts (plays plans)  src/main.tsx
scenes/   current.excalidraw (auto)  mcp-flow.excalidraw  transformer-pipeline.excalidraw
dist/     build output (not in git)
```

## Limits

- `update_elements` moving/resizing a shape does not re-route arrows bound to it; delete the arrow and redraw (or redraw the diagram).
- Text sizes are estimated, not measured with canvas fonts; very long labels can look slightly tight.
- No image elements. Supported: rectangle, ellipse, diamond, note, text, arrow, line, freedraw, frame.
- Local, single-user, no auth/collab.