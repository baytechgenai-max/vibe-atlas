/**
 * Synthetic Aider chat histories for the recap tests, written by hand in the format Aider's public
 * source defines (Aider-AI/aider tag v0.86.2, `aider/io.py`: `append_chat_history`, `user_input`,
 * `ai_output`, `tool_output`; see src/aider-session.ts). Baton's aider-fixtures.ts (the sibling
 * product) follows the same source and is the model for these. No real Aider history was captured,
 * and no Aider ran. Strings marked LEAK must never reach a recap.
 */

/** A tool message or an answer: `> ` and two trailing spaces (a Markdown line break), as `append_chat_history` writes it. */
export const tool = (t: string): string => `> ${t}  `;

/** The person's message: one `#### ` line per line of it, each with two trailing spaces. */
export const you = (t: string): string => (t === "" ? "#### <blank>  " : t.split("\n").map((l) => `#### ${l}  `).join("\n"));

/** A start: `"\n# aider chat started at ...\n\n"`, then the announcements Aider prints. */
export function started(at: string, extra: string[] = []): string {
  return ["", `# aider chat started at ${at}`, "", tool("Aider v0.86.2"), tool("Main model: claude-sonnet-4 with diff edit format"), tool("Git repo: .git with 5 files"), ...extra, ""].join("\n");
}

/** The model's reply, as `ai_output` writes it: stripped, then a blank line. */
export const reply = (t: string): string => `\n${t.trim()}\n`;

/** A SEARCH/REPLACE block in Aider's `diff` format. */
export const block = (file: string, search: string, replace: string): string => `${file}\n\`\`\`javascript\n<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE\n\`\`\``;

export const TOKENS = tool("Tokens: 2.1k sent, 412 received. Cost: $0.01 message, $0.01 session.");

/** An older session of the same repository: it must not be the one a recap reads by default. */
export function olderSession(): string {
  return [started("2026-12-19 09:00:00"), you("Add a health endpoint."), reply(`Added GET /health.\n\n${block("src/health.js", "", "export const health = () => 'ok';")}\n\nLEAK-OLD-SESSION`), tool("src/health.js"), tool("Create new file? (Y)es/(N)o [Yes]: y"), tool("Applied edit to src/health.js"), tool("Commit 0a1b2c3 feat: add /health"), ""].join("\n");
}

/** Started and closed again: no session. */
export function emptySession(at: string): string {
  return [started(at), you("/exit"), ""].join("\n");
}

/**
 * The story of the last session (2026-12-20 10:00): a new file and an edit and a commit; `/test npm
 * test` that fails; a fix that `/undo` takes back; a model-suggested build; `/run`; a `/test` that
 * passes; a README edit that fails its lint and is not fixed; a test file that gets a skip.
 */
export function aiderStory(): string {
  return [
    olderSession(),
    emptySession("2026-12-19 18:00:00"),
    started("2026-12-20 10:00:00", [tool("Added src/server.js to the chat.")]),
    you("Make the port configurable with PORT and keep the tests green."),
    reply(
      `I'll read PORT in a new config module.\n\n${block("src/config.js", "", "export const port = Number(process.env.PORT ?? 3000);\nexport const host = '0.0.0.0';")}\n\n${block("src/server.js", "const port = 8080;", "import { port } from './config.js';")}\n\nLEAK-AGENT-CHATTER`,
    ),
    TOKENS,
    tool("src/config.js"),
    tool("Create new file? (Y)es/(N)o [Yes]: y"),
    tool("Applied edit to src/config.js"),
    tool("Applied edit to src/server.js"),
    tool("Commit 3f2a9c1 feat: read PORT from the environment"),
    tool("You can use /undo to undo and discard each aider commit."),
    "",
    you("/test npm test"),
    tool("Added 14 lines of output to the chat."),
    reply("The failing test still expects 8080. I will fix it.\n\nLEAK-AGENT-CHATTER"),
    "",
    you("Fix the failing test: it expects 8080."),
    reply(`Updating the test.\n\n${block("test/server.test.js", "expect(port).toBe(8080);", "expect(port).toBe(3000);")}`),
    TOKENS,
    tool("Applied edit to test/server.test.js"),
    tool("Commit 9d1e7b2 test: expect the PORT default"),
    "",
    you("/test npm test"),
    "",
    you("/undo"),
    tool("Removed: 9d1e7b2 test: expect the PORT default"),
    tool("Now at:  3f2a9c1 feat: read PORT from the environment"),
    "",
    you("Check the build, then lint it."),
    reply("Let me build it.\n\n```bash\nnpm run build\n```"),
    TOKENS,
    tool("npm run build"),
    tool("Run shell command? (Y)es/(N)o/(D)on't ask again [Yes]: y"),
    tool("Running npm run build"),
    tool("Add command output to the chat? (Y)es/(N)o/(D)on't ask again [Yes]: n"),
    "",
    you("/run npm run e2e"),
    tool("Add 1.2k tokens of command output to the chat? (Y)es/(N)o [Yes]: y"),
    tool("Added 31 lines of output to the chat."),
    "",
    you("/test npm test"),
    tool("Added 9 lines of output to the chat."),
    "",
    you("Now document PORT in the README and skip the flaky test."),
    reply(`Adding a PORT section.\n\n${block("README.md", "## Usage", "## Usage\n\nSet PORT to change the port.")}\n\n${block("test/flaky.test.js", "it('retries', () => {", "it.skip('retries', () => {")}`),
    TOKENS,
    tool("Applied edit to README.md"),
    tool("Applied edit to test/flaky.test.js"),
    tool("README.md:1:1: MD041 first line should be a heading LEAK-TOOL-OUTPUT"),
    tool("Attempt to fix lint errors? (Y)es/(N)o [Yes]: n"),
    tool("Commit 5c4d3e2 docs: document PORT"),
    "",
    you("/exit"),
    "",
  ].join("\n");
}

/** Aider's file when the OS wrote it: lines end in CRLF. */
export const crlf = (text: string): string => text.replace(/\n/g, "\r\n");
