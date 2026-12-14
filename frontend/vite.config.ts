import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// The whole UI ships as one HTML file: MCP Apps hosts load it as a single `ui://` resource.
export default defineConfig({
  plugins: [viteSingleFile()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    // One inline script with no `<link rel="modulepreload">` and no dynamic `import()`: the
    // preload polyfill has nothing to do (-0.7 KB).
    modulePreload: { polyfill: false },
    rollupOptions: {
      treeshake: {
        // ext-apps uses only `Protocol` from the MCP client. The client's browser shims import a
        // Cloudflare Worker provider whose one top-level effect builds a URL from `self.location`;
        // declaring the client side-effect free lets Rollup drop it (-3.8 KB). Modules the app
        // really uses are kept either way. Rerun the browser and host suites after an SDK bump.
        moduleSideEffects: (id) => !/node_modules[\\/]@modelcontextprotocol[\\/]client[\\/]/.test(id),
      },
    },
  },
});
