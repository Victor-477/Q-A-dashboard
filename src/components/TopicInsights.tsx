import { useCallback, useEffect, useState } from 'react';
import { BarChart3, ChevronDown, RefreshCw } from 'lucide-react';
import { withRoomHeaders } from '../lib/room';
import { useI18n } from '../i18n/I18nContext';

interface TopicInsight {
  topicNumber: string;
  total: number;
  answered: number;
  pending: number;
  votes: number;
  students: number;
  firstAt: string;
  lastAt: string;
}

interface InsightsPayload {
  topics: TopicInsight[];
  totals: {
    questions: number;
    answered: number;
    pending: number;
    votes: number;
    topics: number;
    students: number;
  };
}

interface TopicInsightsProps {
  teacherToken: string;
  /**
   * Changes whenever the board does, so an open panel keeps up. A string
   * rather than a count: a question arriving and a question being answered
   * both have to show, and two separate counts cannot collide into one.
   */
  revision: string;
  includeArchived: boolean;
}

/**
 * Which topics the lesson actually cost.
 *
 * A board of forty questions does not say where the class got stuck; it says
 * that it did. Grouping by the topic number the students typed turns the same
 * forty rows into the one sentence a teacher wants: topic 4 produced eleven
 * questions and nine are still open.
 *
 * The numbers come from the server, from the same function that fills the
 * table in the PDF. Counting them again here would be a second
 * implementation to keep in step, and the first time they disagreed the
 * teacher would have to work out which one was lying.
 *
 * Collapsed by default. It is a thing to consult between questions, not
 * something that should push the board down the screen all lesson.
 */
export function TopicInsights({ teacherToken, revision, includeArchived }: TopicInsightsProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<InsightsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/insights${includeArchived ? '?all=1' : ''}`, {
        headers: withRoomHeaders({ Authorization: `Bearer ${teacherToken}` })
      });
      if (!res.ok) throw new Error(`Insights failed (${res.status})`);
      setData(await res.json());
    } catch (err) {
      setError(err instanceof Error ? err.message : t('insights.error'));
    } finally {
      setLoading(false);
    }
  }, [teacherToken, includeArchived, t]);

  // Only while it is open: a closed panel polling the server on every new
  // question would be work nobody asked for and nobody can see.
  useEffect(() => {
    if (open) void load();
  }, [open, revision, load]);

  const topics = data?.topics ?? [];

  return (
    <section className="w-full max-w-7xl mx-auto mb-6">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-4 py-3 text-left transition-colors hover:border-indigo-300"
      >
        <span className="flex items-center gap-2">
          <BarChart3 className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
          <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">{t('insights.title')}</span>
          {data && (
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('insights.summary', { topics: data.totals.topics, questions: data.totals.questions })}
            </span>
          )}
        </span>
        <ChevronDown className={`h-4 w-4 flex-none text-gray-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="mt-3 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {includeArchived ? t('insights.scopeAll') : t('insights.scopeBoard')}
            </p>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 dark:border-gray-600 px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-gray-300 transition-colors hover:border-indigo-300 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              {t('insights.refresh')}
            </button>
          </div>

          {error && (
            <p className="mb-3 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm font-medium text-red-700 dark:text-red-300">
              {error}
            </p>
          )}

          {topics.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
              {loading ? t('insights.loading') : t('insights.empty')}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 dark:border-gray-700 text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                    <th className="px-2 py-2 font-medium">{t('insights.colTopic')}</th>
                    <th className="px-2 py-2 font-medium text-right">{t('insights.colQuestions')}</th>
                    <th className="px-2 py-2 font-medium text-right">{t('insights.colAnswered')}</th>
                    <th className="px-2 py-2 font-medium text-right">{t('insights.colPending')}</th>
                    <th className="px-2 py-2 font-medium text-right">{t('insights.colVotes')}</th>
                    <th className="px-2 py-2 font-medium text-right">{t('insights.colStudents')}</th>
                  </tr>
                </thead>
                <tbody>
                  {topics.map((topic) => {
                    // The bar is relative to the busiest topic, so the shape of
                    // the lesson is readable without reading any number.
                    const widest = topics[0]?.total || 1;
                    const share = Math.round((topic.total / widest) * 100);

                    return (
                      <tr key={topic.topicNumber} className="border-b border-gray-100 dark:border-gray-700/60 last:border-0">
                        <td className="relative px-2 py-2">
                          <span
                            aria-hidden
                            className="absolute inset-y-1 left-0 rounded bg-indigo-100/70 dark:bg-indigo-900/30"
                            style={{ width: `${share}%` }}
                          />
                          <span className="relative font-medium text-gray-900 dark:text-gray-100">{topic.topicNumber}</span>
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums text-gray-900 dark:text-gray-100">{topic.total}</td>
                        <td className="px-2 py-2 text-right tabular-nums text-emerald-700 dark:text-emerald-400">{topic.answered}</td>
                        <td className={`px-2 py-2 text-right tabular-nums font-medium ${topic.pending > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-gray-400 dark:text-gray-500'}`}>
                          {topic.pending}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums text-gray-600 dark:text-gray-300">{topic.votes}</td>
                        <td className="px-2 py-2 text-right tabular-nums text-gray-600 dark:text-gray-300">{topic.students}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
