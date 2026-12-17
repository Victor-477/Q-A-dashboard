import { FormEvent, useEffect, useState } from 'react';
import { BarChart3, Check, Eye, EyeOff, Lock, Plus, Trash2, X } from 'lucide-react';
import { PollState } from '../types';
import { withRoomHeaders } from '../lib/room';
import { useI18n } from '../i18n/I18nContext';

interface PollCardProps {
  state: PollState;
  /** Present on the teacher route only: enables the composer and the controls. */
  teacherToken?: string;
  onAnswer: (optionIndex: number) => Promise<void>;
  onOpen: (question: string, options: string[]) => Promise<void>;
  onChange: (id: string, fields: { status?: 'open' | 'closed'; showResults?: boolean }) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}

const MAX_OPTIONS = 6;

/**
 * A question the teacher asks the room, with two to six answers.
 *
 * The opposite direction from the rest of the board: here the teacher asks
 * and the class answers. It is the fastest way to find out whether anyone
 * followed the last ten minutes, and the only honest one -- "any questions?"
 * is answered by silence whether or not the class understood.
 */
export function PollCard({ state, teacherToken, onAnswer, onOpen, onChange, onRemove }: PollCardProps) {
  const { t } = useI18n();
  const [composing, setComposing] = useState(false);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * The teacher's own copy of the tally, fetched rather than streamed.
   *
   * The stream is shared with the students, so it cannot carry numbers the
   * class is not meant to see yet. A teacher who cannot see the tally cannot
   * tell when everyone has answered, which is exactly when a poll should be
   * closed.
   */
  const [teacherCounts, setTeacherCounts] = useState<number[] | null>(null);
  const pollId = state.poll?.id ?? null;
  const answered = state.total;

  useEffect(() => {
    if (!teacherToken || !pollId) {
      setTeacherCounts(null);
      return;
    }

    let active = true;
    fetch(`/api/polls/${pollId}/results`, {
      headers: withRoomHeaders({ Authorization: `Bearer ${teacherToken}` })
    })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (active && Array.isArray(data?.counts)) setTeacherCounts(data.counts);
      })
      .catch(() => {
        /* The poll still shows; only the teacher's private tally is missing. */
      });

    return () => {
      active = false;
    };
    // `answered` is in the list so every incoming answer refreshes the tally.
  }, [teacherToken, pollId, answered, state.poll?.showResults, state.poll?.status]);

  const canManage = Boolean(teacherToken);
  const poll = state.poll;

  if (!poll && !canManage) {
    return null;
  }

  const submitNew = async (event: FormEvent) => {
    event.preventDefault();
    const cleaned = options.map(o => o.trim()).filter(Boolean);
    if (!question.trim() || cleaned.length < 2 || busy) return;

    setBusy(true);
    setError(null);
    try {
      await onOpen(question.trim(), cleaned);
      setQuestion('');
      setOptions(['', '']);
      setComposing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('poll.error'));
    } finally {
      setBusy(false);
    }
  };

  const guard = async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('poll.error'));
    }
  };

  // What the person looking at this card may see: the teacher always, the
  // class only once the teacher releases it.
  const visibleCounts = canManage ? teacherCounts : state.counts;

  return (
    <section className="w-full max-w-7xl mx-auto mb-8">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-300">
            {t('poll.title')}
          </h2>
        </div>
        {canManage && !composing && (
          <button
            type="button"
            onClick={() => setComposing(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-900/30 px-3 py-1.5 text-sm font-medium text-indigo-800 dark:text-indigo-200 transition-colors hover:bg-indigo-100 dark:hover:bg-indigo-900/50"
          >
            <Plus className="h-4 w-4" />
            {t('poll.new')}
          </button>
        )}
      </div>

      {error && (
        <p className="mb-3 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm font-medium text-red-700 dark:text-red-300">
          {error}
        </p>
      )}

      {canManage && composing && (
        <form
          onSubmit={submitNew}
          className="mb-4 rounded-2xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-900/20 p-4 space-y-3"
        >
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">{t('poll.questionLabel')}</span>
            <input
              autoFocus
              required
              maxLength={300}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t('poll.questionPlaceholder')}
              className="w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 outline-none transition-all focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
            />
          </label>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-gray-700 dark:text-gray-300">{t('poll.optionsLabel')}</span>
            {options.map((option, index) => (
              <div key={index} className="flex items-center gap-2">
                <input
                  maxLength={120}
                  value={option}
                  onChange={(e) => setOptions(prev => prev.map((o, i) => (i === index ? e.target.value : o)))}
                  placeholder={t('poll.optionPlaceholder', { number: index + 1 })}
                  className="flex-1 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 outline-none transition-all focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setOptions(prev => prev.filter((_, i) => i !== index))}
                    title={t('poll.removeOption')}
                    className="rounded-lg p-2 text-gray-500 dark:text-gray-400 transition-colors hover:bg-gray-200/60 dark:hover:bg-gray-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
            {options.length < MAX_OPTIONS && (
              <button
                type="button"
                onClick={() => setOptions(prev => [...prev, ''])}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 dark:text-indigo-300 transition-colors hover:underline"
              >
                <Plus className="h-4 w-4" />
                {t('poll.addOption')}
              </button>
            )}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => { setComposing(false); setError(null); }}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-gray-600 dark:text-gray-300 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700"
            >
              <X className="h-4 w-4" />
              {t('poll.cancel')}
            </button>
            <button
              type="submit"
              disabled={busy || !question.trim() || options.filter(o => o.trim()).length < 2}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? t('poll.opening') : t('poll.open')}
            </button>
          </div>
        </form>
      )}

      {!poll ? (
        canManage && !composing ? (
          <p className="rounded-2xl border border-dashed border-gray-200 dark:border-gray-700 px-4 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
            {t('poll.empty')}
          </p>
        ) : null
      ) : (
        <div className="rounded-2xl border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-gray-800 p-5">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-base font-semibold text-gray-900 dark:text-gray-100 break-words">{poll.question}</p>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {poll.status === 'closed' && (
                  <span className="mr-2 inline-flex items-center gap-1 font-medium text-gray-600 dark:text-gray-300">
                    <Lock className="h-3.5 w-3.5" />
                    {t('poll.closed')}
                  </span>
                )}
                {t('poll.answered', { count: state.total })}
              </p>
            </div>

            {canManage && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => guard(() => onChange(poll.id, { showResults: !poll.showResults }))}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 dark:border-gray-600 px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-gray-300 transition-colors hover:border-indigo-300"
                >
                  {poll.showResults ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {poll.showResults ? t('poll.hideResults') : t('poll.showResults')}
                </button>
                <button
                  type="button"
                  onClick={() => guard(() => onChange(poll.id, { status: poll.status === 'open' ? 'closed' : 'open' }))}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 dark:border-gray-600 px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-gray-300 transition-colors hover:border-indigo-300"
                >
                  <Lock className="h-3.5 w-3.5" />
                  {poll.status === 'open' ? t('poll.close') : t('poll.reopen')}
                </button>
                <button
                  type="button"
                  onClick={() => guard(() => onRemove(poll.id))}
                  title={t('poll.remove')}
                  className="rounded-lg p-2 text-gray-500 dark:text-gray-400 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>

          <ul className="space-y-2">
            {poll.options.map((option, index) => {
              const picked = state.mine === index;
              const count = visibleCounts?.[index] ?? 0;
              const total = visibleCounts ? visibleCounts.reduce((sum, n) => sum + n, 0) : 0;
              const share = visibleCounts && total > 0 ? Math.round((count / total) * 100) : 0;
              const clickable = poll.status === 'open' && !canManage;

              return (
                <li key={index}>
                  <button
                    type="button"
                    disabled={!clickable}
                    onClick={() => guard(() => onAnswer(index))}
                    className={`relative w-full overflow-hidden rounded-xl border px-4 py-3 text-left transition-colors ${
                      picked
                        ? 'border-indigo-400 dark:border-indigo-500 bg-indigo-50 dark:bg-indigo-900/40'
                        : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40'
                    } ${clickable ? 'hover:border-indigo-300 cursor-pointer' : 'cursor-default'}`}
                  >
                    {/* The bar sits behind the label rather than beside it, so a
                        long option is never squeezed by the number next to it. */}
                    {visibleCounts && (
                      <span
                        aria-hidden
                        className="absolute inset-y-0 left-0 bg-indigo-200/50 dark:bg-indigo-700/30 transition-all"
                        style={{ width: `${share}%` }}
                      />
                    )}
                    <span className="relative flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2 text-sm text-gray-900 dark:text-gray-100">
                        {picked && <Check className="h-4 w-4 flex-none text-indigo-600 dark:text-indigo-400" />}
                        <span className="break-words">{option}</span>
                      </span>
                      {visibleCounts && (
                        <span className="flex-none text-sm font-semibold tabular-nums text-gray-700 dark:text-gray-200">
                          {count} · {share}%
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {!canManage && !state.counts && (
            <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">{t('poll.resultsHidden')}</p>
          )}
        </div>
      )}
    </section>
  );
}
