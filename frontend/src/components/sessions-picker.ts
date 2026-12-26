/**
 * The session list above the replay bar (`recap --open`, `sessions --open`): which agent session
 * the map shows, and a list of the folder's sessions to pick another. Props in, events out; the
 * requests live in `app/sessions.ts`.
 *
 * Each row: number, when, agent, how long, files edited and new, files changed by commands,
 * flags, and the title (the agent's own, or made from the edits; never a prompt). The list is a
 * disclosure: the toggle's `aria-expanded` says whether it is open, Escape closes it, and each
 * row is a button; the one on the map carries `aria-current`.
 *
 * Under the row, "Before you trust it": the review checklist of the session on the map (see
 * `backend/src/session-review.ts`), a second disclosure with one line per question: its status in
 * words (Look, OK, Unknown, Note), the question, the answer and the files it names.
 */
import type { SessionRow } from "../../../backend/src/types.ts";

export type SessionsEvent = { type: "pick"; id: string } | { type: "open" };

export interface SessionsProps {
  /** The list, once read (it is read when the person first opens it). */
  rows: SessionRow[] | null;
  total: number;
  /** The session on the map. */
  current: SessionRow | null;
  /** A session is being loaded, or the list is. */
  busy?: "list" | "pick" | null;
  error?: string | null;
}

export interface SessionsPicker {
  render(props: SessionsProps): void;
  dispose(): void;
}

const AGENT: Record<SessionRow["agent"], string> = { "claude-code": "Claude Code", codex: "Codex", "open-interpreter": "Open Interpreter", cursor: "Cursor", gemini: "Gemini CLI", opencode: "OpenCode", mimocode: "MiMo Code", copilot: "Copilot CLI", cline: "Cline", roo: "Roo Code", kilo: "Kilo Code", aider: "Aider", zed: "Zed", continue: "Continue", vscode: "VS Code Copilot Chat", goose: "Goose", qwen: "Qwen Code", kimi: "Kimi CLI", crush: "Crush", openhands: "OpenHands", codewhale: "Codewhale", omp: "oh-my-pi", forge: "Forge", pi: "pi", janus: "Janus", reasonix: "Reasonix", freehand: "FreeHand", deepcode: "Deep Code CLI", vibe: "Mistral Vibe", "amazon-q": "Amazon Q CLI", codebuff: "Codebuff", jcode: "jcode", qoder: "Qoder CLI", qodercn: "Qoder CLI CN", droid: "Factory Droid CLI", devin: "Devin CLI" };

const STATUS: Record<NonNullable<SessionRow["review"]>["items"][number]["status"], string> = { look: "Look", ok: "OK", unknown: "Unknown", note: "Note" };

/** The checklist's counts: "2 to look at, 4 fine, 1 unknown". */
export function reviewSummary(review: NonNullable<SessionRow["review"]>): string {
  return [review.look > 0 ? `${review.look} to look at` : "nothing to look at", review.ok > 0 ? `${review.ok} fine` : "", review.unknown > 0 ? `${review.unknown} unknown` : ""]
    .filter(Boolean)
    .join(", ");
}

function when(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function took(row: SessionRow): string {
  if (row.start === undefined || row.end === undefined) return "";
  const minutes = Math.round((row.end - row.start) / 60_000);
  return minutes < 1 ? "<1 min" : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The counts of a row as one short phrase. */
export function rowCounts(row: SessionRow): string {
  return [
    `${row.edited} edited${row.created ? ` (${row.created} new)` : ""}`,
    row.byCommands ? `${row.byCommands} by commands` : "",
    row.flags ? `${row.flags} ${row.flags === 1 ? "flag" : "flags"}` : "",
  ].filter(Boolean).join(" · ");
}

/** One line for a row: `#2 · Claude Code · 2026-12-17 08:00 · 10 min`. */
export function rowHeading(row: SessionRow): string {
  return [`#${row.index}`, AGENT[row.agent], when(row.start ?? row.modified), took(row)].filter(Boolean).join(" · ");
}

export function createSessionsPicker(host: HTMLElement, before: Element | null, emit: (event: SessionsEvent) => void): SessionsPicker {
  const root = document.createElement("section");
  root.className = "sessions";
  root.setAttribute("aria-label", "Agent sessions");
  root.dataset.testid = "sessions";
  const row = document.createElement("div");
  row.className = "sessions-row";
  const label = document.createElement("span");
  label.className = "sessions-label";
  label.textContent = "Session";
  const current = document.createElement("span");
  current.className = "sessions-current";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "sessions-toggle";
  toggle.setAttribute("aria-expanded", "false");
  const list = document.createElement("ol");
  list.className = "sessions-list";
  list.id = `sessions-list-${Math.random().toString(36).slice(2, 8)}`;
  list.hidden = true;
  toggle.setAttribute("aria-controls", list.id);
  const note = document.createElement("p");
  note.className = "sessions-note";
  note.setAttribute("role", "alert");
  note.hidden = true;
  const reviewToggle = document.createElement("button");
  reviewToggle.type = "button";
  reviewToggle.className = "sessions-review-toggle";
  reviewToggle.setAttribute("aria-expanded", "false");
  const reviewList = document.createElement("ul");
  reviewList.className = "sessions-review";
  reviewList.id = `sessions-review-${Math.random().toString(36).slice(2, 8)}`;
  reviewList.hidden = true;
  // The list scrolls (34vh) and holds no focusable items, so make the scroll region itself a tab
  // stop (axe: scrollable-region-focusable); arrow keys and Page Down scroll it.
  reviewList.tabIndex = 0;
  reviewToggle.setAttribute("aria-controls", reviewList.id);
  row.append(label, current, reviewToggle, toggle);
  root.append(row, reviewList, list, note);
  host.insertBefore(root, before);

  let props: SessionsProps = { rows: null, total: 0, current: null };
  let open = false;
  let reviewOpen = false;
  /**
   * The row whose pick is in flight. A pick disables the rows and rebuilds them, which drops
   * focus to <body>; once the pick settles, focus goes back to that row (or the toggle if the
   * list is no longer showing it). Same for a row the keyboard user activated.
   */
  let refocusId: string | null = null;
  reviewToggle.addEventListener("click", () => {
    reviewOpen = !reviewOpen;
    paint();
  });

  function setOpen(next: boolean): void {
    open = next;
    toggle.setAttribute("aria-expanded", String(open));
    list.hidden = !open;
    if (open && !props.rows) emit({ type: "open" });
    paint();
  }
  toggle.addEventListener("click", () => setOpen(!open));
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      setOpen(false);
      toggle.focus();
    } else if (event.key === "Escape" && reviewOpen) {
      event.stopPropagation();
      reviewOpen = false;
      paint();
      reviewToggle.focus();
    }
  });

  function paint(): void {
    const rows = props.rows;
    const shown = props.current;
    current.textContent = props.busy === "pick" ? "Loading the session…" : shown ? `${rowHeading(shown)} — ${shown.title}` : "";
    current.title = shown ? `${rowCounts(shown)}\n${shown.title}` : "";
    toggle.textContent = props.busy === "list" ? "Reading sessions…" : `${open ? "Hide" : "All"} sessions${rows ? ` (${props.total})` : ""}`;
    toggle.disabled = props.busy === "pick";
    note.hidden = !props.error;
    note.textContent = props.error ?? "";
    const review = props.busy === "pick" ? undefined : shown?.review;
    reviewToggle.hidden = !review;
    reviewToggle.classList.toggle("has-look", !!review && review.look > 0);
    reviewToggle.textContent = review ? `Before you trust it: ${reviewSummary(review)}` : "";
    reviewToggle.setAttribute("aria-expanded", String(!!review && reviewOpen));
    reviewList.hidden = !review || !reviewOpen;
    reviewList.replaceChildren(
      ...(review && reviewOpen
        ? review.items.map((item) => {
            const li = document.createElement("li");
            li.className = `review-${item.status}`;
            const status = document.createElement("span");
            status.className = "review-status";
            status.textContent = STATUS[item.status];
            const q = document.createElement("b");
            q.textContent = item.label;
            const a = document.createElement("span");
            a.className = "review-detail";
            a.textContent = item.detail;
            li.append(status, q, document.createTextNode(": "), a);
            const files = item.files.filter((f) => !item.detail.includes(f));
            if (files.length > 0) {
              const f = document.createElement("span");
              f.className = "review-files";
              f.textContent = files.join(", ");
              li.append(f);
            }
            return li;
          })
        : []),
    );
    if (!open || !rows) {
      list.replaceChildren();
      // A pick that settled after the list closed still gets focus back somewhere sensible.
      if (refocusId && props.busy !== "pick") {
        refocusId = null;
        toggle.focus();
      }
      return;
    }
    list.replaceChildren(
      ...rows.map((r) => {
        const li = document.createElement("li");
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.id = r.id;
        if (r.id === shown?.id) b.setAttribute("aria-current", "true");
        b.disabled = props.busy === "pick";
        const head = document.createElement("span");
        head.className = "sessions-when";
        head.textContent = rowHeading(r);
        const counts = document.createElement("span");
        counts.className = "sessions-counts";
        counts.textContent = rowCounts(r);
        const title = document.createElement("span");
        title.className = "sessions-title";
        title.textContent = r.title;
        b.append(head, counts, title);
        b.addEventListener("click", () => {
          if (r.id !== props.current?.id) {
            refocusId = r.id;
            emit({ type: "pick", id: r.id });
          }
        });
        li.append(b);
        return li;
      }),
    );
    if (rows.length === 0) {
      const none = document.createElement("li");
      none.className = "sessions-more";
      none.textContent = "No sessions in this folder.";
      list.append(none);
    } else if (rows.length < props.total) {
      const more = document.createElement("li");
      more.className = "sessions-more";
      more.textContent = `${props.total - rows.length} older: vibe-atlas sessions --all lists them.`;
      list.append(more);
    }
    if (refocusId && props.busy !== "pick") {
      const id = refocusId;
      refocusId = null;
      const target = Array.from(list.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.dataset.id === id);
      (target && !target.disabled ? target : toggle).focus();
    }
  }

  return {
    render(next) {
      props = next;
      paint();
    },
    dispose() {
      root.remove();
    },
  };
}
