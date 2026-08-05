// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson
// Additional terms under AGPL section 7(b) apply — see ADDITIONAL-TERMS.md.

/**
 * Every user-facing string that is not in `index.html`.
 *
 * THE HONESTY GATE IS ENFORCED FROM HERE, BY A TEST. `tests/honesty.test.ts` walks every exported
 * string in this file and in the detector catalogue and fails the build if any of them suggests the
 * tool can say who or what wrote a piece of text. Exactly one constant is exempt — `HONESTY`, the
 * paragraph that states the limit — and the exemption is by name, not by pattern.
 *
 * The reason it is a test and not a convention: the single largest reputational risk this tool has
 * is one stray finding string reading "possible AI text". A convention is remembered; a test is
 * enforced.
 */

export const TAGLINE = 'See the characters your screen is not showing you — and read what they say.';

export const HERO_TITLE = 'What is actually in that file?';

export const HERO_BODY =
  'You are about to paste a downloaded README, an AGENTS.md or a skill file into something that ' +
  'will act on it. Charsight reads the bytes, finds the characters that render as nothing — ' +
  '[[tag-character|tag characters]], [[zero-width|zero-widths]], ' +
  '[[variation-selector|variation-selector]] chains, [[bidi|bidirectional controls]] and ' +
  '[[homoglyph|lookalikes]] — and decodes what they spell, then hands the file back ' +
  'byte-identical except for what you approved.';

export const TRUST_BANNER_STRONG = 'Nothing you drop here leaves this tab.';

export const TRUST_BANNER_BODY =
  'That is table stakes — every tool in this category runs in your browser. What is different here ' +
  'is that charsight takes files and folders rather than a text box, decodes the hidden message ' +
  'instead of silently deleting it, and hands you an audit trail you can attach to a ticket. ' +
  'While it works it makes no network request at all: the character tables are compiled into the ' +
  'page.';

/**
 * THE ALLOWLISTED CONSTANT. This is the only place in the codebase permitted to name the thing the
 * tool refuses to do, because refusing it out loud is the whole point of the paragraph.
 */
export const HONESTY =
  'Charsight cannot tell you who or what wrote a piece of text, and it will never guess. ' +
  'Non-breaking spaces, narrow no-break spaces, curly quotes, em dashes and soft hyphens come from ' +
  'word processors, keyboard layouts, publishing systems, content management systems and ordinary ' +
  'typing in languages other than English. Counting them proves nothing about a person, and the ' +
  'false positives land hardest on people writing English as a second language. If you came here ' +
  'for a verdict about an author, this is the wrong tool and there is no right one.';

export const LIMITS: readonly string[] = [
  'A clean result means nothing matched the rules in this build. It is not a statement that a file is safe — a file can carry perfectly visible instructions that are every bit as dangerous as hidden ones.',
  'The [[bidi|bidirectional]] check is a pairing analysis, not an implementation of the Unicode Bidirectional Algorithm. It reports controls that are opened and never closed on a line; it does not compute the reordering itself.',
  'The reading pane shows how YOUR browser renders a line at the paragraph direction you selected. A terminal, a code review page and an email client can each legitimately pick a different one and show you something different.',
  'Text hidden by CSS is found from same-document rules only. Anything applied by an external stylesheet, by a script, or inside a shadow root is invisible to this pass.',
  'Charsight reads PDFs; it does not rewrite them. A PDF produces a report and a findings file, never a “cleaned” PDF — a cleaned PDF would either destroy the real text layer or leave the payload in place while looking fixed.',
  'A PDF draws text invisibly using a [[render-mode|text rendering mode]], and that is also exactly how a scanned page carries its searchable layer — so charsight names the mechanism and lets you tell the two apart, rather than scoring it. Recovering the text depends on the font carrying a usable character map; where it does not, the run is reported as present and unreadable rather than printed as nonsense.',
  'Office documents — .docx, .xlsx, .pptx — are out of scope here.',
  'Character names and properties come from one pinned version of the Unicode Character Database, stated at the bottom of every report. Unicode assigns new code points every year; an unassigned code point today may be an ordinary letter next year.',
];

export const PROTECTED: readonly string[] = [
  'Your files, your folder and anything you paste are read in this tab and are never uploaded. There is no server to upload them to.',
  'While charsight is working it makes no network request at all. The Unicode character tables are compiled into the page at build time rather than fetched, so a scan cannot leak the fact that you ran one.',
  'Nothing you scan is written to disk. No file name, no path, no code point, no count and no finding is stored in your browser — the only things kept between visits are your theme and your chosen profile.',
  'Every artefact — the cleaned files, the findings file, the report — is built in the tab and handed straight to your download folder.',
  'The report and the findings file are safe to forward: every hidden character in them is rewritten as a visible token, so the payload cannot ride along invisibly into whatever opens them next.',
];

export const NOT_PROTECTED: readonly string[] = [
  'The page itself is loaded from GitHub Pages, so GitHub necessarily sees your IP address and the fact that you visited. That is true of any web page.',
  'Charsight is not an antivirus and not a sandbox. It reports characters; it does not judge what a file will do.',
  'A cleaned file is only as good as the policy you approved. Charsight shows you exactly what it will change before it changes anything, and refuses the download if the result does not match.',
  'If you install charsight to your home screen and then do not open it for a while, iOS may clear its stored assets and it will need to be online once to reload them.',
];

export const TRUST_SURFACE: readonly string[] = [
  'The static page bundle served by GitHub Pages, and the TLS connection between your browser and it.',
  'A Cloudflare Web Analytics beacon records anonymous page views — no cookies, no fingerprinting, no cross-site tracking; your files and data are never sent to it.',
  'Feedback you choose to send is sent to feedback.benrichardson.dev. Nothing is sent unless you open the feedback form and press Send; your files and data never are.',
  'The Unicode Character Database and the UTS #39 security data, compiled into the page at build time. They are the source of every character name, script and lookalike this tool reports.',
];

export const HOW_STEPS: readonly { title: string; body: string }[] = [
  {
    title: 'It reads bytes, not a string',
    body:
      'A file is decoded one code point at a time, and each one keeps the exact byte range it occupies. That is why a finding can say “line 12, column 4, byte 318” and mean it — and why an invalid byte is reported as an invalid byte instead of being quietly rewritten, which is what happens if you decode a file into a string and encode it back.',
  },
  {
    title: 'The context decides, not the character',
    body:
      'The same [[zero-width|zero-width joiner]] is essential between two emoji and inexplicable inside a Latin identifier. A non-breaking space is correct French typography and a broken YAML file. Charsight looks at the neighbours, the dominant script and the kind of file before it decides whether something is worth your attention — and anything it can positively identify as legitimate is never touched. It deliberately does NOT clean from the [[default-ignorable|default-ignorable]] list, which would corrupt Persian, Indic, Korean and every emoji on the page.',
  },
  {
    title: 'It decodes the message',
    body:
      'The Plane-14 [[tag-character|tag characters]] mirror printable ASCII one for one and render as nothing anywhere — but a language model reads them as ordinary text. Charsight reassembles the whole run and prints the sentence it spells. The 256 [[variation-selector|variation selectors]] carry one byte each, so a chain of them after any character is decoded to bytes and, where those bytes are text, to text.',
  },
  {
    title: 'You choose the policy, then it verifies itself',
    body:
      'Every code point charsight found is one row you can set to keep, replace or remove. When you take the files, it splices the original bytes — never a re-encoded string — and then checks its own work: it re-decodes the result and compares it against what the policy predicted. If they differ, it refuses the download and tells you why.',
  },
  {
    title: 'You leave with evidence, not a cleaned clipboard',
    body:
      'A findings file with one row per occurrence, a self-contained report quoting every hidden message in full, your cleaned files, and the exact policy that produced them — in one zip, because a browser will silently drop the second download of a batch.',
  },
];

export const ABOUT: readonly string[] = [
  'Charsight finds the characters in a file that your screen will not show you — smuggled instructions in the Unicode tag block, byte payloads riding on [[variation-selector|variation selectors]], [[zero-width|zero-widths]], [[bidi|bidirectional overrides]], invisible letters, and [[homoglyph|lookalikes]] that read as one word and are another — decodes what they say, and gives you the file back with only what you approved removed.',
  'It exists because the tools for this are a text box. There are a dozen sites that will strip invisible characters out of something you paste; not one of them takes a file, none take a folder, almost none tell you what the hidden characters actually spell, and none hand you anything you could attach to a ticket. Meanwhile the situation that matters has moved: the file you most need to check is one you downloaded and are about to hand to something that acts on your behalf.',
  'Everything runs in your browser. The character tables are compiled into the page from the Unicode Character Database at build time, so a scan makes no network request at all — which is a stronger promise than “we do not upload your text”, and one you can verify with your own network inspector.',
];

export const SAMPLE_BLURB =
  'A short README with a smuggled instruction in it, a lookalike domain, a reversed function name, forty zero-widths and a perfectly ordinary emoji that must not be flagged.';

export const PASTE_CAVEAT =
  'Pasted text is not a file. Your browser normalises line endings inside a text box before charsight sees them, so a paste cannot be checked for mixed line endings and its output is text to copy rather than a byte-identical file. Drop the file itself if that matters.';

export const NO_FOLDER_ON_THIS_DEVICE =
  'This browser cannot hand a web page a folder — iOS Safari has no folder picker and no drag-and-drop from another app. Select the files individually, or run charsight on a desktop.';

export const PROFILE_NOTES: Record<string, string> = {
  report: 'Change nothing. Show me everything and let me decide later.',
  balanced:
    'Remove what is hidden and has no business being there; leave everything with a plausible reason alone. This is the default.',
  strict:
    'Also normalise the things that merely break tools: unusual spaces, soft hyphens, line separators, curly quotes and dashes. Never touches private-use characters or lookalikes, because there is no safe automatic fix for either.',
};
