/**
 * One-shot view hints, keyed by the tool call they belong to.
 *
 * A host may run tool calls in parallel: each call announces its view hint
 * (`ui/notifications/tool-input`) before its result arrives
 * (`ui/notifications/tool-result`). A single shared slot lets one call's hint
 * leak into another call's result, so hints are stored under the tool-call id
 * that the notifications carry. A host that sends no id falls back to one
 * slot, which is all a serialized host can meaningfully use.
 *
 * Everything here is pure so it can be tested without an App or a DOM.
 */

/** JSON-RPC ids are strings or numbers; absent ids mean "use the fallback slot". */
export type HintId = string | number | null | undefined;

export interface HintQueue<T> {
  /** Stores `hint` for `id`; an absent id fills the fallback slot instead. */
  set(id: HintId, hint: T): void;
  /**
   * Returns and removes the hint for `id`; an absent id reads the fallback slot. A keyed miss
   * also falls back (and clears the slot): a host may strip the id from the input but echo it
   * on the result, which would otherwise drop the hint on the floor.
   */
  take(id: HintId): T | undefined;
  /** Hints currently waiting: keyed entries plus a filled fallback slot. */
  size(): number;
}

/** How many calls may be in flight before the oldest keyed hint is dropped. */
export const HINT_QUEUE_CAPACITY = 20;

function keyOf(id: HintId): string | null {
  if (id === undefined || id === null || id === "") return null;
  return String(id);
}

export function createHintQueue<T>(capacity: number = HINT_QUEUE_CAPACITY): HintQueue<T> {
  const limit = Number.isFinite(capacity) ? Math.max(0, Math.floor(capacity)) : HINT_QUEUE_CAPACITY;
  const keyed = new Map<string, T>();
  let fallback: { hint: T } | undefined;

  return {
    set(id, hint) {
      const key = keyOf(id);
      if (key === null) {
        fallback = { hint };
        return;
      }
      // Re-insert an overwritten key so the cap below evicts the least recently set hint.
      keyed.delete(key);
      keyed.set(key, hint);
      while (keyed.size > limit) {
        const oldest = keyed.keys().next();
        if (oldest.done) break;
        keyed.delete(oldest.value);
      }
    },

    take(id) {
      const key = keyOf(id);
      if (key === null) {
        const hint = fallback?.hint;
        fallback = undefined;
        return hint;
      }
      if (keyed.has(key)) {
        const hint = keyed.get(key);
        keyed.delete(key);
        return hint;
      }
      const hint = fallback?.hint;
      fallback = undefined;
      return hint;
    },

    size() {
      return keyed.size + (fallback === undefined ? 0 : 1);
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function idValue(value: unknown): string | undefined {
  if (typeof value === "string") return value === "" ? undefined : value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

/**
 * The tool-call id carried by a tool-input or tool-result notification.
 *
 * The MCP Apps spec (ext-apps 2.0.4/2.1.0) types the id as
 * `McpUiHostContext.toolInfo.id` ("JSON-RPC id of the tools/call request").
 * Hosts and newer protocol revisions have also used a top-level `toolCallId`
 * or `tool_call_id`, and a tool result's `_meta` survives the SDK's schema, so
 * all of those shapes are accepted. Anything else means "no id": the caller
 * then uses the queue's fallback slot.
 */
export function toolCallId(params: unknown): string | undefined {
  const record = asRecord(params);
  if (!record) return undefined;
  const meta = asRecord(record._meta);

  return (
    idValue(record.toolCallId) ??
    idValue(record.tool_call_id) ??
    idValue(asRecord(record.toolInfo)?.id) ??
    idValue(meta?.toolCallId) ??
    idValue(meta?.tool_call_id) ??
    idValue(asRecord(meta?.toolInfo)?.id)
  );
}
