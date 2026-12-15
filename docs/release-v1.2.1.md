Fixes for the classroom board. Everything in [v1.2](release-v1.2.md) still
applies.

## The board recovers on its own

A student whose connection dropped used to be stuck. The page said
*"Tentando reconectar..."* and nothing was reconnecting — only reloading the
page brought the board back. On a hosted deployment this turned a thirty-second
hiccup into a dead board for the rest of the class.

The cause is that `EventSource` does not retry when the server answers 403, and
403 is exactly what a student gets when their room token expires
(`QA_ROOM_TTL_HOURS`) or the teacher rotates the class code. The browser closed
the stream for good while the page kept promising to reconnect.

The two cases are now told apart:

- **A passing drop** — the server restarted, the Wi-Fi wobbled — reconnects by
  itself, with no reload. Backoff grows to 30 seconds and carries jitter, so
  thirty devices that lost the same server at the same instant do not all come
  back in the same moment.
- **A refused token** sends the student back to the class code screen, instead
  of a board that can no longer load.

Fixed alongside it: clearing the stored token did not actually return anyone to
the code screen, because the app kept the token it read at startup in its own
state. The 403 path that already existed for posting a question was affected by
this too, and only worked after a reload.

## The teacher can export from the browser

The PDF and spreadsheet exports existed only in the desktop panel, so a teacher
running the board in a browser — which is how the hosted deployment is used —
had no way to take the class away with them. Both buttons are now in the
teacher view, with a checkbox for including earlier sessions.

The file could not simply be linked: the export endpoints authenticate with a
Bearer token and a plain navigation sends no headers. The response is fetched
and handed to the browser as a download.

## The topic field says whose numbering to use

The field accepts any text, and a class left to guess numbered its own
questions 1, 2, 3… — leaving the teacher with a list that said nothing about
which part of the material each question was about.

It is now labelled as the topic number **from the test**, with an example and a
line asking students to copy the number as printed rather than numbering their
questions in sequence. Nothing about how the value is stored has changed: it was
already kept exactly as typed.

## Translation can be started alongside the board

Automatic translation needs a provider, and with none configured it silently did
nothing. `compose.translate.yaml` now starts a LibreTranslate container next to
the board and wires it up:

```bash
docker compose -f compose.yaml -f compose.translate.yaml up -d
```

Plain `docker compose up -d` ignores the file, so nobody downloads a language
model who does not want one. Only the five languages the interface offers are
loaded. The text stays inside your own network — this is the replacement for the
undocumented Google endpoint that earlier versions called from each student's
browser.

## The control panel's directory fields

The folder and database icons sat on top of the first characters of the text,
and the password field's text ran under the reveal button. A `padding`
shorthand on `.settings-form input[type="text"]` outranked the rule that made
room for them. The two placeholders that were still English in every language
are now translated as well.

## Running it on Azure

[CLOUD.md](../CLOUD.md) now says to create the Web App on the **B1 Basic** plan
rather than `F1 Free`, and to turn Always On on.

The free tier cannot host this app for a real class. It has no Always On — the
field is refused below Basic — so the worker is unloaded after about 20 minutes
without an *inbound* request, and an SSE heartbeat travels server to client, so
it does not count: a quiet class drops every open connection at once. On top of
that, exceeding the CPU quota stops the site until the quota resets, and the
tightest window is 3 minutes of CPU per 5 minutes.

CLOUD.md also records that the default hostname is not
`your-app.azurewebsites.net`. Azure adds a unique suffix and the region, and the
short name does not resolve at all, which looks like an app that is down.

## Downloads

| File | Platform | Notes |
| :--- | :--- | :--- |
| `QADashboard-1.2.1-x64.exe` | Windows x64 | Portable — no installer, just run it. |
| `QADashboard-1.2.1-x64.tar.gz` | Linux x64 | Extract and run the binary inside. |
| `qa-board-1.2.1-docker.tar` | Any with Docker | `docker load -i` it; server only, no desktop panel. |

The two desktop builds bundle their own runtime; Node does not need to be
installed. The database is created on first run and earlier databases are
migrated in place.

Only the two desktop builds carry the hardened server bundle. The container
image builds from source inside itself and is not hardened.

Neither desktop build is code-signed, so Windows SmartScreen and macOS
Gatekeeper will warn on first launch.
