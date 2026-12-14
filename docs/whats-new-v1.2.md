# What changed in v1.2

A before/after look at the board, comparing the screenshots taken from the first
version (29 May 2026, `package.json` at `0.0.0`) with the same screens in v1.2.

The old screenshots are kept here rather than deleted — they are the only visual
record of what the board looked like before.

## Student view

| Before (29 May 2026) | v1.2 |
| :--- | :--- |
| ![Student view in the first version](images/original-student.png) | ![Student view in v1.2](images/v1.2-student.png) |

What moved:

- **Header.** "Q&A Board" became "Painel de Perguntas", and the header gained a
  language picker (5 languages) and a light/dark toggle. Neither existed before.
- **Wording.** "Nova Dúvida" / "Sua dúvida" became "Nova Pergunta" / "Sua
  pergunta". The board calls everything a question now instead of switching
  between two words for the same thing.
- **Placeholder.** `Ex: 1.5` became `Exemplo: 1.5` — the abbreviation did not
  translate into the other four languages.
- **Footer.** A version bar was added. As of v1.2 the number in it is read from
  `package.json` at build time; see below.

## Teacher view

| Before (29 May 2026) | v1.2 |
| :--- | :--- |
| ![Teacher view in the first version](images/original-teacher.png) | ![Teacher view in v1.2](images/v1.2-teacher.png) |

What moved:

- **Limpar quadro.** New button. It archives the current questions so the next
  class starts clean without losing the previous one — see
  [Starting a new class](../README.md#starting-a-new-class).
- **Editar.** An answer can now be corrected after it is posted. Before, the
  answer was final once sent.
- **Header.** Same language picker and dark-mode toggle as the student view.
- **Wording.** "dúvidas pendentes" became "perguntas pendentes", matching the
  student side.

## New screen: class code

![The class code screen](images/v1.2-room-code.png)

This screen has no "before" — it did not exist. When `QA_ROOM_CODE` is set, the
board asks for the code before showing anything, which is what makes it safe to
run the board on a public URL instead of only on the classroom network. With no
code configured the screen never appears and the board behaves as it always did.

See [Class Code](../README.md#class-code) for how to set it, and
[CLOUD.md](../CLOUD.md) for the hosted setup.

## Changes with nothing to show

Not every v1.2 change is visible in a screenshot:

- **Real metrics in the desktop panel.** The CPU and memory gauges used to be
  driven by `Math.random()`. They now read `process.cpuUsage()` and
  `process.memoryUsage()` from the server actually running the class, and the
  database indicator reports what `/api/stats` answered instead of assuming the
  database is fine because the process is alive.
- **The version is no longer typed by hand.** It was written into five
  translation files and two places in the Electron panel, and had already
  drifted — the UI still said v1.1.0 after the 1.2.0 bump. Vite now injects it
  from `package.json`, and the panel asks Electron for it.
- **The Browse button worked for nobody.** The panel's folder picker called
  `window.electronAPI.browseDirectory()`, which never existed — the preload
  exposes `window.qaDashboard`. It is wired to a real native folder dialog now,
  on both directory fields.
- **The build no longer ships its own source.** `npm run build` emitted
  `dist/server.cjs.map`, and the packaged app unpacked `dist/`, so every `.exe`
  carried the complete original TypeScript in cleartext. Release builds no
  longer emit a sourcemap and the packager excludes `*.map`.
- **Hardened server bundle.** Release builds run the server bundle through BLA
  before packaging — see [Protected Builds](../README.md#protected-builds) for
  what that does and does not cover.

## About these screenshots

The v1.2 screenshots were taken against a local dev server with a class code set
and two seeded questions, at a 700×720 viewport. The two older ones are the
files that have sat at the repository root since the initial commit; they were
moved into `docs/images/` and renamed, with no change to the images themselves.

The Electron control panel — where the new class-code field and the real metric
gauges live — is not pictured. Add a screenshot of it when the next packaged
build is made.
