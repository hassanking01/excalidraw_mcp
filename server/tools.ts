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
    "draw_elements",
    "PRIMARY LIVE-DRAWING TOOL. Call this REPEATEDLY as you explain: send 1–3 elements per call (max 6) — e.g. one shape, its label, one arrow/line, one note — wait for the result, then call it again for the next piece while you keep thinking. The browser animates each call immediately and queues follow-up calls smoothly, so do NOT batch a whole diagram into one call. " +
      "It APPENDS to the canvas; NEVER clear the canvas first unless the user explicitly asked. For a new question, leave the old drawing alone: call get_scene once and start at nextArea.x / nextArea.y, or pass place:'right' (or below/left/above) to shift the whole batch into fresh empty space automatically. " +
      "Accepted specs: " +
      "shape: {type:'rectangle'|'ellipse'|'diamond'|'note', x, y, w?, h?, label?, color?, bg?, stroke?, textColor?, fontSize?, strokeStyle?, strokeWidth?, roughness?, opacity?, group?} — label creates a bound centered text. " +
      "text: {type:'text', text, x, y, fontSize?, color?, width? (wraps), textAlign?}. All text uses the Lexend font automatically. " +
      "arrow/line: PREFER {type:'arrow'|'line', from?: existingElementId, to?: existingElementId, routing?: straight|elbow|below|right, elbow?: true, startSide?, endSide?, arrowhead?: arrow|triangle|dot|bar|none, startArrowhead?, both?, style?, color?, strokeWidth?} so the server binds and routes it around nodes/writing. Or {type, x, y, points?: [[dx,dy],...]} / width/height as dx/dy; explicit straight arrows are re-routed away from text automatically. " +
      "freedraw: {type:'freedraw', x, y, points:[[dx,dy],...], color?, strokeWidth?} — freehand pen strokes. " +
      "frame: {type:'frame', x, y, w, h, name?}. " +
      "Arrows with from/to may reference elements created earlier in the same call or already on the canvas; they return ids in {ids}. speed: fast|normal|slow. Returns {ids, count, animationMs}.",
    z.object({
      elements: z.array(z.any()).describe("1–3 element specs per call, drawn in array order (max 6 per call)"),
      place: z
        .enum(["right", "below", "left", "above"])
        .optional()
        .describe("Shift this whole new batch into fresh space on that side of existing content (no clearing)"),
      speed: z.enum(["fast", "normal", "slow"]).optional(),
    }),
    "draw_elements",
  );

  reg(
    "update_elements",
    "Update existing elements by id with animation (tween position/size/color, type new label text). Use this to annotate/answer questions about what is already on screen instead of redrawing it. Each update: {id, x?, y?, width?, height?, opacity?, angle?, strokeColor?, backgroundColor?, color? (palette name), bg?, fillStyle?: hachure|solid|zigzag, strokeStyle?, strokeWidth?, roughness?, roundness?, startArrowhead?, endArrowhead?, text? or label? (new text; on shapes updates the bound label and re-centers it), textColor?, fontSize?, group?}. Returns {updated}. Use get_scene to find ids.",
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
    "ONLY call this when the user explicitly asks to clear/reset/wipe the canvas. NEVER clear just to start a new question or diagram — keep old content and draw in fresh space to the right (get_scene nextArea, or draw_elements place:'right'). Returns {cleared}.",
    z.object({}),
    "clear_canvas",
  );

  reg(
    "get_scene",
    "Return what is currently on the canvas: {count, items:[{id,type,text|label,from?,to?,x,y,w,h}], bounds, nextArea}. Use it before a new question to get nextArea (fresh empty x/y to the right of everything) and before follow-ups to get element ids. Bound label text children are hidden unless includeText=true.",
    z.object({ includeText: z.boolean().optional() }),
    "get_scene",
  );

  reg(
    "focus",
    "Smoothly move/zoom the camera to fit the whole canvas or specific element ids. zoomFactor (0.1-1, default 0.55) is how much of the viewport the content should fill; maxZoom default 1.2. It queues behind drawing animation and does not interrupt it.",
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