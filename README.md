# Q&A Dashboard

Classroom question-and-answer dashboard.

## Routes

- Home: `https://localhost:3000`
- Student: `https://localhost:3000/student`
- Teacher: `https://localhost:3000/teacher`

Legacy routes are still supported:

- Student: `https://localhost:3000/aluno`
- Teacher: `https://localhost:3000/professor`

The teacher route requires a password. The student route asks for the student's name on first access and stores it in the browser.

## Screens

| Teacher | Student |
| :--- | :--- |
| ![Teacher view](docs/images/v1.3-teacher.png) | ![Student view](docs/images/v1.3-student.png) |

| Sorted by most asked | The board, grouped | Report for a period |
| :--- | :--- | :--- |
| ![Questions sorted by votes](docs/images/v1.3-votes.png) | ![Summary of the board](docs/images/v1.3-summary.png) | ![Period report dialog](docs/images/v1.3-report.png) |

The [class-code screen](docs/images/v1.2-room-code.png) appears when the board asks for a code — because
`QA_ROOM_CODE` is set on the main board, or because the student is joining a
classroom the teacher opened; see [Classrooms](#classrooms).

The interface speaks English, Portuguese, Spanish, German, Japanese and Chinese
(Simplified and Traditional), picked from the browser's own language and
changeable from the globe in the header.

For how these screens changed since the first version, with the older
screenshots side by side, see
[docs/whats-new-v1.2.md](docs/whats-new-v1.2.md). What v1.3 added is in
[docs/release-v1.3.md](docs/release-v1.3.md).

## Data Persistence

Questions and answers are stored in a SQLite database, so nothing is lost when the
server restarts or the machine reboots. The database uses Node's built-in
`node:sqlite` module — there is no native dependency to compile and no external
database to install.

The database location is:

- **Electron dashboard**: `%APPDATA%\qa-dashboard\data\qa-board.db` by default.
  You can point it somewhere else (a USB drive, for example) in the
  *Database Folder* field under Configuration.
- **`npm run dev`**: `./data/qa-board.db`.
- **Any run**: overridden by the `QA_DATA_DIR` environment variable.

The path in use is printed at startup and shown in the dashboard's Activity Logs.

### Starting a new class

The teacher page has a **Clear board** button. It empties the board for a fresh
class but **does not delete anything** — the questions are archived and stay in
the database.

To export them, tick **Include previous sessions** in the dashboard before
downloading the PDF or XLS. Without that option, exports cover only the current
board.

## Export Access

The export endpoints are **not public** — they would otherwise let anyone on the
network download every question ever recorded. They require a teacher token:

- The Electron dashboard authenticates itself automatically. Its export buttons
  work with no extra setup.
- Over HTTP you must send the token from the teacher login, so a plain browser
  URL will not work:

```bash
curl -H "Authorization: Bearer $TOKEN" "https://localhost:3000/api/questions/export?all=1" --insecure -o log.xlsx
```

Get `$TOKEN` from `POST /api/teacher/login`, or read the value stored under
`qa-board.teacherSession` in the teacher page's local storage.

Append `?all=1` to either export route (`/api/questions/export` and
`/api/questions/export/pdf`) to include archived sessions.

## Teacher Password

**There is no password in the source code.** On first run the server generates
one, stores it in its database and prints it at startup — it also appears in the
dashboard's Activity Logs:

```text
  ┌──────────────────────────────────────────────┐
  │  TEACHER PASSWORD (generated on first run)   │
  │           xxxx-xxxx-xxxx-xxxx                │
  └──────────────────────────────────────────────┘
```

It stays the same across restarts. To choose your own, type it in the
dashboard's Configuration tab, or set the environment variable (commas allow
more than one):

```bash
TEACHER_PASSWORDS="password1,password2"
```

Logins are compared in constant time, so a wrong password reveals nothing about
how much of it was right.

## Teacher Sessions

Sessions are stored in the database, so restarting the server no longer logs the
teacher out mid-class. They expire after 12 hours by default
(`QA_SESSION_TTL_HOURS`), and expired rows are dropped at startup and hourly.

## Encrypted Connection (HTTPS)

The teacher password is sent to the server when logging in. Over plain HTTP it
crosses the classroom network in cleartext, where anyone on the same Wi-Fi can
read it. The server therefore serves **HTTPS by default**, using a self-signed
certificate it creates on first run and stores next to the database.

Because no public authority vouches for that certificate, each device shows a
warning the first time:

> Your connection is not private → **Advanced** → **Proceed**

The certificate is reused across restarts, so each device only sees this once.
It covers `localhost` and every LAN address the machine had when it was created;
if the machine moves to a different network, a new one is issued automatically.

To go back to plain HTTP — faster to hand out, but the password is exposed:

```bash
QA_TLS=off
```

## Automatic Translation

Translation is **off by default**, and nothing leaves the machine.

Earlier versions called an undocumented Google Translate endpoint
(`client=gtx`) from every student's browser, which meant an unsupported
dependency and the class's questions being sent to a third party from thirty
devices at once.

Translation now runs on the server against a provider you configure — point it
at a self-hosted [LibreTranslate](https://libretranslate.com/), or anything
exposing the same API:

```bash
QA_TRANSLATE_URL="http://libretranslate.local:5000"
QA_TRANSLATE_API_KEY=""     # only if your instance requires one
```

[MyMemory](https://mymemory.translated.net/) is understood too, for a school
that cannot run a container. It is recognised by its address alone:

```bash
QA_TRANSLATE_URL="https://api.mymemory.translated.net"
QA_TRANSLATE_EMAIL=""       # the operator's address; multiplies the free allowance by ten
QA_TRANSLATE_SOURCE="pt"    # MyMemory has no auto-detect; this is the language questions are in
```

It is a public service, so the text of the questions does leave the machine —
which is why, like everything else here, it stays off until you set the
variable.

With nothing configured, questions and answers are shown exactly as written.
When a provider is set, the server translates once per distinct string and
caches the result for the whole room.

### When a translator stops answering

A single translator is one process on one machine: it restarts, it runs out of
memory loading a model, it is still downloading. A second address takes over
when it does:

```bash
QA_TRANSLATE_FALLBACK_URL="http://libretranslate-backup.local:5000"
QA_TRANSLATE_FALLBACK_API_KEY=""   # defaults to QA_TRANSLATE_API_KEY
```

The server notices the failure on the request that hits it, holds that source
back for a minute, and answers from the next one — once per outage in the log,
not once per question. It returns to the first source on its own as soon as that
source answers again. `GET /api/stats` reports each source and whether it is
currently trusted, so a board quietly running on the standby is visible rather
than silent.

If every source is unreachable, the original text is shown rather than an
error: a translator being down never stops the class asking questions.

### Running the provider alongside the board

You do not have to find a LibreTranslate instance yourself. `compose.translate.yaml`
starts one next to the board and wires `QA_TRANSLATE_URL` for you:

```bash
docker compose -f compose.yaml -f compose.translate.yaml up -d
```

It starts two translators, the second standing by for the first. Plain
`docker compose up -d` ignores the file entirely, so nobody downloads a language
model who does not want one. Only the languages the interface offers are loaded
(`LT_LOAD_ONLY`); loading every language costs gigabytes and a much longer first
start.

Chinese is `zh` and `zt` there — LibreTranslate's own codes for Simplified and
Traditional. The server maps the interface's `zh-Hans` and `zh-Hant` onto them,
since a current LibreTranslate answers to both forms while an older one knows
only the short pair.

Each translator keeps its own copy of the models, about 1.3 GB for the five
original languages and more with Chinese. Comment the second service and
`QA_TRANSLATE_FALLBACK_URL` out to run with one.

The first start downloads the models before translation answers. Until it
finishes, questions appear untranslated and the server logs a warning — the
board itself works throughout.

## Classrooms

Leaving the board open is the right default on a classroom network: anyone who
reached the Wi-Fi is already in the room. On a public URL that stops being true,
so the board can ask for a code once per device.

The main board's code is set in the desktop panel (**Class Code**) or with
`QA_ROOM_CODE`. While it is set, reading the board, posting a question and the
live stream all require a code; the code is exchanged for a signed token that
expires after `QA_ROOM_TTL_HOURS` (12 by default).

### Several classes at once

A teacher running three classes in a day used to run one board. The teacher's
own view now has a classroom picker: **New classroom** opens one with a
generated code, and picking a classroom moves the board to it.

Each classroom is its own board. Its questions, its live stream, its export and
its **Clear board** reach that classroom and no other — a class cleared for the
next lesson leaves the other two untouched.

A student enters one classroom with one code and sees that classroom only. The
token they get is signed over the room **and** its code, so it is not a key to
any other room, and rotating a classroom's code turns away the devices admitted
under the old one without touching the rest.

The teacher switches rooms through the same gate, by the room's code rather than
by an id on a teacher-only path — which is why export and clearing follow the
room the teacher is actually in, with no room id to get wrong from a stale tab.

The main board cannot be closed, and it is the only room that may be left open.
A classroom opened from the picker always carries a code.

The code is compared in constant time against a commitment derived from runtime
state, so neither the comparison nor the decision is a plain string match
sitting in the shipped bundle.

## During The Lesson

Three things that happen while the class is in the room, all of them per
classroom and all of them in the live stream — nobody reloads anything.

### Getting the class in

Reading a ten-character code aloud to thirty teenagers takes longer than it
sounds, and every mistyped character comes back as a hand in the air.
**Tools -> QR code** puts the room's join link on screen, large enough to read
from the back; the link carries the code, so a student who scans it is on the
board without typing.

A Windows laptop has Hyper-V, WSL and VirtualBox adapters sitting on private
addresses that look exactly like the real Wi-Fi one, so the dialog ranks by what
each adapter calls itself, shows the one it believes in, and lets the teacher
step through the others — with a warning on the ones that look virtual.

### Notices

Some things are not an answer to a question: the typo on slide 12, the exercise
to skip, the room change. A notice sits above the board for everyone,
optionally tied to a topic, and comes down when it stops being true.

### "I have the same question", and polls

A student can say they have the same question instead of asking it again, and
the teacher can sort the board by **Most asked**. One vote per device, kept
against a random identifier the device makes for itself and hashed with the
room before it is stored — the same device in two classes is two different
voters, and the stored value says nothing about who anybody is.

The teacher can also ask the class a question with two to six answers, watch the
tally while students see only that they answered, and release the results when
it helps rather than automatically.

## Reading The Board Back

### Topics and summary

A panel above the board shows each topic with how many questions it drew, how
many are still unanswered, how many votes they carry and how many students were
involved — with topic numbers sorted the way a human reads them (`1.5` before
`1.22.1`, `2` before `10`). The same table is in the exported PDF.

**Build summary** turns the board into a handful of groups by what was actually
asked. The grouping is word overlap computed on this machine: no model, no
network, no key, and every question listed under its group so a grouping that
guessed wrong costs a glance.

Optionally, a provider can write that grouping up in prose:

```bash
QA_SUMMARY_URL="http://127.0.0.1:11434/v1/chat/completions"
QA_SUMMARY_API_KEY=""                 # if it wants one
QA_SUMMARY_MODEL="gpt-4o-mini"        # default
QA_SUMMARY_TIMEOUT_MS=20000           # then the grouping is used alone
```

It speaks OpenAI's chat-completions shape, which Ollama, llama.cpp, vLLM and LM
Studio all understand, so this can point at a model on the same machine and
nothing leaves the building. Student names are never sent. If it is slow, down,
or says nothing useful, the grouping appears with a line explaining why — never
an error.

### A report for a whole term

**Tools -> Report for a period** answers what the ordinary export cannot: what
this class asked in March, which topics kept coming back, how much was ever
answered. It reads past the archive line, which is what clearing the board was
designed to make possible. Two dates, both optional; PDF and Excel from the same
scope, the spreadsheet in three sheets.

## Protected Builds

Release builds are hardened against automated reverse engineering with
[`bla-agents`](https://www.npmjs.com/package/bla-agents):

```powershell
npm run dist:win
```

That runs `build:release` (no sourcemap), then `harden`, then packages. Three
things are deliberate:

- **No sourcemap ships.** `dist/` is unpacked from the asar, so a `.map` there
  would be the complete original TypeScript in cleartext — `build.files`
  excludes `*.map` and `build:release` never emits one.
- **Only the server bundle is hardened.** Hardening `dist/assets/*.js` grew it
  from 390 KB to 14.8 MB, which every student would download. The client holds
  no secrets; the gate, the password check and the HMAC are server-side.
- **Intensity is `balanced`, not the default.** `bankrupt` and `maximum` both
  exhaust an 8 GB heap on the 6.5 MB bundle and die with exit code 134; the
  script raises the heap to 8 GB and uses `balanced`, which completes with a
  defense score of 93 and a token amplification of ~344x. The trade-off is that
  `balanced` does not encode string literals — which is why the room gate
  derives its comparison from runtime state instead of keeping the code as a
  plain constant.

- **The container image is not hardened.** `Dockerfile` builds from source
  inside the image and runs `build:docker`, which is `build:release` with no
  `harden` step. Hardening happens on this machine, over `dist/`, and only the
  two desktop artifacts carry it. A hardened bundle in the image would also
  defeat the layer cache on every rebuild.

`npm run build` still emits a sourcemap and does not harden anything — that is
the build you want while developing. To undo a hardening applied over `dist/`:

```powershell
npm run harden:restore
```

## Run Locally

Start the Electron control panel:

```bash
npm run dashboard
```

Use the dashboard to configure and start the web application. The available settings are application name, port, host, teacher passwords, working directory, and run mode.

After the application starts, the student and teacher pages continue to work normally through the dashboard links.

To run only the web application without the Electron dashboard:

```bash
npm install
npm run dev
```

By default, the server tries to open at `https://localhost:3000`. If the port is already in use, it automatically tries the next available port and prints the correct URL in the terminal.

## Docker

The repository ships a Dockerfile and a compose file. The image carries only the
bundled server and the built page — no `node_modules`, no build tooling — which
is why it is small despite bundling its own Node runtime.

```
docker compose up -d
docker compose logs -f
```

The board is then at `http://localhost:8080`.

Set the class code and the teacher password before a real class; without them
the board is open to anyone who reaches the port, and the password is generated
on first start and only printed to the log:

```
QA_ROOM_CODE=AULA-7X2K TEACHER_PASSWORDS=choose-one docker compose up -d
```

Questions live in SQLite on the `qa-board-data` volume. Without that volume they
are lost whenever the container is recreated — including by `up --build`.
`docker compose down` keeps the volume; `down -v` deletes it.

### The container serves plain HTTP

The image sets `QA_TLS=off`, as a container normally has something in front of
it terminating HTTPS. Published straight onto a classroom network it means the
teacher password crosses the wire in cleartext. Put a reverse proxy in front, or
use the desktop build, which serves HTTPS with its own certificate.

`QA_CLOUD` is not set in the image either. It turns on `trust proxy`, which is
correct behind a load balancer and harmful without one: the rate limiter would
believe whatever `X-Forwarded-For` a client sent. Fly, Render, Railway and
Kubernetes are detected from their own environment markers; on a platform that
sets none (Azure App Service), set `QA_CLOUD=true` yourself. See
[CLOUD.md](CLOUD.md).

## Access From Other Devices On The Network

When the server starts, the terminal shows the available network addresses. Use the IP of the machine running the service, the displayed port, and choose the interface:

```text
https://MACHINE_IP:PORT
https://MACHINE_IP:PORT/student
https://MACHINE_IP:PORT/teacher
```

Example on this machine:

```text
https://172.20.10.3:3002
https://172.20.10.3:3002/student
https://172.20.10.3:3002/teacher
```

If another device cannot open the app, make sure it is on the same Wi-Fi/wired network and that Windows Firewall allows inbound connections for Node.js on the port in use.

To open Windows Firewall access, open PowerShell as Administrator in this folder and run:

```bash
npm run firewall:allow
```

To choose a port manually in PowerShell:

```bash
$env:PORT=3001; npm run dev
```
