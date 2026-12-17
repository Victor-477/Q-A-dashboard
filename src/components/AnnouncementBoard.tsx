import { FormEvent, useState } from 'react';
import { Megaphone, Plus, Trash2, X } from 'lucide-react';
import { Announcement } from '../types';
import { useI18n } from '../i18n/I18nContext';

interface AnnouncementBoardProps {
  announcements: Announcement[];
  /** A teacher token enables the composer and the withdraw buttons. */
  teacherToken?: string;
  onPost: (topicNumber: string, text: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}

/**
 * The notices a teacher has pinned above the board.
 *
 * Deliberately full width and above everything else: a notice saying the
 * handout has a typo is worth nothing if a student has to scroll to it, and
 * the whole reason it exists is to stop questions before they are asked.
 *
 * Students see the list. A teacher sees the same list plus a composer, rather
 * than a separate screen -- posting a correction happens mid-sentence, while
 * the class is waiting, and a dialog to open is a dialog to find first.
 */
export function AnnouncementBoard({ announcements, teacherToken, onPost, onRemove }: AnnouncementBoardProps) {
  const { t, formatDate } = useI18n();
  const [composing, setComposing] = useState(false);
  const [topicNumber, setTopicNumber] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canManage = Boolean(teacherToken);

  // Nothing pinned and nobody who could pin anything: render nothing at all,
  // rather than an empty card taking up the top of a student's screen.
  if (announcements.length === 0 && !canManage) {
    return null;
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || busy) return;

    setBusy(true);
    setError(null);
    try {
      await onPost(topicNumber.trim(), text.trim());
      setTopicNumber('');
      setText('');
      setComposing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('announce.error'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setError(null);
    try {
      await onRemove(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('announce.error'));
    }
  };

  return (
    <section className="w-full max-w-7xl mx-auto mb-8">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <Megaphone className="h-5 w-5 text-amber-600 dark:text-amber-400" />
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-300">
            {t('announce.title')}
          </h2>
        </div>
        {canManage && !composing && (
          <button
            type="button"
            onClick={() => setComposing(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/30 px-3 py-1.5 text-sm font-medium text-amber-800 dark:text-amber-200 transition-colors hover:bg-amber-100 dark:hover:bg-amber-900/50"
          >
            <Plus className="h-4 w-4" />
            {t('announce.new')}
          </button>
        )}
      </div>

      {canManage && composing && (
        <form
          onSubmit={submit}
          className="mb-4 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-900/20 p-4 space-y-3"
        >
          <div className="flex flex-col gap-3 sm:flex-row">
            <label className="sm:w-48">
              <span className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">
                {t('announce.topicLabel')}
              </span>
              <input
                maxLength={20}
                value={topicNumber}
                onChange={(e) => setTopicNumber(e.target.value)}
                placeholder={t('announce.topicPlaceholder')}
                className="w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 outline-none transition-all focus:border-amber-500 focus:ring-2 focus:ring-amber-500"
              />
            </label>
            <label className="flex-1">
              <span className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">
                {t('announce.textLabel')}
              </span>
              <input
                autoFocus
                required
                maxLength={500}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={t('announce.textPlaceholder')}
                className="w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 outline-none transition-all focus:border-amber-500 focus:ring-2 focus:ring-amber-500"
              />
            </label>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setComposing(false);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-gray-600 dark:text-gray-300 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700"
            >
              <X className="h-4 w-4" />
              {t('announce.cancel')}
            </button>
            <button
              type="submit"
              disabled={busy || !text.trim()}
              className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? t('announce.posting') : t('announce.post')}
            </button>
          </div>
        </form>
      )}

      {error && (
        <p className="mb-3 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm font-medium text-red-700 dark:text-red-300">
          {error}
        </p>
      )}

      {announcements.length === 0 ? (
        canManage && !composing ? (
          <p className="rounded-2xl border border-dashed border-gray-200 dark:border-gray-700 px-4 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
            {t('announce.empty')}
          </p>
        ) : null
      ) : (
        <ul className="space-y-3">
          {announcements.map((announcement) => (
            <li
              key={announcement.id}
              className="flex items-start gap-3 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/25 px-4 py-3"
            >
              <Megaphone className="mt-0.5 h-5 w-5 flex-none text-amber-600 dark:text-amber-400" />
              <div className="min-w-0 flex-1">
                {announcement.topicNumber && (
                  <span className="mb-1 inline-block rounded-md bg-amber-200/70 dark:bg-amber-800/60 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:text-amber-100">
                    {t('announce.topicBadge', { topic: announcement.topicNumber })}
                  </span>
                )}
                <p className="whitespace-pre-wrap break-words text-sm text-amber-950 dark:text-amber-100">
                  {announcement.text}
                </p>
                <p className="mt-1 text-xs text-amber-700/80 dark:text-amber-300/70">
                  {announcement.createdBy
                    ? `${announcement.createdBy} · ${formatDate(announcement.createdAt)}`
                    : formatDate(announcement.createdAt)}
                </p>
              </div>
              {canManage && (
                <button
                  type="button"
                  onClick={() => remove(announcement.id)}
                  title={t('announce.remove')}
                  className="flex-none rounded-lg p-2 text-amber-700 dark:text-amber-300 transition-colors hover:bg-amber-200/60 dark:hover:bg-amber-800/50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
