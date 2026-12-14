/**
 * The footer legend: language chips with filtering, churn/age ramps, the uncommitted key,
 * and recent agent highlights that jump to their file. Mouse and keyboard share one path.
 */
import type { Highlight } from "../../../backend/src/types.ts";
import { AGE_RAMP, CHURN_RAMP, DIRTY_COLOR, KIND_COLOR, KIND_LABEL, NEUTRAL, css, type Rgb } from "../core/colors.ts";
import { num } from "../core/format.ts";
import type { ColorBy } from "../settings/schema.ts";
import type { AtlasSnapshot } from "../../../backend/src/types.ts";

/** How long a new highlight's chip rings after it arrived; matches `chip-arrive` in style.css. */
export const CHIP_ARRIVAL_MS = 1600;

export interface LegendInput {
  colorBy: ColorBy;
  snapshot: AtlasSnapshot;
  byLanguage: Map<number, number>;
  languageFilter: number;
  highlights: ReadonlyMap<string, Highlight>;
}

export interface LegendEvents {
  onLanguage(name: string | null): void;
  onFocus(path: string): void;
}

function legendItem(
  color: string,
  label: string,
  onSelect?: () => void,
  pressed = false,
): HTMLSpanElement {
  const item = document.createElement(onSelect ? "button" : "span");
  item.className = onSelect ? "item is-action" : "item";
  if (onSelect) {
    (item as HTMLButtonElement).type = "button";
    item.setAttribute("aria-pressed", String(pressed));
    item.setAttribute("aria-label", `${pressed ? "Show all files instead of" : "Show only"} ${label}`);
    item.addEventListener("click", onSelect);
  }
  const swatch = document.createElement("span");
  swatch.className = "swatch";
  swatch.style.background = color;
  item.append(swatch, label);
  return item;
}

function legendRamp(stops: Rgb[], from: string, to: string): HTMLSpanElement {
  const item = document.createElement("span");
  item.className = "item";
  const bar = document.createElement("span");
  bar.className = "ramp";
  bar.style.background = `linear-gradient(90deg, ${stops.map(css).join(", ")})`;
  item.append(from, bar, to);
  return item;
}

/**
 * How many languages present in the files on screen the legend leaves out. `snapshot.languages`
 * is the scanner's whole language table, not what this folder holds: counting it said "+32 more
 * languages" under a map that held TypeScript only.
 */
export function moreLanguages(byLanguage: ReadonlyMap<number, number>, shown: number): number {
  return Math.max(0, byLanguage.size - shown);
}

export function createLegend(root: HTMLElement, events: LegendEvents): { render(input: LegendInput): void } {
  return {
    render(input) {
      const { snapshot, colorBy, byLanguage, languageFilter, highlights } = input;
      root.replaceChildren();
      if (colorBy === "language") {
        const top = [...byLanguage.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7);
        for (const [languageIndex] of top) {
          const language = snapshot.languages[languageIndex];
          if (!language) continue;
          const active = languageFilter === languageIndex;
          root.append(
            legendItem(
              language.color,
              language.name,
              () => events.onLanguage(active ? null : language.name),
              active,
            ),
          );
        }
        const hidden = moreLanguages(byLanguage, top.length);
        if (hidden > 0) {
          const more = document.createElement("span");
          more.className = "item more";
          more.textContent = `+${num(hidden)} more ${hidden === 1 ? "language" : "languages"}`;
          root.append(more);
        }
      } else if (!snapshot.git.isRepo) {
        root.append("Not a git repository, so there is no churn or age to show. Color by language, or map a folder inside a git repo.");
      } else if (snapshot.git.commitsScanned === 0) {
        // A new repo, or one untouched for longer than the window: every tile would look the same.
        root.append(
          `No commits in the last ${snapshot.git.churnDays} days, so every file looks the same here. ` +
            "Start vibe-atlas with --churn-days <n> to look further back.",
        );
      } else if (colorBy === "churn") {
        root.append(legendRamp(CHURN_RAMP, "Quiet", `Changed often (last ${snapshot.git.churnDays} days)`));
      } else {
        root.append(
          legendRamp(AGE_RAMP, "Changed recently", "Older"),
          legendItem(css(NEUTRAL), `No commits in the last ${snapshot.git.churnDays} days`),
        );
      }
      if (snapshot.totals.dirty) root.append(legendItem(DIRTY_COLOR, "Uncommitted"));

      const recent = [...highlights.values()].slice(-4).reverse();
      if (recent.length > 0) {
        const spacer = document.createElement("span");
        spacer.className = "spacer";
        root.append(spacer);
        for (const highlight of recent) {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "chip";
          chip.dataset.kind = highlight.kind;
          chip.style.setProperty("--kind", KIND_COLOR[highlight.kind]);
          // A chip that just arrived rings once in its kind color (style.css). The legend is rebuilt
          // on every highlight change, so the animation resumes where it was, not from the start.
          const age = Date.now() - highlight.at;
          if (age >= 0 && age < CHIP_ARRIVAL_MS) {
            chip.classList.add("is-fresh");
            chip.style.animationDelay = `-${Math.round(age)}ms`;
          }
          const swatch = document.createElement("span");
          swatch.className = "swatch";
          swatch.style.background = KIND_COLOR[highlight.kind];
          const name = highlight.path.slice(highlight.path.lastIndexOf("/") + 1);
          chip.append(swatch, `${KIND_LABEL[highlight.kind]}: ${name}`);
          chip.title = highlight.note ? `${highlight.path} — ${highlight.note}` : highlight.path;
          chip.addEventListener("click", () => events.onFocus(highlight.path));
          root.append(chip);
        }
      }
    },
  };
}
