import { Question } from "./db";

export interface SummaryCluster {
  /** The words the questions in this group have in common. */
  label: string;
  /** Distinct topic numbers the group spans. */
  topics: string[];
  size: number;
  pending: number;
  votes: number;
  questions: { id: string; topicNumber: string; studentName: string; text: string; answered: boolean }[];
}

export interface SummaryResult {
  /** "local" always; "ai" when a provider added prose on top. */
  source: "local" | "ai";
  generatedAt: string;
  clusters: SummaryCluster[];
  totals: { questions: number; groups: number; pending: number };
  /** Prose from the configured provider, when there is one and it answered. */
  text?: string;
  /** Why the provider's text is missing. Never shown as an error. */
  aiNote?: string;
}

/**
 * Words carrying no signal about what a question is about.
 *
 * Portuguese first because that is what this board is used in, then English
 * and Spanish, because a class can be in any of the seven languages the
 * interface speaks and a stopword left in only pulls unrelated questions
 * together. Nothing here is grammar: it is a list of words that appear in
 * every question regardless of subject.
 */
const STOPWORDS = new Set([
  // Portuguese
  "para","como","porque","por","que","qual","quais","quando","onde","sobre","uma","uns","umas","dos","das",
  "com","sem","mais","menos","pode","posso","podemos","deve","devo","fazer","faz","isso","esse","essa","este",
  "esta","isto","aquele","aquela","nao","sim","tem","ter","tenho","temos","foi","sao","seria","sera","entre",
  "ainda","entao","muito","muita","pouco","alguma","algum","professor","professora","duvida","duvidas",
  "pergunta","perguntas","aula","prova","exercicio","exercicios","gostaria","saber","entendi","entender",
  // English
  "the","and","for","with","what","when","where","which","how","why","does","did","can","could","should",
  "would","about","this","that","these","those","from","into","have","has","are","was","were","been","your",
  "you","not","but","question","questions","teacher","class","test","exam","understand",
  // Spanish
  "para","como","porque","cual","cuando","donde","sobre","una","unos","unas","los","las","con","sin","mas",
  "puedo","podemos","debe","hacer","esto","esta","este","esos","entre","todavia","entonces","mucho","poco",
  "profesor","profesora","duda","dudas","pregunta","preguntas","clase","examen","entiendo","entender"
]);

/**
 * Words of a question, in the form two questions can be compared in.
 *
 * Accents are stripped because a student typing "formula" and one typing
 * "fórmula" asked about the same thing, and on a phone keyboard which one
 * you get is luck. Short words go too: under four letters almost nothing
 * carries a subject, and "de"/"of" in common would match everything to
 * everything.
 */
export function keywordsOf(text: string): Set<string> {
  const normalized = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s.]/g, " ");

  const words = normalized
    .split(/\s+/)
    .map((word) => word.replace(/^\.+|\.+$/g, ""))
    .filter((word) => word.length >= 4 && !STOPWORDS.has(word));

  return new Set(words);
}

/** How much two questions have in common: shared words over total words. */
export function similarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }
  let shared = 0;
  for (const word of a) {
    if (b.has(word)) shared += 1;
  }
  return shared / (a.size + b.size - shared);
}

/** The words that actually define a group, most common first. */
function labelFor(entries: { words: Set<string> }[], fallback: string): string {
  const frequency = new Map<string, number>();
  for (const entry of entries) {
    for (const word of entry.words) {
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
    }
  }

  const ranked = [...frequency.entries()]
    .filter(([, count]) => count > 1 || entries.length === 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 4)
    .map(([word]) => word);

  return ranked.length > 0 ? ranked.join(", ") : fallback;
}

const SIMILAR_ENOUGH = 0.28;

/**
 * Groups a board's questions by what they are about, on this machine.
 *
 * Thirty students asking the same thing in thirty wordings is the normal
 * shape of a board, and reading it back takes as long as the lesson did.
 * Grouping is the summary: five groups is five things to address.
 *
 * Word overlap rather than anything cleverer, and deliberately so. It runs
 * in a millisecond, needs no model, no network and no key, and it is wrong
 * in ways a teacher can see at a glance -- every question is listed under
 * its group, so a bad grouping costs a glance, not a wrong answer. A
 * provider can add prose on top; it cannot replace this.
 *
 * Greedy single pass against each group's accumulated words: questions
 * arrive in the order they were asked, and a teacher reading the result
 * recognises that order.
 */
export function clusterQuestions(
  questions: Question[],
  voteCounts: Record<string, number> = {}
): SummaryCluster[] {
  const groups: { words: Set<string>; entries: { question: Question; words: Set<string> }[] }[] = [];

  for (const question of questions) {
    const words = keywordsOf(`${question.topicNumber} ${question.text}`);

    let best: (typeof groups)[number] | null = null;
    let bestScore = SIMILAR_ENOUGH;
    for (const group of groups) {
      const score = similarity(words, group.words);
      if (score >= bestScore) {
        best = group;
        bestScore = score;
      }
    }

    if (best) {
      best.entries.push({ question, words });
      for (const word of words) best.words.add(word);
    } else {
      groups.push({ words: new Set(words), entries: [{ question, words }] });
    }
  }

  return groups
    .map((group) => {
      const topics = [...new Set(group.entries.map((e) => e.question.topicNumber))];
      return {
        label: labelFor(group.entries, topics[0] ?? ""),
        topics,
        size: group.entries.length,
        pending: group.entries.filter((e) => !e.question.answer).length,
        votes: group.entries.reduce((sum, e) => sum + (voteCounts[e.question.id] ?? 0), 0),
        questions: group.entries.map((e) => ({
          id: e.question.id,
          topicNumber: e.question.topicNumber,
          studentName: e.question.studentName,
          text: e.question.text,
          answered: Boolean(e.question.answer)
        }))
      };
    })
    // Biggest groups first: the thing most of the class asked about is the
    // thing worth five minutes of the next lesson.
    .sort((a, b) => b.size - a.size || b.votes - a.votes || b.pending - a.pending);
}

export function buildLocalSummary(
  questions: Question[],
  voteCounts: Record<string, number> = {}
): SummaryResult {
  const clusters = clusterQuestions(questions, voteCounts);
  return {
    source: "local",
    generatedAt: new Date().toISOString(),
    clusters,
    totals: {
      questions: questions.length,
      groups: clusters.length,
      pending: questions.filter((q) => !q.answer).length
    }
  };
}

// ------------------------------------------------------------- the optional AI

export function summaryProviderConfigured() {
  return Boolean(process.env.QA_SUMMARY_URL?.trim());
}

export function summaryProviderHost() {
  const url = process.env.QA_SUMMARY_URL?.trim();
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/**
 * The prompt. Built from the grouping that already happened, not from the
 * raw board: the model is being asked to write up a result, not to find
 * one, which keeps the request small and the answer tied to something the
 * teacher can check line by line.
 *
 * Student names are left out. Nothing a provider receives should be able to
 * say which child asked what.
 */
function promptFor(clusters: SummaryCluster[], locale: string) {
  const lines = clusters.slice(0, 12).map((cluster, index) => {
    const samples = cluster.questions.slice(0, 5).map((q) => `  - (${q.topicNumber}) ${q.text}`);
    return `${index + 1}. [${cluster.size} question(s), ${cluster.pending} unanswered]\n${samples.join("\n")}`;
  });

  return [
    "You are helping a teacher review the questions their class asked today.",
    `Write the answer in ${locale}.`,
    "For each group below, write one sentence naming what the students did not understand.",
    "Then add a short closing line naming the one or two things worth revisiting next lesson.",
    "Be concrete and brief. Do not invent questions that are not listed.",
    "",
    lines.join("\n\n")
  ].join("\n");
}

/**
 * Asks the configured provider to write the grouping up in prose.
 *
 * Off unless QA_SUMMARY_URL is set, and when it is set this never decides
 * anything: the grouping is already done and already complete. A provider
 * that is slow, down, or answering nonsense costs the teacher a sentence of
 * prose, never the summary and never an error on screen.
 *
 * OpenAI's chat-completions shape, because that is what nearly everything
 * self-hosted or otherwise now speaks -- Ollama, llama.cpp, vLLM, LM Studio
 * and the hosted providers alike -- so a teacher can point this at a model
 * on the same machine and nothing leaves the building.
 */
export async function addProviderNarrative(
  summary: SummaryResult,
  locale: string
): Promise<SummaryResult> {
  const url = process.env.QA_SUMMARY_URL?.trim();
  if (!url || summary.clusters.length === 0) {
    return summary;
  }

  const timeoutMs = Number(process.env.QA_SUMMARY_TIMEOUT_MS ?? 20_000) || 20_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const key = process.env.QA_SUMMARY_API_KEY?.trim();
    if (key) {
      headers.Authorization = `Bearer ${key}`;
    }

    const response = await fetch(url, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: process.env.QA_SUMMARY_MODEL?.trim() || "gpt-4o-mini",
        temperature: 0.2,
        messages: [{ role: "user", content: promptFor(summary.clusters, locale) }]
      })
    });

    if (!response.ok) {
      return { ...summary, aiNote: `provider answered ${response.status}` };
    }

    const data: any = await response.json();
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) {
      return { ...summary, aiNote: "provider answered with no text" };
    }

    return { ...summary, source: "ai", text: text.trim() };
  } catch (error) {
    const reason = error instanceof Error && error.name === "AbortError" ? "provider timed out" : "provider unreachable";
    return { ...summary, aiNote: reason };
  } finally {
    clearTimeout(timer);
  }
}
