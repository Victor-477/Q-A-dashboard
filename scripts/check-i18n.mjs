#!/usr/bin/env node
/**
 * Checks that every user-facing string exists in all seven languages.
 *
 * There are two independent translation systems in this project, and that is
 * the whole reason this script exists (trap 4): `src/i18n/translations.ts` for
 * the React app and `TRANSLATIONS` in `electron/dashboard.js` for the panel.
 * TypeScript already fails the build when a locale in the first one is missing
 * a key, but nothing at all guards the second: the panel is plain JavaScript,
 * so a key added to `en` and forgotten in `ja` ships silently and the panel
 * renders the raw key to a teacher.
 *
 * The two systems do NOT share a key namespace on purpose — the panel names
 * things the web app has no concept of (`sidebar.*`, `service.*`) and vice
 * versa. So the rule enforced here is completeness *within* each system, with
 * the overlap between them reported for information rather than demanded.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const LOCALES = ["en", "pt", "es", "de", "ja", "zh-Hans", "zh-Hant"];

/**
 * The React file names its locale blocks with JavaScript identifiers, so the
 * two Chinese variants cannot be called `zh-Hans`. This maps a locale to the
 * constant that holds it.
 */
const REACT_BINDINGS = {
  en: "en",
  pt: "pt",
  es: "es",
  de: "de",
  ja: "ja",
  "zh-Hans": "zhHans",
  "zh-Hant": "zhHant"
};

/**
 * Returns the source between a block's opening brace and its matching close.
 *
 * Counting braces rather than matching a closing line keeps this honest when a
 * value itself contains braces. Strings are skipped so a brace inside a
 * translated string cannot throw the count off.
 */
function blockAfter(source, header) {
  const start = source.indexOf(header);
  if (start === -1) {
    return null;
  }

  const open = source.indexOf("{", start + header.length - 1);
  if (open === -1) {
    return null;
  }

  let depth = 0;
  let quote = null;

  for (let i = open; i < source.length; i += 1) {
    const char = source[i];

    if (quote) {
      if (char === "\\") {
        i += 1;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }

    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      continue;
    }

    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(open + 1, i);
      }
    }
  }

  return null;
}

/** Every `'some.key':` appearing at the top level of a block. */
function keysIn(block) {
  const keys = new Set();
  const pattern = /(^|[\s,{])['"]([a-zA-Z0-9_.]+)['"]\s*:/g;
  let match;

  while ((match = pattern.exec(block)) !== null) {
    keys.add(match[2]);
  }

  return keys;
}

function readReact() {
  const source = readFileSync(join(root, "src/i18n/translations.ts"), "utf8");
  const declared = blockAfter(source, "type TranslationKeys = {");

  if (!declared) {
    throw new Error("Could not find the TranslationKeys type in src/i18n/translations.ts");
  }

  const locales = {};
  for (const locale of LOCALES) {
    const binding = REACT_BINDINGS[locale];
    const block = blockAfter(source, `const ${binding}: TranslationKeys = {`);

    if (!block) {
      throw new Error(`Could not find the "${binding}" block in src/i18n/translations.ts`);
    }

    locales[locale] = keysIn(block);
  }

  return { declared: keysIn(declared), locales };
}

function readPanel() {
  const source = readFileSync(join(root, "electron/dashboard.js"), "utf8");
  const table = blockAfter(source, "const TRANSLATIONS = {");

  if (!table) {
    throw new Error("Could not find TRANSLATIONS in electron/dashboard.js");
  }

  const locales = {};
  for (const locale of LOCALES) {
    // 'zh-Hans' must be quoted in the source; en and pt need not be.
    const block =
      blockAfter(table, `'${locale}': {`) ??
      blockAfter(table, `"${locale}": {`) ??
      blockAfter(table, `${locale}: {`);

    if (!block) {
      throw new Error(`Could not find the "${locale}" block in electron/dashboard.js`);
    }

    locales[locale] = keysIn(block);
  }

  return { locales };
}

const problems = [];
const notes = [];

/**
 * Compares every locale against a reference set of keys.
 *
 * `en` is the reference for the panel because it is the first block and the one
 * a new key is written into first; the React app has a declared type, which is
 * a stronger reference because it is also what the compiler enforces.
 */
function compare(system, reference, referenceName, locales) {
  for (const locale of LOCALES) {
    const keys = locales[locale];

    const missing = [...reference].filter(key => !keys.has(key));
    const extra = [...keys].filter(key => !reference.has(key));

    for (const key of missing) {
      problems.push(`${system}: ${locale} is missing "${key}" (declared in ${referenceName})`);
    }
    for (const key of extra) {
      problems.push(`${system}: ${locale} has "${key}", which is not in ${referenceName}`);
    }
  }
}

const react = readReact();
const panel = readPanel();

compare("react", react.declared, "the TranslationKeys type", react.locales);
compare("panel", panel.locales.en, "the en block", panel.locales);

// Reported, never enforced: the systems describe different screens, so an
// uneven split is expected. It is printed because a key that exists in both
// and drifts apart in wording is worth seeing.
const shared = [...react.declared].filter(key => panel.locales.en.has(key));

notes.push(`react: ${react.declared.size} keys x ${LOCALES.length} languages`);
notes.push(`panel: ${panel.locales.en.size} keys x ${LOCALES.length} languages`);
notes.push(`shared key names: ${shared.length}${shared.length ? ` (${shared.join(", ")})` : ""}`);

for (const note of notes) {
  console.log(`  ${note}`);
}

if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):\n`);
  for (const problem of problems) {
    console.error(`  ${problem}`);
  }
  console.error("");
  process.exit(1);
}

console.log("\n  Every key is present in all seven languages, in both systems.");
