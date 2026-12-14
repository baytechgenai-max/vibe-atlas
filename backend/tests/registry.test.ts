import { describe, expect, test } from "bun:test";
import { ViewRegistry } from "../../frontend/src/core/registry.ts";
import type { ExportedImage, Hit, View, ViewContext, ViewProps } from "../../frontend/src/core/view.ts";

function fakeView(id: string, instances: string[]): View {
  instances.push(id);
  return {
    mount(_context: ViewContext) {},
    render(_props: ViewProps) {},
    update(_patch: Partial<ViewProps>) {},
    hitTest(_x: number, _y: number): Hit | null {
      return null;
    },
    exportImage(): ExportedImage | null {
      return null;
    },
    dispose() {},
  };
}

describe("ViewRegistry", () => {
  test("register, get and list", () => {
    const registry = new ViewRegistry();
    registry.register({ id: "treemap", label: "Map", create: () => fakeView("treemap", []) });
    registry.register({ id: "list", label: "List", create: () => fakeView("list", []) });
    expect(registry.list().map((definition) => definition.id)).toEqual(["treemap", "list"]);
    expect(registry.get("list")?.label).toBe("List");
    expect(registry.get("missing")).toBeNull();
  });

  test("create returns a new instance every time", () => {
    const registry = new ViewRegistry();
    const instances: string[] = [];
    registry.register({ id: "treemap", label: "Map", create: () => fakeView("treemap", instances) });
    const first = registry.create("treemap");
    const second = registry.create("treemap");
    expect(first).not.toBe(second);
    expect(instances).toEqual(["treemap", "treemap"]);
  });

  test("unknown id yields null", () => {
    expect(new ViewRegistry().create("nope")).toBeNull();
  });

  test("registering the same id twice keeps the latest definition", () => {
    const registry = new ViewRegistry();
    registry.register({ id: "x", label: "First", create: () => fakeView("x", []) });
    registry.register({ id: "x", label: "Second", create: () => fakeView("x", []) });
    expect(registry.list()).toHaveLength(1);
    expect(registry.get("x")?.label).toBe("Second");
  });
});
