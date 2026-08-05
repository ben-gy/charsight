# charsight

**See the characters your screen is not showing you — and read what they say.**

Live: https://charsight.benrichardson.dev

---

## what it is

You downloaded a README, an `AGENTS.md`, a skill file or an MCP tool description, and you are about
to hand it to something that will act on it. It looks completely ordinary. Charsight reads the
bytes, finds the characters that render as nothing anywhere — and tells you what they spell.

The headline case is **Plane-14 tag characters**. `U+E0020`–`U+E007E` mirror printable ASCII one for
one: subtract `0xE0000` and you have the letter. They draw as literally nothing in every editor,
terminal, browser, diff and code-review page — and a language model tokenizes them into ordinary,
readable instructions. A hundred of them appended to a heading are invisible to you and perfectly
legible to your agent. The second is **variation-selector smuggling**: there are exactly 256
variation selectors, which is exactly one byte of range, so a chain of them after any single visible
character carries an arbitrary byte string that survives copy and paste. They are `Mn`, not `Cf`, so
a filter that strips "format characters" misses every one.

Charsight also finds zero-widths, bidirectional overrides that reorder what you read without
changing what the compiler reads ([Trojan Source](https://trojansource.codes/), CVE-2021-42574),
invisible letters that pass every username validator, private-use characters that can impersonate
any glyph at all, the unusual spaces that are the real reason your CSV would not import — and
lookalikes: `аррӏе` is five Cyrillic characters that read as `apple` and are a completely different
string (CVE-2021-42694).

Then it hands the file back **byte-identical except for the spans you approved**, plus a findings
file and a self-contained report you can attach to a ticket.

There are a dozen sites that will strip invisible characters out of text you paste into a box. Not
one of them takes a file. None take a folder. Almost none tell you what the hidden characters
actually say, and none hand you anything you could put in front of somebody else.

## how it works

**It never turns your file into a string.** A first-party decoder walks the bytes and yields each
code point together with the exact byte range it occupies, its line, and its column in code points.
That is why a finding can say "line 12, column 4, byte 318" and mean it, and why the cleaned file is
byte-identical rather than merely equivalent. The obvious implementation —
`encode(clean(decode(bytes)))` — silently rewrites every invalid byte as `U+FFFD`, normalises line
endings, and may duplicate or drop a BOM. Charsight decodes a *copy* to find things and splices the
*original* bytes.

**Severity is a property of the occurrence, not of the code point.** The same zero-width joiner is
structural between two emoji and inexplicable inside a Latin identifier. `U+3000` is the ordinary
space of Japanese and a broken YAML file. `U+202F` is correct French typography and a mangled
Makefile. Charsight looks at the neighbours, the local script and the kind of file before it decides
— and anything it can positively identify as legitimate is marked as such and is **never** edited,
whatever profile you pick.

Three rules that took real measurement to get right:

- **The emoji joiner rule.** "A ZWJ flanked by `Extended_Pictographic` is legitimate" sounds right
  and misclassifies **1,391 of Unicode 17's own 1,614 RGI emoji ZWJ sequences** — 86% — because the
  characters actually adjacent to the joiner are usually a skin-tone modifier (`Emoji_Modifier`) or
  `U+FE0F` (a variation selector), neither of which is `Extended_Pictographic`. Charsight steps
  outward past that glue first, which brings the misclassification to zero.
- **Local script, not document script.** A zero-width non-joiner between two Arabic-script letters
  is orthographically required — Persian needs it to separate a verb prefix from its stem — and that
  is true whether the document is Persian or an English README quoting one Persian word. Deciding
  from the *document's* dominant script strips a required character out of exactly the mixed case
  that is most common in practice.
- **An invisible character does not get a vote on what script the document is in.** `U+3164 HANGUL
  FILLER` has `Script=Hangul`, so in `userㅤname` the one invisible character is 11% of the document,
  "Hangul" becomes dominant, and the finding excuses itself as a plausible Korean jamo filler.

**`Default_Ignorable_Code_Point` is not the list to clean from.** It is the obvious choice and it is
wrong in both directions. About half of it is essential to some language, so removing it corrupts
Persian, Indic, Korean, Mongolian and Japanese text and visibly breaks emoji for everybody. And it
explicitly *subtracts* `White_Space`, which excludes the entire family of unusual spaces — the
single commonest cause of the symptom people actually arrive with. Charsight carries the property as
an *attribute* of a finding and builds its candidate set explicitly.

**The artefacts cannot be turned against their reader.** Every quoted payload goes through one
rendering path that replaces each invisible or reordering code point with a visible token *before*
it reaches a DOM or a file. HTML-escaping is the obvious protection and it is the wrong threat
model: it stops `<` and `&` and does nothing at all to `U+202E`, so a report quoting a bidi payload
verbatim would reorder its own prose in the reader's browser — produced by the one tool that knows
better. The lossless form of a payload is the hex dump printed beside it.

**It verifies its own work.** Before the download is offered, charsight re-decodes the cleaned bytes
and compares the resulting code-point sequence against what the policy predicted. This is not
ceremony: charsight promises to pass ill-formed bytes through untouched, so deleting a well-formed
span that happens to sit *between* two ill-formed fragments can join them into a brand-new valid
character that was in neither the input nor any finding — without altering a single byte. If the
check fails, the download is refused with the reason.

## what it will not do

**Charsight cannot tell you who or what wrote a piece of text, and it will never guess.**
Non-breaking spaces, narrow no-break spaces, curly quotes, em dashes and soft hyphens come from word
processors, keyboard layouts, publishing systems, content management systems and ordinary typing in
languages other than English. Counting them proves nothing about a person, and the false positives
land hardest on people writing English as a second language.

That is not a disclaimer bolted on at the end, it is enforced by the build: `tests/honesty.test.ts`
walks every user-facing string in `src/copy.ts`, every category description, the note shipped beside
the artefacts, and every finding produced by a real scan, and fails on any claim about authorship.
Exactly one constant is exempt, by name — the paragraph whose job is to state the limit.

It also shapes the data model. Findings are grouped by **consequence**, not by threat: *carries a
message* / *changes what you see* / *breaks your tools* / *looks like something else* / *formatting*.
That gives a French narrow space somewhere to live that carries no accusation. In `findings.csv`
that column is a word, never a number, specifically so it cannot be sorted into a ranking in which
typography sits two rows below a smuggled instruction on one shared scale of suspicion.

## browser APIs used

- **First-party UTF-8 / UTF-16 decoder** — code points with exact byte spans, strict per RFC 3629;
  overlong forms, surrogates and anything above `U+10FFFF` are reported as invalid bytes rather than
  decoded
- **Web Worker (module)** — decoding, classification, the bidi pairing stack and the homoglyph pass,
  off the main thread. The bytes are *copied* rather than transferred, because the main thread owns
  the original bytes and the byte-exactness guarantee depends on it still having them
- **`Intl.Segmenter`** (grapheme granularity) — so the reveal pane never splices a marker into the
  middle of a cluster; an emoji sequence stays one emoji and a Persian word keeps its joins
- **`DOMParser`** — text hidden by CSS in a saved web page, from same-document rules only, parsed as
  text so an untrusted stylesheet can never reach a real CSSOM or this page's own interface
- **pdf.js 6** `getOperatorList()` — invisible text in a PDF, rebuilt from `showText` glyph arrays.
  `getTextContent()` cannot be used: it deletes every `\p{Cf}` character — every zero-width, every
  bidi control, the whole tag block — and flattens NBSP to a space, in *both* normalisation modes
- **`fflate`** — one zip per run, because Safari silently suppresses every programmatic download
  after the first in a single gesture
- **Web Share (level 2), Clipboard, `localStorage`** (theme and profile name only — never a finding,
  a file name or a code point)
- **Service Worker** (vite-plugin-pwa) — installable, and genuinely offline: the Unicode tables are
  compiled into the bundle rather than fetched

## security / privacy model

**Protected**

- Your files, your folder and anything you paste are read in the tab and never uploaded
- While it is working, charsight makes **no network request at all** — the character tables are
  compiled into the page at build time, so a scan cannot leak even the fact that you ran one
- Nothing you scan is written to disk. No file name, no path, no code point, no count
- The report and the findings file are safe to forward: every hidden character in them is rewritten
  as a visible token, so a payload cannot ride along invisibly into whatever opens them next

**Not protected**

- GitHub Pages serves the page, so GitHub sees your IP and that you visited
- Charsight is not an antivirus and not a sandbox — it reports characters, it does not judge what a
  file will do
- A clean result means nothing matched the rules in this build. It is not a statement that a file is
  safe

**Trust model**

- The static bundle served by GitHub Pages and the TLS connection to it
- A Cloudflare Web Analytics beacon records anonymous page views — no cookies, no fingerprinting, no
  cross-site tracking; your files are never sent to it
- Feedback you choose to send goes to feedback.benrichardson.dev; nothing is sent unless you open
  the form and press Send
- The Unicode Character Database and UTS #39 data, compiled in at build time

## stack

- Vite 7 + vanilla TypeScript
- `pdfjs-dist` 6 (PDF read path), `fflate` (the artefact zip) — that is the entire runtime dependency
  list
- Unicode 17.0.0 tables, generated locally by `npm run data` and committed
- Vitest, 258 tests
- GitHub Pages, deployed by GitHub Actions

No cookies, no fingerprinting, no third-party fonts.

## local development

```bash
npm install
npm run dev      # vite dev server on :5173
npm test         # 258 tests
npm run build    # produce dist/
npm run preview  # serve dist/ locally
npm run data     # regenerate the Unicode tables (the only script that touches the network)
npm run samples  # regenerate public/samples/poisoned-readme.md
npm run notices  # regenerate THIRD-PARTY-NOTICES.md from the licence files on disk
```

`npm run data` is deliberately not run by CI and its output is committed. A build that downloaded a
table would make the offline promise depend on unicode.org being reachable, and it would turn a
Unicode version bump into an invisible data change rather than a reviewable diff.

## deploying

A push to `main` triggers `.github/workflows/deploy.yml`, which runs the tests, builds, and deploys
`dist/` to GitHub Pages. The custom domain is set via `public/CNAME` — point a `CNAME` record for
`charsight.benrichardson.dev` at `ben-gy.github.io`.

## license

[GNU Affero General Public License v3.0 or later](./LICENSE), with an attribution requirement added
under section 7(b) — see [ADDITIONAL-TERMS.md](./ADDITIONAL-TERMS.md).

In short: you may run, modify, redistribute and even sell this, but if you distribute it — or run a
modified version where other people can reach it — you have to publish your source under the same
licence and keep the attribution. A separate commercial licence without those obligations is
available on request: <hi@ben.gy>.

Third-party components keep their own licences — see
[THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md). The Unicode data is used under the Unicode
licence; Unicode and the Unicode Logo are registered trademarks of Unicode, Inc.
