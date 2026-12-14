/**
 * Theme resolution: turn a user choice plus the environment into the one concrete theme the
 * document should carry. Pure, so the table is unit-testable without a DOM.
 */
export type ThemeChoice = "auto" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export function resolveTheme(
  choice: ThemeChoice,
  hostTheme: ResolvedTheme | null | undefined,
  prefersLight: boolean,
): ResolvedTheme {
  if (choice === "light" || choice === "dark") return choice;
  if (hostTheme === "light" || hostTheme === "dark") return hostTheme;
  return prefersLight ? "light" : "dark";
}
