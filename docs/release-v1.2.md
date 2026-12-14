Classroom Q&A board — questions from students, answers from the teacher, live on
screen. This release brings the room-code gate built for the hosted deployment
into the desktop product, and fixes a few things that had quietly stopped being
true.

## Class code

`QA_ROOM_CODE` gates the board behind a code the teacher hands out, using
stateless expiring HMAC tokens. The Electron panel has a field for it. Leave it
unset and the board stays open to anyone who can reach it, exactly as before —
the usual expectation on a classroom network.

This is what makes it safe to run the board on a public URL instead of only on
the local network. See [CLOUD.md](../CLOUD.md).

## Fixes for things that were not true

- **The desktop panel's CPU and memory gauges were driven by `Math.random()`.**
  They now read `process.cpuUsage()` / `process.memoryUsage()` from the server
  actually running the class. The database indicator reports what `/api/stats`
  answered instead of assuming health from the process being alive.
- **The version was typed by hand in seven places** — five translation files and
  two in the panel — and had already drifted: the UI still said v1.1.0. It is
  injected from `package.json` now.
- **The panel's Browse button worked for nobody.** It called
  `window.electronAPI.browseDirectory()`, which never existed; the preload
  exposes `window.qaDashboard`. Both directory fields open a real native folder
  dialog now.
- **Every previous `.exe` shipped its own source in cleartext.** `npm run build`
  emitted `dist/server.cjs.map` and the packager unpacked `dist/`, so the
  complete original TypeScript travelled inside the executable. Release builds
  emit no sourcemap and the packager excludes `*.map`.

## The topic the student typed is kept

The topic field was `<input type="number">`, with two silent consequences: the
arrow keys and the spinner counted the value, so a student who typed 3 and then
pressed an arrow submitted 4, 5, 7 — the topic drifted upward while they were
still writing — and a topic written "1,5" with the decimal comma, or "2.3.1" as
a section number, was discarded outright, leaving the field blank.

A topic is a label, not a quantity. It is plain text now, stored exactly as
typed. Databases from earlier versions are migrated on first start: the column
was REAL, which rewrote "1.10" as "1.1" — indistinguishable from section 1.1 —
and "007" as "7".

## Running it in a container

The repository ships a Dockerfile and a compose file, and this release includes
the built image as a loadable archive:

```
docker load -i qa-board-1.2.0-docker.tar
docker run -d -p 8080:8080 -v qa-board-data:/data \
  -e QA_ROOM_CODE=AULA-7X2K -e TEACHER_PASSWORDS=choose-one qa-board:1.2.0
```

The image carries only the bundled server and the built page — no node_modules,
no sourcemap, no TypeScript — and runs as a non-root user. It serves plain HTTP,
so put a reverse proxy in front of it on an untrusted network, or use the
desktop build, which serves HTTPS with its own certificate.

Unlike the desktop builds, the bundle inside the image does not go through BLA.

## Build protection

The server bundle is run through BLA at `balanced` intensity before packaging.
The browser bundle and `electron/` are deliberately left out — hardening the
browser bundle took it from 390 KB to 14.8 MB per student. This raises the cost
of reading and patching the shipped server; it is not a cryptographic barrier.
See [Protected Builds](../README.md#protected-builds), including how to undo it.

## Documentation

[docs/whats-new-v1.2.md](whats-new-v1.2.md) puts the screenshots from the
first version (29 May 2026) beside the same screens today.

## Downloads

| File | Platform | Notes |
| :--- | :--- | :--- |
| `QADashboard-1.2.0-x64.exe` | Windows x64 | Portable — no installer, just run it. |
| `QADashboard-1.2.0-x64.tar.gz` | Linux x64 | Extract and run the binary inside. |
| `qa-board-1.2.0-docker.tar` | Any with Docker | `docker load -i` it; server only, no desktop panel. |

Both bundle their own runtime; Node does not need to be installed. The database
is created on first run.

Neither build is code-signed, so Windows SmartScreen and macOS Gatekeeper will
warn on first launch.
