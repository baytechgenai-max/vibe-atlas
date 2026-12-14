import type { LanguageInfo } from "./types.ts";

/** Language table: display name, color, and the extensions or file names that map to it. */
const TABLE: [name: string, color: string, exts: string[]][] = [
  ["TypeScript", "#3178c6", ["ts", "tsx", "mts", "cts"]],
  ["JavaScript", "#e8c84a", ["js", "jsx", "mjs", "cjs"]],
  ["Python", "#4b8bbe", ["py", "pyi", "pyx"]],
  ["Rust", "#dea584", ["rs"]],
  ["Go", "#00add8", ["go"]],
  ["Java", "#b07219", ["java"]],
  ["Kotlin", "#a97bff", ["kt", "kts"]],
  ["Swift", "#f05138", ["swift"]],
  ["C", "#8a8a8a", ["c", "h"]],
  ["C++", "#f34b7d", ["cc", "cpp", "cxx", "hpp", "hh", "hxx"]],
  ["C#", "#2f9e44", ["cs"]],
  ["Ruby", "#cc342d", ["rb", "rake", "gemspec"]],
  ["PHP", "#7a86b8", ["php"]],
  ["Scala", "#c22d40", ["scala", "sc"]],
  ["Dart", "#00b4ab", ["dart"]],
  ["Elixir", "#6e4a7e", ["ex", "exs"]],
  ["Haskell", "#5e5086", ["hs"]],
  ["Lua", "#5050c8", ["lua"]],
  ["Zig", "#ec915c", ["zig"]],
  ["Shell", "#89e051", ["sh", "bash", "zsh", "fish"]],
  ["SQL", "#e38c00", ["sql"]],
  ["HTML", "#e34c26", ["html", "htm"]],
  ["CSS", "#8e5cd9", ["css", "scss", "sass", "less"]],
  ["Vue", "#41b883", ["vue"]],
  ["Svelte", "#ff3e00", ["svelte"]],
  ["Markdown", "#6c8ebf", ["md", "mdx", "markdown", "rst", "txt"]],
  ["JSON", "#9aa0a6", ["json", "jsonc", "json5"]],
  ["YAML", "#cb6f6f", ["yml", "yaml"]],
  ["TOML", "#9c4221", ["toml", "ini", "cfg", "conf"]],
  ["Docker", "#384d54", ["dockerfile"]],
  ["Notebook", "#da5b0b", ["ipynb"]],
  ["Proto", "#5b8c5a", ["proto", "graphql", "gql"]],
];

const OTHER: LanguageInfo = { name: "Other", color: "#5f6672" };

const BY_EXT = new Map<string, number>();

/** All known languages; index 0 is always "Other". */
export const LANGUAGES: LanguageInfo[] = [OTHER];

for (const [name, color, exts] of TABLE) {
  const index = LANGUAGES.push({ name, color }) - 1;
  for (const ext of exts) BY_EXT.set(ext, index);
}

/**
 * Maps a file path to an index into {@link LANGUAGES}.
 * Matches on the extension first, then on the bare file name (`Dockerfile`).
 */
export function languageIndexFor(path: string): number {
  const base = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const dot = base.lastIndexOf(".");
  if (dot > 0) {
    const hit = BY_EXT.get(base.slice(dot + 1));
    if (hit !== undefined) return hit;
  }
  return BY_EXT.get(base) ?? 0;
}
