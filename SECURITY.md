# Security

Vibe Atlas reads source code, so its boundaries matter.

## What the server can access

- It maps exactly one directory, the **workspace root** (`--root`, default: the working directory).
- Every caller-supplied path is resolved, symlinks are followed, and the real path must stay inside
  that root. Escapes (`..`, absolute paths, symlinks pointing out) are refused with an error.
  `--allow-any-path` disables this; it is off by default.
- File previews read at most 64 KB and truncate lines at 400 characters.
- The scan honors `.gitignore` and skips `.git`, `node_modules`, and build output. Files over 512 KB
  are not read in full.

## The browser view

- Binds to `127.0.0.1` only.
- Every request needs the per-process random token from the printed link, compared in constant time.
- Requests with a non-loopback `Host` header are refused, which blocks DNS rebinding.
- `GET` only, strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`.
- The page is served from the server itself, so no third-party script or style ever loads.

## MCP transport

- stdio by default. `--http` binds to `127.0.0.1`; CORS is open because browser-based hosts connect
  from their own origins, and the endpoint has no credentials to protect beyond what the local
  machine can already read.

## Reporting

Open a private security advisory on the repository (Security → Report a vulnerability) rather than
a public issue. Include the version, the command, and a reproduction. Please do not include real
source code from private repositories in reports.
