/**
 * The canvas treemap as a swappable view: lifecycle, input events, frame clock and PNG export.
 * Geometry lives in `layout.ts`, painting in `paint.ts`, highlights in `overlay.ts`.
 */
import type { Hit, View, ViewContext, ViewProps } from "../../core/view.ts";
import { hitTestLayout, layoutTreemap, type TreemapLayout } from "./layout.ts";
import { paintBase } from "./paint.ts";
import { drawOverlay, type FocusRing } from "./overlay.ts";
import { DEFAULT_INK, type PulseInk } from "../../core/pulse.ts";
import { navTargets, type NavTarget } from "./spatial.ts";
import { attachTreemapInput, type TreemapInput } from "./input.ts";

export function createTreemapView(): View {
  let context: ViewContext | null = null;
  let map: HTMLCanvasElement | null = null;
  let overlay: HTMLCanvasElement | null = null;
  let mapCtx: CanvasRenderingContext2D | null = null;
  let overlayCtx: CanvasRenderingContext2D | null = null;
  let props: ViewProps | null = null;
  let layout: TreemapLayout | null = null;
  let width = 0;
  let height = 0;
  let paintedWidth = 0;
  let paintedHeight = 0;
  let textColor = "#e6e9ef";
  let frame = 0;
  let animating = false;
  let input: TreemapInput | null = null;
  let targets: NavTarget[] | null = null;
  let ringColors = { accent: "#5b8cff", halo: "#0e1116" };
  let ink: PulseInk = DEFAULT_INK;

  function focusRing(): FocusRing | null {
    const rect = input?.focusRing();
    return rect ? { rect, ...ringColors } : null;
  }

  function overlayFrame(now: number): boolean {
    return drawOverlay(overlayCtx!, props!, layout!, now, textColor, focusRing(), Date.now(), ink);
  }

  function sizeCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): void {
    // Cap the device pixel ratio: a 3x phone otherwise allocates nine times the pixels.
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function kick(): void {
    if (!frame && context) frame = context.requestFrame(tick);
  }

  function tick(now: number): void {
    frame = 0;
    if (overlayCtx && props && layout) animating = overlayFrame(now);
    if (animating) kick();
  }

  function repaintOverlay(): void {
    if (!overlayCtx || !props || !layout) return;
    animating = overlayFrame(performance.now());
    kick();
  }

  /** Full repaint: measure, size canvases, lay out, paint base and overlay. */
  function paintAll(): void {
    if (!props || !context) return;
    width = context.host.clientWidth;
    height = context.host.clientHeight;
    if (width < 2 || height < 2) return;
    if (map && mapCtx) sizeCanvas(map, mapCtx);
    if (overlay && overlayCtx) sizeCanvas(overlay, overlayCtx);
    layout = layoutTreemap(props, width, height);
    targets = null;
    textColor = paintBase(mapCtx!, props, layout).textColor;
    const rootStyle = getComputedStyle(document.documentElement);
    ringColors = {
      accent: rootStyle.getPropertyValue("--accent").trim() || ringColors.accent,
      halo: rootStyle.getPropertyValue("--tile-gap").trim() || ringColors.halo,
    };
    ink = {
      halo: rootStyle.getPropertyValue("--pulse-halo").trim() || DEFAULT_INK.halo,
      flash: rootStyle.getPropertyValue("--pulse-flash").trim() || DEFAULT_INK.flash,
    };
    input?.relayout();
    paintedWidth = width;
    paintedHeight = height;
    repaintOverlay();
  }

  function hitTest(x: number, y: number): Hit | null {
    return layout ? hitTestLayout(layout, x, y) : null;
  }

  return {
    mount(ctx) {
      context = ctx;
      map = document.createElement("canvas");
      map.id = "map";
      // The canvas handles its own arrow keys, so it is an application region, not an image.
      // The list view stays the full screen-reader peer; focus moves are announced politely.
      map.setAttribute("role", "application");
      map.setAttribute("aria-roledescription", "code map");
      map.setAttribute("aria-label", "Codebase map. Arrow keys move between files and folders, Enter opens.");
      overlay = document.createElement("canvas");
      overlay.id = "overlay";
      overlay.setAttribute("aria-hidden", "true");
      ctx.host.append(map, overlay);
      mapCtx = map.getContext("2d")!;
      overlayCtx = overlay.getContext("2d")!;

      input = attachTreemapInput({
        canvas: map,
        emit: (event) => ctx.emit(event),
        hitTest,
        targets: () => {
          if (!targets) targets = layout ? navTargets(layout) : [];
          return targets;
        },
        parentOf: (path) => layout?.index.get(path)?.parent?.path ?? null,
        onFocusChange: repaintOverlay,
      });
    },

    render(next) {
      props = next;
      paintAll();
    },

    resize(next) {
      props = next;
      // A ResizeObserver reports every size it has not seen, including one the last full paint
      // already measured (chrome changed the stage, then the view painted). Skip that repaint.
      if (context && context.host.clientWidth === paintedWidth && context.host.clientHeight === paintedHeight) {
        repaintOverlay();
        return;
      }
      paintAll();
    },

    update(patch) {
      if (!props) return;
      // Compare values, not key presence: the controller passes the same theme and tree on
      // every update, and a hover must never trigger a full layout.
      const structural =
        (patch.snapshot !== undefined && patch.snapshot !== props.snapshot) ||
        (patch.tree !== undefined && patch.tree !== props.tree) ||
        (patch.current !== undefined && patch.current !== props.current) ||
        (patch.colorBy !== undefined && patch.colorBy !== props.colorBy) ||
        (patch.filters !== undefined && patch.filters !== props.filters) ||
        (patch.density !== undefined && patch.density !== props.density) ||
        (patch.showLabels !== undefined && patch.showLabels !== props.showLabels) ||
        (patch.theme !== undefined && patch.theme !== props.theme);
      props = { ...props, ...patch };
      if (structural) {
        paintAll();
        return;
      }
      repaintOverlay();
    },

    hitTest,

    exportImage() {
      if (!map || !overlay || !props || !paintedWidth || !paintedHeight) return null;
      const combined = document.createElement("canvas");
      combined.width = map.width;
      combined.height = map.height;
      const ctx = combined.getContext("2d")!;
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--tile-gap").trim() || "#0e1116";
      ctx.fillRect(0, 0, combined.width, combined.height);
      ctx.drawImage(map, 0, 0);
      ctx.drawImage(overlay, 0, 0);
      return {
        name: `${props.snapshot.name.replace(/[^\w.-]+/g, "-")}-vibe-atlas.png`,
        base64: combined.toDataURL("image/png").split(",")[1] ?? "",
      };
    },

    dispose() {
      if (frame && context) context.cancelFrame(frame);
      frame = 0;
      map?.remove();
      overlay?.remove();
      map = overlay = null;
      input = null;
      targets = null;
      mapCtx = overlayCtx = null;
      context = null;
      props = null;
      layout = null;
    },
  };
}
