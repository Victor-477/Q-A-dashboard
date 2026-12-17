# v1.3.0 — The board answers back

Eleven changes, and most of them exist because a teacher standing in front of a
class was doing by hand something the board could have done. Getting thirty
phones onto the right class. Noticing that eight students asked the same thing
in eight different wordings. Reading forty questions at the end of the day to
find the three that mattered.

Nothing here sends anything anywhere new by default. The two features that can
talk to an outside service — the AI write-up and translation — are off until
somebody sets a variable, and when the service does not answer, the feature
degrades to the local result rather than to an error.

---

## Getting the class in

### A QR code for the room

Reading a ten-character class code aloud to thirty teenagers takes longer than
it sounds, and every mistyped character comes back as a hand in the air. The
teacher's **Tools → QR code** now puts the room's join link on screen, large
enough to read from the back.

The hard part was not the QR code; it was the address inside it. A Windows
laptop running this has Hyper-V, WSL and VirtualBox adapters, and all of them
sit on private addresses that look exactly like the real Wi-Fi one. Picking by
address range marked the genuine adapter as virtual. The dialog ranks by what
the adapter calls itself, shows the one it believes in, and lets the teacher
step through the others — with a warning on the ones that look virtual, because
a QR code pointing at a Hyper-V switch is a room full of spinning phones.

The link carries the code, so a student who scans it is on the board without
typing anything.

### The student can see which class they are in

A student with three classes open on three tabs had no way to tell them apart.
The room's name is now at the top of the student page.

---

## During the lesson

### A notice for the whole class

Some things are not an answer to a question: the typo on slide 12, the exercise
everybody should skip, the room change. The teacher can post a notice that sits
above the board for everyone, optionally tied to a topic, and take it down when
it stops being true.

### "I have the same question"

Thirty students with one doubt used to be thirty questions, or — worse — one
question and twenty-nine people who stayed quiet. A student can now say they
have the same question, and the teacher can sort by **Most asked**.

One vote per device, which is as far as this can honestly go without asking
students to log in. The vote is kept against a random identifier the device
makes for itself; it is hashed with the room before it is stored, so the same
device in two classes is two different voters and the stored value says nothing
about who anybody is.

### Polls

The teacher asks the class a question with two to six answers, sees the tally
while the students see only that they answered, and releases the results when
it is useful rather than automatically. A student may change their answer while
the poll is open; the total does not move when they do.

---

## After the lesson

### Which topics the lesson actually cost

A panel above the board, collapsed until asked for, showing each topic with how
many questions it drew, how many are still unanswered, how many votes they
carry and how many students were involved. Topic numbers sort the way a human
reads them: `1.5` before `1.22.1`, and `2` before `10`.

The same table is now in the exported PDF, so the planning and the record agree.

### The board, grouped by what it was about

Thirty questions in thirty wordings is the normal shape of a board, and reading
it back takes as long as the lesson did. **Build summary** turns it into a
handful of groups — on a real board, four questions about Bhaskara's formula
and the discriminant in one group, two about linear functions in another, and
the one about calculators on its own.

The grouping is word overlap, computed on this machine, and that is the whole
feature rather than a placeholder. It runs in a millisecond, needs no model, no
network and no key, and every question is listed under its group, so a grouping
that guessed wrong costs a glance.

Accents are stripped before comparing, because a student typing `formula` and
one typing `fórmula` asked the same thing and which one you get on a phone
keyboard is luck.

**Optional:** set `QA_SUMMARY_URL` and a provider writes the grouping up in
prose. It is asked to write up a grouping that is already finished, never to
find one, so every sentence is checkable against the list below it. Student
names are not sent. It speaks OpenAI's chat-completions shape, which Ollama,
llama.cpp, vLLM and LM Studio all understand, so this can point at a model on
the same machine and nothing leaves the building. When it does not answer, the
grouping appears with a line saying why.

### A report for a whole term

The export has always been about the board in front of the teacher. **Tools →
Report for a period** answers a different question: what did this class ask in
March, which topics kept coming back, how much of it was ever answered.

It reads past the archive line, which is what clearing the board was designed to
make possible. Two dates, both optional, pre-filled with the current month. PDF
and Excel from the same scope; the spreadsheet has three sheets — the numbers,
the topics, and the questions themselves.

---

## Under the floor

### A translator that needs no container

The free public LibreTranslate is gone, which left translation working only for
whoever can run a container. A school running this on one laptop cannot, so for
them the feature did not exist.

MyMemory is now understood, recognised by its address alone: point
`QA_TRANSLATE_URL` at it and nothing else is needed. The cache, the one-minute
cooldown, the fallback chain and the degrade-to-original behaviour are
unchanged.

Two things needed handling rather than hoping. MyMemory refuses inside a `200`:
a used-up daily quota arrives as a normal response whose translated text reads
`MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY`. Putting
that on the board in front of a class would be worse than not translating, so
refusals are read as the failures they are. And it takes 500 bytes a request,
while an answer here may be a thousand characters in a language where every
accent costs two bytes — long text goes out cut at sentence ends, never
mid-sentence.

It is a public service, so it stays off until somebody sets the variable.

### The font is in the box

Both faces of this app asked `fonts.googleapis.com` for Inter: the student page
on every load from every device in the room, and the desktop panel every time a
teacher opened it. For a board whose premise is that nothing leaves the room
unless somebody turns it on, the typeface was announcing every student device to
Google before a single question was asked — and a classroom with no signal, the
one this is built for, got whatever font the device happened to have.

Inter 4.1 from the upstream release now ships with the app as a single variable
file covering every weight both surfaces use.

### `npm run check:i18n`

Seven languages in two translation systems, and TypeScript does not catch a
missing key — `t('chave.inexistente')` compiles clean, verified. A missing key
is a raw identifier on screen in front of a class. The new check compares every
key across all seven languages in both the React app and the Electron panel, and
fails the build when one is missing. It was tested by breaking it on purpose in
each system.

### A bug worth naming

Clearing the board and exporting it both ignored the room the teacher had open
and acted on the main board, because the teacher's own token carries no room.
The class kept its questions and the main board lost its own. Both now send the
room token, which the server has always treated as authoritative.

---

## Settings added

All optional. Everything stays off without them.

| Variable | What it does |
| :--- | :--- |
| `QA_SUMMARY_URL` | Chat-completions endpoint that writes the summary up in prose |
| `QA_SUMMARY_API_KEY` | Bearer token for it, if it wants one |
| `QA_SUMMARY_MODEL` | Model name (default `gpt-4o-mini`) |
| `QA_SUMMARY_TIMEOUT_MS` | After this, the local grouping is used alone (default 20000) |
| `QA_TRANSLATE_EMAIL` | The server operator's address, which multiplies MyMemory's free allowance by ten |
| `QA_TRANSLATE_SOURCE` | The language questions are written in (default `pt`); MyMemory has no auto-detect |
| `QA_TRANSLATE_KIND` | `libretranslate` or `mymemory`, only for an address that does not say which |

## Upgrading

Drop-in. The four new tables are created in place the first time a v1.3 server
opens a v1.2 database; existing questions, rooms and codes are untouched.
