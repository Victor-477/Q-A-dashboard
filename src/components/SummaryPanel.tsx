import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Layers, Sparkles, Wand2 } from 'lucide-react';
import { withRoomHeaders } from '../lib/room';
import { useI18n } from '../i18n/I18nContext';

interface SummaryCluster {
  label: string;
  topics: string[];
  size: number;
  pending: number;
  votes: number;
  questions: { id: string; topicNumber: string; studentName: string; text: string; answered: boolean }[];
}

interface SummaryResult {
  source: 'local' | 'ai';
  generatedAt: string;
  clusters: SummaryCluster[];
  totals: { questions: number; groups: number; pending: number };
  text?: string;
  aiNote?: string;
}

interface SummaryPanelProps {
  teacherToken: string;
  includeArchived: boolean;
}

/**
 * The board, grouped by what it was actually about.
 *
 * Thirty questions in thirty wordings is the normal shape of a board, and
 * reading it back takes as long as the lesson did. Five groups is five
 * things to address.
 *
 * Built on request rather than live: a summary is something a teacher asks
 * for at the end, and rebuilding it on every arriving question would be
 * work nobody can see -- and, with a provider configured, work somebody
 * pays for.
 */
export function SummaryPanel({ teacherToken, includeArchived }: SummaryPanelProps) {
  const { t, locale, formatDate } = useI18n();
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState<SummaryResult | null>(null);
  const [providerConfigured, setProviderConfigured] = useState(false);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  // Only the stored one, and only once the panel is opened: looking at the
  // summary must never be the thing that builds a new one.
  const loadStored = useCallback(async () => {
    try {
      const res = await fetch('/api/summary', {
        headers: withRoomHeaders({ Authorization: `Bearer ${teacherToken}` })
      });
      if (!res.ok) return;
      const data = await res.json();
      setProviderConfigured(Boolean(data.providerConfigured));
      if (data.summary) setSummary(data.summary);
    } catch {
      /* The build button still works; there was simply nothing stored. */
    }
  }, [teacherToken]);

  useEffect(() => {
    if (open) void loadStored();
  }, [open, loadStored]);

  const build = async () => {
    setBuilding(true);
    setError(null);
    try {
      const res = await fetch(`/api/summary${includeArchived ? '?all=1' : ''}`, {
        method: 'POST',
        headers: withRoomHeaders({ 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` }),
        body: JSON.stringify({ locale })
      });
      if (!res.ok) throw new Error(`Summary failed (${res.status})`);
      const data = await res.json();
      setProviderConfigured(Boolean(data.providerConfigured));
      setSummary(data.summary);
      setExpanded({});
    } catch (err) {
      setError(err instanceof Error ? err.message : t('summary.error'));
    } finally {
      setBuilding(false);
    }
  };

  return (
    <section className="w-full max-w-7xl mx-auto mb-6">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-4 py-3 text-left transition-colors hover:border-indigo-300"
      >
        <span className="flex items-center gap-2">
          <Layers className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
          <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">{t('summary.title')}</span>
          {summary && (
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('summary.subtitle', { groups: summary.totals.groups, questions: summary.totals.questions })}
            </span>
          )}
        </span>
        <ChevronDown className={`h-4 w-4 flex-none text-gray-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="mt-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {summary
                ? t('summary.builtAt', { when: formatDate(summary.generatedAt) })
                : t('summary.never')}
            </p>
            <button
              type="button"
              onClick={() => void build()}
              disabled={building}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Wand2 className={`h-4 w-4 ${building ? 'animate-pulse' : ''}`} />
              {building ? t('summary.building') : t('summary.build')}
            </button>
          </div>

          {error && (
            <p className="mb-3 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm font-medium text-red-700 dark:text-red-300">
              {error}
            </p>
          )}

          {!summary ? (
            <p className="px-2 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
              {t('summary.empty')}
            </p>
          ) : (
            <>
              {summary.text && (
                <div className="mb-4 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-900/20 p-4">
                  <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
                    <Sparkles className="h-3.5 w-3.5" />
                    {t('summary.aiLabel')}
                  </p>
                  <p className="whitespace-pre-wrap text-sm text-indigo-950 dark:text-indigo-100">{summary.text}</p>
                </div>
              )}

              {/* Said plainly, not hidden: the teacher asked for a write-up and
                  is reading the grouping instead, so they should know why. */}
              {providerConfigured && summary.aiNote && (
                <p className="mb-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 px-3 py-2 text-xs text-gray-600 dark:text-gray-400">
                  {t('summary.aiUnavailable', { reason: summary.aiNote })}
                </p>
              )}

              {summary.clusters.length === 0 ? (
                <p className="px-2 py-6 text-center text-sm text-gray-500 dark:text-gray-400">{t('summary.noQuestions')}</p>
              ) : (
                <ul className="space-y-2">
                  {summary.clusters.map((cluster, index) => (
                    <li key={index} className="rounded-xl border border-gray-200 dark:border-gray-700">
                      <button
                        type="button"
                        onClick={() => setExpanded(prev => ({ ...prev, [index]: !prev[index] }))}
                        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                            {cluster.label}
                          </span>
                          <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                            {t('summary.groupLine', {
                              count: cluster.size,
                              pending: cluster.pending,
                              topics: cluster.topics.join(', ')
                            })}
                          </span>
                        </span>
                        <ChevronDown className={`h-4 w-4 flex-none text-gray-500 transition-transform ${expanded[index] ? 'rotate-180' : ''}`} />
                      </button>

                      {/* Every question is listed under its group on purpose.
                          The grouping is a guess; a teacher who can see what
                          went into it can tell at a glance when it guessed
                          wrong, which costs them a glance and nothing else. */}
                      {expanded[index] && (
                        <ul className="space-y-2 border-t border-gray-100 dark:border-gray-700 px-4 py-3">
                          {cluster.questions.map((question) => (
                            <li key={question.id} className="text-sm">
                              <span className="mr-2 inline-block rounded bg-gray-100 dark:bg-gray-700 px-1.5 py-0.5 text-xs font-medium text-gray-700 dark:text-gray-300">
                                {question.topicNumber}
                              </span>
                              <span className={question.answered ? 'text-gray-500 dark:text-gray-400 line-through decoration-gray-300' : 'text-gray-800 dark:text-gray-200'}>
                                {question.text}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
