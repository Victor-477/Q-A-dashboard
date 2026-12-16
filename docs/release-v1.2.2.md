# v1.2.2 — Several classrooms, a standby translator, Mandarin

This release was built and tested locally first, on a machine under your own
control, before going anywhere — and it is now live on the Azure site as well.

Automatic translation stays **off** on the deployed site, deliberately. The
server only translates when `QA_TRANSLATE_URL` points at a provider, and no
provider is configured there: the free public LibreTranslate API no longer
exists, and the hosted one is a paid service. Translation runs locally through
`compose.translate.yaml`, where the standby source below has something to stand
by. Questions on the deployed site are shown exactly as written.

## A teacher can run several classes at once

The board used to be one board. A teacher with three classes in a day either
cleared it between lessons or watched three classes write into the same list.

The teacher's view now has a classroom picker. **New classroom** opens one with
a code that is easy to read out loud — no `O`/`0` or `I`/`1`, which come back
wrong across a room — and puts you in it. Picking a classroom moves the board to
that class.

Each classroom is genuinely its own: its questions, its live stream, its export,
and its **Clear board**. Clearing one class for the next lesson leaves the others
untouched.

For a student nothing changed except that the code now decides *which* class they
are in. The token their device gets is signed over the room and its code
together, so it is not a key to any other classroom, and rotating a code turns
away the devices admitted under the old one without disturbing the other rooms.

The teacher moves between classes through that same gate, by the room's code.
That is why exporting and clearing always act on the class on screen: there is
no room id for a stale tab to get wrong.

Questions already on the board belong to the main board, which cannot be closed.

## Translation survives its translator going down

Translation ran against one address. When that container restarted, ran out of
memory loading a model, or was still downloading one, the rest of the lesson was
untranslated and nothing said why.

A second address can now stand behind the first:

```bash
QA_TRANSLATE_URL="http://libretranslate.local:5000"
QA_TRANSLATE_FALLBACK_URL="http://libretranslate-backup.local:5000"
```

The server notices on the request that fails, holds that source back for a
minute, and answers from the next one — logged once per outage, not once per
question. It returns to the first source by itself as soon as that one answers
again. `GET /api/stats` reports both sources and which is currently trusted, so
a board quietly running on the standby is visible instead of silent.

With every source unreachable the original text is shown, as before: a
translator being down has never stopped the class asking questions.

`compose.translate.yaml` now starts both translators, each with its own copy of
the models, so a half-downloaded or corrupted model set in one does not take the
other down with it. That is a second download of about 1.3 GB; the file says how
to run with a single translator instead.

## Mandarin

The interface now speaks Chinese, Simplified and Traditional, alongside English,
Portuguese, Spanish, German and Japanese — the student and teacher views, and
the desktop control panel.

A browser reporting `zh-CN`, `zh-TW` or `zh-HK` now lands on the right one.
Chinese does not survive being cut at the hyphen the way `pt-BR` does, so every
Chinese reader used to be handed English.

LibreTranslate calls them `zh` and `zt`; the board uses the proper `zh-Hans` and
`zh-Hant` and translates between the two at the one place that talks to the
provider.

## Exporting and clearing moved into one menu

The teacher's header had grown a checkbox, two export buttons, a clear button
and the three-way filter in a single row, and on a laptop the filter was pushed
onto a second line.

Export and clear now sit behind one **Tools** button. They are end-of-class
actions; the filter, which is used constantly, keeps its place. Clearing the
board sits apart from the exports inside the menu and carries the warning
colour, because it is the one action there that changes the board.

## Also

- A room token that is offered and refused is now refused outright. It used to
  fall through to the open main board, which would have moved a student whose
  class code had just been rotated into a different room without telling them.
- Rotating a code really does invalidate the tokens issued under it. The old
  token was signed over its expiry alone, so the documented behaviour and the
  actual behaviour had drifted apart.
