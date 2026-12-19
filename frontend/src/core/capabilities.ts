/**
 * What a data source can do, declared once. Features read these flags instead of branching on
 * which transport is behind the source, so a third source (a desktop shell, a test double)
 * only has to describe itself to get the right cadence, chrome and actions.
 */

/** Cost of one highlight poll: a host tool call (model-visible, slower) or a local request. */
export type PollCost = "tool-call" | "request";

/**
 * Longest a view tool call may take before it reads as approved by a person: some hosts ask the
 * user before every tool call a view makes. A highlight poll or a cached map read is answered in
 * milliseconds; a person reading a consent dialog takes seconds.
 */
export const GATE_MS = 2500;

/** `embedded` sits in a fixed-height chat frame; `standalone` fills a browser window. */
export type SourceLayout = "embedded" | "standalone";

export interface SourceCapabilities {
  pollCost: PollCost;
  layout: SourceLayout;
  /** Can post a message into the conversation on the user's behalf. */
  ask: boolean;
  /** Can hand a PNG to the user as a download. */
  saveImage: boolean;
  /** Can tell the model what the user is looking at, silently. */
  noteSelection: boolean;
  /** Can ask the host for a fullscreen display mode. */
  fullscreen: boolean;
  /** Can report the host's theme, so `auto` follows the host instead of the OS. */
  hostTheme: boolean;
}

/** The optional methods a source may implement; their presence is what the flags describe. */
export interface CapabilityMethods {
  ask?: unknown;
  saveImage?: unknown;
  noteSelection?: unknown;
  toggleFullscreen?: unknown;
  hostTheme?: unknown;
}

/**
 * Builds the capability record from the methods a source actually implements, so a flag can
 * never claim a feature whose method is missing (or hide one that exists).
 */
export function describeCapabilities(
  methods: CapabilityMethods,
  base: { pollCost: PollCost; layout: SourceLayout },
): SourceCapabilities {
  return {
    pollCost: base.pollCost,
    layout: base.layout,
    ask: typeof methods.ask === "function",
    saveImage: typeof methods.saveImage === "function",
    noteSelection: typeof methods.noteSelection === "function",
    fullscreen: typeof methods.toggleFullscreen === "function",
    hostTheme: typeof methods.hostTheme === "function",
  };
}
