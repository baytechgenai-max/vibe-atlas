/**
 * Session list glue (`recap --open`, `sessions --open`): when the first map says the folder's
 * sessions can be listed, puts the list above the replay bar, reads the rows once, and on a pick
 * asks the companion to show that session (its marks arrive with the next highlight poll, which
 * the change wakes) and swaps the replay bar for its timeline.
 */
import type { SessionRow } from "../../../backend/src/types.ts";
import type { Source } from "../source.ts";
import { createSessionsPicker, rowHeading, type SessionsPicker, type SessionsProps } from "../components/sessions-picker.ts";
import type { Replay } from "./replay.ts";

export interface SessionsDeps {
  source: Source;
  replay: Replay;
  host: HTMLElement;
  before: Element | null;
  announce(text: string): void;
}

export interface Sessions {
  afterSnapshot(): void;
}

export function createSessions(deps: SessionsDeps): Sessions {
  let picker: SessionsPicker | null = null;
  let props: SessionsProps = { rows: null, total: 0, busy: null, error: null };
  const set = (next: Partial<SessionsProps>) => {
    props = { ...props, ...next };
    picker?.render(props);
  };

  async function load(): Promise<void> {
    if (!deps.source.sessions || props.busy === "list") return;
    set({ busy: "list", error: null });
    try {
      const reply = await deps.source.sessions();
      set({ rows: reply.rows, total: reply.total, current: reply.current, busy: null });
    } catch (error) {
      set({ busy: null, error: `Could not list the sessions: ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  async function pick(id: string): Promise<void> {
    if (!deps.source.pickSession) return;
    const row: SessionRow | undefined = props.rows?.find((r) => r.id === id);
    set({ busy: "pick", error: null });
    try {
      const reply = await deps.source.pickSession(id);
      deps.replay.show(reply.replay);
      set({ current: reply.session, busy: null });
      deps.announce(`Showing session ${row ? `${rowHeading(row)}: ${row.title}` : id.slice(0, 8)} on the map${reply.replay ? "; press play to replay it" : ""}.`);
    } catch (error) {
      set({ busy: null, error: `Could not open that session: ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  return {
    afterSnapshot() {
      if (picker || !deps.source.hasSessions?.()) return;
      picker = createSessionsPicker(deps.host, deps.before, (event) => {
        if (event.type === "pick") void pick(event.id);
        else void load();
      });
      picker.render(props);
      void load();
    },
  };
}
