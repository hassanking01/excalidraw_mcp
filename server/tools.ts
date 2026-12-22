import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export type Invoke = (method: string, args: any) => Promise<any>;

function ok(result: any) {
  return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
}

function fail(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return { isError: true, content: [{ type: "text" as const, text: `Error: ${message}` }] };
}

export function registerTools(server: McpServer, invoke: Invoke): void {
  const reg = (name: string, description: string, inputSchema: any, method: string) => {
    server.registerTool(name, { description, inputSchema }, (async (args: any) => {
      try {
        return ok(await invoke(method, args ?? {}));
      } catch (err) {
        return fail(err);
      }
    }) as any);
  };

  reg(
    "draw_diagram",
    "ONE-CALL diagram builder for explaining concepts. Creates a hand-drawn Excalidraw flowchart/concept map; the open browser page animates it smoothly (shapes pop in, labels type, arrows draw, notes type, camera follows). The server handles layout, sizing, arrow bindings and camera — do NOT compute coordinates. It APPENDS to the current canvas, so call clear_canvas first for a fresh diagram. Keep it token-light: put the whole diagram in ONE call. " +
      "nodes: [{id? (short key used by edges), label, shape?: rectangle|ellipse|diamond|note, color?: blue|green|orange|purple|teal|red|pink|yellow|gray, x?, y?, w?, h?, stroke?, bg?, textColor?, fontSize?, strokeStyle?: solid|dashed|dotted, group?}]. " +
      "edges: [{from (node id), to (node id), label?, style?: solid|dashed|dotted, color?, arrowhead?: arrow|triangle|dot|bar|none, both?: true, routing?: elbow|straight|below|right}]. " +
      "texts: short explanation notes placed below the graph: ['note text', ...] or [{text, x?, y?, width?, fontSize?, color?, textAlign?}]. " +
      "direction: 'LR' (default) or 'TB'. layout: 'grid' or 'free' (free uses node x/y). speed: fast|normal|slow. " +
      "Returns {nodes:{key:elementId}, edges:[ids], texts:[ids], animationMs}.",
    z.object({
      nodes: z.array(z.any()).describe("Nodes: {id?, label, shape?, color?, x?, y?, w?, h?, bg?, stroke?, textColor?, fontSize?, group?}"),
      edges: z.array(z.any()).optional().describe("Edges: {from, to, label?, style?, color?, arrowhead?, both?, routing?}"),
      texts: z.array(z.any()).optional().describe("Notes: string or {text, x?, y?, width?, fontSize?, color?, textAlign?}"),
      direction: z.enum(["LR", "TB"]).optional().describe("Layout direction, default LR"),
      layout: z.string().optional().describe("'grid' or 'free'"),
      gap: z.number().optional().describe("Layout gap in px"),
      speed: z.enum(["fast", "normal", "slow"]).optional(),
    }),
    "draw_diagram",
  );

  reg(
    "draw_elements",
    "Draw arbitrary Excalidraw elements in order (for custom drawings/icons/doodles/annotations beyond flowcharts). Elements are revealed sequentially with animation. Accepted specs (all optional unless noted): " +
      "shape: {type:'rectangle'|'ellipse'|'diamond'|'note', x, y, w?, h?, label?, color?, bg?, stroke?, textColor?, fontSize?, strokeStyle?, strokeWidth?, roughness?, opacity?, group?} — label creates a bound centered text. " +
      "text: {type:'text', text, x, y, fontSize?, fontFamily?: hand|normal|code, color?, width? (wraps), textAlign?}. " +
      "arrow/line: {type:'arrow'|'line', from?: existingElementId, to?: existingElementId, routing?: straight|elbow|below|right, elbow?: true, startSide?, endSide?, arrowhead?: arrow|triangle|dot|bar|none, startArrowhead?, both?, style?, color?, strokeWidth?} OR {type, x, y, points?: [[dx,dy],...]} (no from/to; width/height acts as dx/dy when no points). " +
      "freedraw: {type:'freedraw', x, y, points:[[dx,dy],...], color?, strokeWidth?} — freehand pen strokes (icons, circles, underlines, arrows). " +
      "frame: {type:'frame', x, y, w, h, name?}. " +
      "Arrows with from/to may reference elements created earlier in the same call or already on the canvas. Angles/sizes are in scene px. APPENDS to canvas; clear_canvas first for a fresh view. speed: fast|normal|slow. Returns {ids, count, animationMs}.",
    z.object({
      elements: z.array(z.any()).describe("Element specs, drawn in array order"),
      speed: z.enum(["fast", "normal", "slow"]).optional(),
    }),
    "draw_elements",
  );

  reg(
    "update_elements",
    "Update existing elements by id with animation (tween position/size/color, type new label text). Each update: {id, x?, y?, width?, height?, opacity?, angle?, strokeColor?, backgroundColor?, color? (palette name), bg?, fillStyle?: hachure|solid|zigzag, strokeStyle?, strokeWidth?, roughness?, roundness?, startArrowhead?, endArrowhead?, text? or label? (new text; on shapes updates the bound label and re-centers it), textColor?, fontSize?, fontFamily?, group?}. Returns {updated}. Use get_scene to find ids.",
    z.object({
      updates: z.array(z.any()).describe("Array of {id, ...fields}"),
      speed: z.enum(["fast", "normal", "slow"]).optional(),
    }),
    "update_elements",
  );

  reg(
    "delete_elements",
    "Fade out and delete elements by id. Deleting a shape also deletes its bound label; arrows attached to it are kept but unbound. Returns {removed}.",
    z.object({ ids: z.array(z.string()).describe("Element ids to delete") }),
    "delete_elements",
  );

  reg(
    "clear_canvas",
    "Fade out and remove everything on the canvas (use before drawing a new diagram with draw_diagram). Returns {cleared}.",
    z.object({}),
    "clear_canvas",
  );

  reg(
    "get_scene",
    "Return a compact summary of what is currently on the canvas: {count, items:[{id,type,text|label,from?,to?,x,y,w,h}], bounds}. Bound label text children are hidden unless includeText=true.",
    z.object({ includeText: z.boolean().optional() }),
    "get_scene",
  );

  reg(
    "focus",
    "Smoothly move/zoom the camera to fit the whole canvas or specific element ids. zoomFactor (0.1-1, default 0.55) is how much of the viewport the content should fill; maxZoom default 1.2.",
    z.object({
      ids: z.array(z.string()).optional(),
      zoomFactor: z.number().optional(),
      maxZoom: z.number().optional(),
      duration: z.number().optional(),
    }),
    "focus",
  );

  reg(
    "save_diagram",
    "Save the current scene as an .excalidraw file in the project's scenes/ folder. Returns {path}.",
    z.object({ name: z.string().optional() }),
    "save_diagram",
  );
}