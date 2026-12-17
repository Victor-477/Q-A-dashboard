/**
 * Server-side translation.
 *
 * The browser used to call translate.googleapis.com with client=gtx — an
 * undocumented endpoint with no support contract, which also meant every
 * student's device shipped the class's questions to Google, and thirty devices
 * hammered it independently.
 *
 * This replaces that with an explicitly configured provider, called once by the
 * server and cached. With nothing configured, translation is simply off and the
 * text is shown exactly as it was written — the private, dependency-free
 * default.
 *
 * The expected provider is the LibreTranslate API (self-hostable), or anything
 * exposing the same contract:
 *
 *   POST {QA_TRANSLATE_URL}/translate
 *   { "q": "...", "source": "auto", "target": "pt", "format": "text" }
 *   -> { "translatedText": "..." }
 *
 * MyMemory is understood as well, because a school that cannot run a
 * container needs somewhere to point this. It is recognised by its address
 * and spoken to in its own protocol; everything else here -- the cache, the
 * cooldown, the fallback chain, degrading to the original text -- is the
 * same whichever kind answers.
 */

const TIMEOUT_MS = 8000;
const MAX_CACHE_ENTRIES = 5000;

/**
 * How long a provider is left alone after it fails.
 *
 * Long enough that a container restarting is not retried on every question,
 * short enough that a class does not finish before the provider is tried
 * again.
 */
const COOLDOWN_MS = 60_000;

/**
 * App locale -> the code the translation provider knows.
 *
 * The board uses the correct BCP-47 tags. A current LibreTranslate answers to
 * those as well as to its own older `zh` / `zt`, but an older one only knows
 * `zh` / `zt` — so the older form is what gets sent, since both accept it.
 * Checked against a running provider, not assumed.
 */
const PROVIDER_LOCALES: Record<string, string> = {
  "zh-Hans": "zh",
  "zh-Hant": "zt"
};

/** The same two, as MyMemory spells them. */
const MYMEMORY_LOCALES: Record<string, string> = {
  "zh-Hans": "zh-CN",
  "zh-Hant": "zh-TW"
};

/**
 * MyMemory takes 500 bytes per request, and an answer here may be a
 * thousand characters -- in Portuguese, where an accent costs two bytes
 * each. Long text is sent in pieces cut at sentence ends.
 */
const MYMEMORY_MAX_BYTES = 480;

type ProviderKind = "libretranslate" | "mymemory";

interface Provider {
  url: string;
  apiKey: string;
  kind: ProviderKind;
  /** Epoch ms until which this provider is skipped on the first pass. */
  failedUntil: number;
  lastError: string | null;
}

/**
 * Which protocol an address speaks.
 *
 * Inferred from the host, so pointing QA_TRANSLATE_URL at MyMemory is all a
 * teacher has to do. QA_TRANSLATE_KIND overrides it for a mirror or a proxy
 * sitting on an address that does not say what it is.
 */
function kindFor(url: string, override: string | undefined): ProviderKind {
  const explicit = override?.trim().toLowerCase();
  if (explicit === "mymemory" || explicit === "libretranslate") {
    return explicit;
  }
  return /(^|\.)mymemory\./i.test(hostOf(url)) ? "mymemory" : "libretranslate";
}

function makeProvider(url: string, apiKey: string, kindOverride?: string): Provider | null {
  const trimmed = url.trim().replace(/\/+$/, "");
  return trimmed
    ? {
        url: trimmed,
        apiKey: apiKey.trim(),
        kind: kindFor(trimmed, kindOverride),
        failedUntil: 0,
        lastError: null
      }
    : null;
}

/**
 * The providers to try, in order.
 *
 * A single self-hosted container is one process on one machine: it restarts,
 * it runs out of memory while loading a model, it is still downloading. When
 * it is, the board used to fall back to showing every question untranslated
 * for the rest of the class. A second address — another container, a machine
 * on the network, a public instance — is tried before giving up.
 */
const providers: Provider[] = [
  makeProvider(
    process.env.QA_TRANSLATE_URL ?? "",
    process.env.QA_TRANSLATE_API_KEY ?? "",
    process.env.QA_TRANSLATE_KIND
  ),
  makeProvider(
    process.env.QA_TRANSLATE_FALLBACK_URL ?? "",
    process.env.QA_TRANSLATE_FALLBACK_API_KEY ?? process.env.QA_TRANSLATE_API_KEY ?? "",
    process.env.QA_TRANSLATE_FALLBACK_KIND
  )
].filter((provider): provider is Provider => provider !== null);

/** Keyed by `${locale}::${text}`; bounded so a long session cannot leak memory. */
const cache = new Map<string, string>();

export function isTranslationEnabled() {
  return providers.length > 0;
}

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function translationProviderHost() {
  return providers.length > 0 ? hostOf(providers[0].url) : null;
}

/** What the panel shows: every provider and whether it is currently trusted. */
export function translationProviderStatus() {
  const now = Date.now();
  return providers.map((provider, index) => ({
    host: hostOf(provider.url),
    role: index === 0 ? "primary" : "fallback",
    kind: provider.kind,
    healthy: provider.failedUntil <= now,
    retryInSeconds: provider.failedUntil > now ? Math.ceil((provider.failedUntil - now) / 1000) : 0,
    lastError: provider.lastError
  }));
}

function cacheGet(key: string) {
  const hit = cache.get(key);
  if (hit !== undefined) {
    // Refresh recency so the eviction below drops genuinely cold entries.
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

function cacheSet(key: string, value: string) {
  cache.set(key, value);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * Translates one string. Returns the original text on any failure, so a
 * provider being down degrades to untranslated content rather than an error.
 */
/**
 * Cuts text into pieces MyMemory will accept, at sentence ends.
 *
 * Sentence ends first, because a translator given half a sentence returns
 * half a thought. Only when a single sentence is itself too long does this
 * fall back to word boundaries, and only then to a hard cut.
 */
export function splitForMyMemory(text: string, maxBytes = MYMEMORY_MAX_BYTES): string[] {
  const size = (value: string) => Buffer.byteLength(value, "utf8");
  if (size(text) <= maxBytes) {
    return [text];
  }

  // Delimiters stay attached to the sentence they close.
  const sentences = text.match(/[^.!?\n]+[.!?\n]*\s*/g) ?? [text];
  const chunks: string[] = [];
  let current = "";

  const pushOversized = (piece: string) => {
    let rest = piece;
    while (size(rest) > maxBytes) {
      // Walk back to the last space that still fits, so words stay whole.
      let cut = rest.length;
      while (cut > 1 && size(rest.slice(0, cut)) > maxBytes) {
        cut -= 1;
      }
      const space = rest.lastIndexOf(" ", cut);
      const at = space > maxBytes / 4 ? space : cut;
      chunks.push(rest.slice(0, at).trim());
      rest = rest.slice(at);
    }
    current = rest;
  };

  for (const sentence of sentences) {
    if (size(sentence) > maxBytes) {
      if (current.trim()) chunks.push(current.trim());
      current = "";
      pushOversized(sentence);
    } else if (size(current + sentence) > maxBytes) {
      if (current.trim()) chunks.push(current.trim());
      current = sentence;
    } else {
      current += sentence;
    }
  }

  if (current.trim()) chunks.push(current.trim());
  return chunks.filter((chunk) => chunk.length > 0);
}

/**
 * MyMemory answers 200 with the refusal in the body.
 *
 * A used-up daily quota, an unsupported pair, an invalid email: all arrive
 * as a normal response whose translated text is an English shout. Treating
 * those as a translation would put "MYMEMORY WARNING: YOU USED ALL
 * AVAILABLE FREE TRANSLATIONS FOR TODAY" on the board in front of a class,
 * so they are read as the failures they are and the chain moves on.
 */
function myMemoryRefusal(status: unknown, translated: string): string | null {
  const code = typeof status === "number" ? status : Number(status);
  if (Number.isFinite(code) && code !== 200) {
    return `answered ${code}`;
  }
  if (/^\s*(MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID|'\w+' IS AN INVALID)/i.test(translated)) {
    return translated.slice(0, 120);
  }
  return null;
}

/**
 * One MyMemory request. GET with the text in the query string, which is
 * their API, so the pieces are kept small for that reason too.
 *
 * `de` is the contact address MyMemory asks anonymous callers for; with one
 * the free allowance is ten times larger. It is only ever the address the
 * person running the server put in QA_TRANSLATE_EMAIL -- never a student's,
 * never a teacher's, and nothing else about anyone is sent.
 */
async function askMyMemoryOnce(provider: Provider, text: string, target: string, source: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const query = new URLSearchParams({
      q: text,
      langpair: `${source}|${MYMEMORY_LOCALES[target] ?? target}`
    });
    const email = process.env.QA_TRANSLATE_EMAIL?.trim();
    if (email) query.set("de", email);
    if (provider.apiKey) query.set("key", provider.apiKey);

    const response = await fetch(`${provider.url}/get?${query}`, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`responded ${response.status}`);
    }

    const payload = (await response.json()) as {
      responseData?: { translatedText?: unknown };
      responseStatus?: unknown;
    };
    const translated =
      typeof payload.responseData?.translatedText === "string" ? payload.responseData.translatedText : null;

    if (!translated) {
      throw new Error("returned no translatedText");
    }

    const refusal = myMemoryRefusal(payload.responseStatus, translated);
    if (refusal) {
      throw new Error(refusal);
    }

    return translated;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * MyMemory has no "auto": every request must name the language the text is
 * in. QA_TRANSLATE_SOURCE says which, defaulting to Portuguese because that
 * is the language this board is taught in. A question typed in another
 * language still translates -- MyMemory matches on the text, not on the
 * label -- it just does so less well, which is the price of a provider that
 * needs no container and no account.
 */
async function askMyMemory(provider: Provider, text: string, target: string) {
  const source = process.env.QA_TRANSLATE_SOURCE?.trim() || "pt";
  if ((MYMEMORY_LOCALES[target] ?? target).toLowerCase() === source.toLowerCase()) {
    return text;
  }

  const chunks = splitForMyMemory(text);
  const parts: string[] = [];
  for (const chunk of chunks) {
    parts.push(await askMyMemoryOnce(provider, chunk, target, source));
  }
  return parts.join(" ").trim();
}

/** One attempt against one provider. Throws so the caller can try the next. */
async function askProvider(provider: Provider, text: string, target: string) {
  if (provider.kind === "mymemory") {
    return askMyMemory(provider, text, target);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(`${provider.url}/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        q: text,
        source: "auto",
        target: PROVIDER_LOCALES[target] ?? target,
        format: "text",
        ...(provider.apiKey ? { api_key: provider.apiKey } : {})
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`responded ${response.status}`);
    }

    const payload = (await response.json()) as { translatedText?: unknown };
    const translated = typeof payload.translatedText === "string" ? payload.translatedText : null;

    if (!translated) {
      throw new Error("returned no translatedText");
    }
    return translated;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Translates one string, moving down the chain when a provider fails.
 *
 * Two passes. The first skips providers in cooldown, so a container that is
 * down is not dialled on every question. If that finds nobody — every provider
 * is in cooldown — the second pass tries them anyway rather than leaving
 * translation off for the rest of the cooldown when the service has already
 * come back.
 *
 * Returns the original text if the whole chain is unreachable, so a provider
 * being down degrades to untranslated content rather than an error.
 */
export async function translateText(text: string, targetLocale: string): Promise<string> {
  if (!isTranslationEnabled() || !text || !text.trim()) {
    return text;
  }

  const target = (targetLocale || "en").trim();
  const key = `${target}::${text}`;

  const cached = cacheGet(key);
  if (cached !== undefined) {
    return cached;
  }

  for (const pass of [0, 1]) {
    const now = Date.now();
    for (const provider of providers) {
      if (pass === 0 && provider.failedUntil > now) {
        continue;
      }
      try {
        const translated = await askProvider(provider, text, target);
        if (provider.failedUntil > 0) {
          console.log(`[translate] ${hostOf(provider.url)} is answering again.`);
        }
        provider.failedUntil = 0;
        provider.lastError = null;
        cacheSet(key, translated);
        return translated;
      } catch (error) {
        const message = (error as Error).message;
        // Only announce the change of source once per outage, not per question.
        if (provider.failedUntil <= now) {
          console.warn(
            `[translate] ${hostOf(provider.url)} ${message}; ` +
              `holding it back for ${COOLDOWN_MS / 1000}s and trying the next source.`
          );
        }
        provider.failedUntil = Date.now() + COOLDOWN_MS;
        provider.lastError = message;
      }
    }
  }

  console.warn("[translate] No translation source answered; showing the original text.");
  return text;
}

/** Translates a batch, preserving order. Failures fall back per item. */
export async function translateBatch(texts: string[], targetLocale: string): Promise<string[]> {
  if (!isTranslationEnabled()) {
    return texts;
  }
  return Promise.all(texts.map(text => translateText(text, targetLocale)));
}
