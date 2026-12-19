/**
 * Health of live highlight updates, as the toolbar shows it. Pure: the poller reports its
 * streak, this decides the state and the words for it.
 */

/**
 * Visible health of live updates:
 * - `connecting`: no poll has answered yet;
 * - `live`: the last poll succeeded;
 * - `retrying`: one or more polls failed and the poller is backing off;
 * - `paused`: the poller gave up and waits for Retry, a rescan, a visible tab or `online` (in a
 *   host, for Resume only);
 * - `standby`: in a host, the poller has not started on its own: the server does not watch files,
 *   so only the agent's own calls change the map, and those arrive with its results. The person
 *   can turn live updates on.
 */
export type LiveHealth = "connecting" | "live" | "retrying" | "paused" | "standby";

export interface PollStatus {
  failures: number;
  paused: boolean;
  /** Not polling, by design (see `standby` above). */
  standby?: boolean;
  /** At least one poll has succeeded since the last (re)start. */
  answered: boolean;
}

export function liveHealth(status: PollStatus): LiveHealth {
  if (status.paused) return "paused";
  if (status.standby) return "standby";
  if (status.failures > 0) return "retrying";
  return status.answered ? "live" : "connecting";
}

/**
 * Short visible label and a longer tooltip for a health state. `intervalMs` is the base cadence;
 * `cadenceMs` is the gap currently waited out, longer while nothing changes, or negative while the
 * server holds each poll until something changes. An eased poller is
 * still Live: idleness changes the tooltip, never the state.
 */
export function healthText(health: LiveHealth, intervalMs: number, cadenceMs = intervalMs): { label: string; detail: string } {
  const seconds = intervalMs / 1000;
  switch (health) {
    case "connecting":
      return { label: "Connecting…", detail: "Waiting for the first live update." };
    case "live":
      // Held polls (the local companion): the server answers as soon as something changes.
      if (cadenceMs < 0) return { label: "Live", detail: "Changes show as they happen." };
      if (cadenceMs > intervalMs) {
        return {
          label: "Live",
          detail: `Quiet: agent highlights refresh every ${cadenceMs / 1000} s, back to ${seconds} s on any activity.`,
        };
      }
      return { label: "Live", detail: `Agent highlights refresh every ${seconds} s.` };
    case "retrying":
      return { label: "Reconnecting…", detail: "A live update failed; retrying with a longer gap." };
    case "paused":
      return { label: "Paused", detail: "Live updates stopped after repeated failures." };
    case "standby":
      return {
        label: "Live off",
        detail:
          "The map updates when the agent calls Vibe Atlas. Turn on live updates to also check for changes every few " +
          "seconds; each check is a tool call, and some hosts ask you to approve each one.",
      };
  }
}

/**
 * The button that stands in for the chip when the poller is not running: Retry for the local
 * page (it comes back by itself too), Resume in a host (only the person restarts it there), and
 * Turn on for a host poller that never started. Null while the chip shows.
 */
export function liveAction(health: LiveHealth, userResumes: boolean): { text: string; label: string } | null {
  if (health === "standby") return { text: "Live off — Turn on", label: "Turn on live updates" };
  if (health !== "paused") return null;
  return userResumes
    ? { text: "Live updates paused — Resume", label: "Resume live updates" }
    : { text: "Live updates paused — Retry", label: "Retry live updates" };
}
