/**
 * Picks the data source. The contract is in `source/types.ts`; each transport is its own module
 * (`source/mcp.ts`, `source/http.ts`). Only `main.ts` calls `createSource`; everything else
 * imports the types from here.
 */
import { HttpSource } from "./source/http.ts";
import { McpSource } from "./source/mcp.ts";
import type { Source } from "./source/types.ts";

export type { ErrorListener, FilePreview, SnapshotListener, Source, ViewHint } from "./source/types.ts";

/** Embedded in a host when framed; otherwise a standalone browser tab talking to the companion. */
export function createSource(): Source {
  return window.parent !== window ? new McpSource() : new HttpSource(window.location.search);
}
