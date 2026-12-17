import { useState } from 'react';
import { ArrowBigUp } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

interface VoteButtonProps {
  votes: number;
  voted: boolean;
  onToggle: () => Promise<void> | void;
}

/**
 * "I have this question too", in one tap.
 *
 * A board of forty questions with no signal of which ones the class is stuck
 * on makes the teacher guess, and the quietest student's question is the one
 * that gets skipped. A vote is the cheapest thing a student can do to say
 * otherwise -- cheaper than asking the same question again, which is what
 * they do instead.
 *
 * It toggles: a student who taps by accident can take it back. Anything that
 * cannot be undone makes people hesitate before pressing it, which is the
 * opposite of the point.
 */
export function VoteButton({ votes, voted, onToggle }: VoteButtonProps) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  const click = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onToggle();
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={click}
      disabled={busy}
      aria-pressed={voted}
      title={voted ? t('vote.withdraw') : t('vote.cast')}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-60 ${
        voted
          ? 'border-indigo-300 dark:border-indigo-600 bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-200'
          : 'border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:border-indigo-300 hover:text-indigo-700 dark:hover:text-indigo-300'
      }`}
    >
      <ArrowBigUp className={`h-4 w-4 ${voted ? 'fill-current' : ''}`} />
      <span className="tabular-nums">{votes}</span>
      <span className="sr-only">{voted ? t('vote.withdraw') : t('vote.cast')}</span>
    </button>
  );
}

/**
 * The same number without a button, for the teacher's board. A teacher voting
 * on their own class's questions would be voting against themselves, and the
 * count is what they actually need: which question the room is waiting on.
 */
export function VoteCount({ votes }: { votes: number }) {
  const { t } = useI18n();

  if (votes <= 0) {
    return null;
  }

  return (
    <span
      title={t('vote.count', { count: votes })}
      className="inline-flex items-center gap-1 rounded-full bg-indigo-100 dark:bg-indigo-900/40 px-2.5 py-0.5 text-xs font-semibold text-indigo-800 dark:text-indigo-300"
    >
      <ArrowBigUp className="h-3.5 w-3.5 fill-current" />
      <span className="tabular-nums">{votes}</span>
    </span>
  );
}
