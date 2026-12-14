/**
 * Static view registry. Views register at import time (the single-file bundle forbids
 * code-split chunks), and the toolbar lists whatever is registered.
 */
import type { View, ViewDefinition } from "./view.ts";

export class ViewRegistry {
  private readonly definitions = new Map<string, ViewDefinition>();

  register(definition: ViewDefinition): void {
    this.definitions.set(definition.id, definition);
  }

  get(id: string): ViewDefinition | null {
    return this.definitions.get(id) ?? null;
  }

  list(): ViewDefinition[] {
    return [...this.definitions.values()];
  }

  create(id: string): View | null {
    return this.definitions.get(id)?.create() ?? null;
  }
}
