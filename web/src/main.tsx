import "@excalidraw/excalidraw/index.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { App } from "./App";

// Test helper: ?shot=<ms> holds the window "load" event so headless screenshots capture the finished canvas.
const shotMs = new URLSearchParams(window.location.search).get("shot");
if (shotMs) {
  const img = new Image();
  img.src = `/api/slow?ms=${encodeURIComponent(shotMs)}`;
}

createRoot(document.getElementById("root")!).render(<App />);