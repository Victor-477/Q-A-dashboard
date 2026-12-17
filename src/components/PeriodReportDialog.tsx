import { useEffect, useState } from 'react';
import { CalendarRange, FileText, Sheet, X } from 'lucide-react';
import { withRoomHeaders } from '../lib/room';
import { useI18n } from '../i18n/I18nContext';

interface PeriodReportDialogProps {
  teacherToken: string;
  onClose: () => void;
}

/** Today and the first of this month, as the date inputs want them. */
function isoDay(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * A class's questions between two dates, archived sessions included.
 *
 * The ordinary export is about the board in front of the teacher. This is
 * about a term: what this class asked in March, which topics kept coming
 * back, how much of it ever got answered. Clearing the board was built to
 * archive rather than delete precisely so this could exist.
 *
 * Both dates are optional and start filled with this month, which is the
 * answer nine times in ten. Leaving one empty means "from the beginning" or
 * "up to now" -- a reasonable thing to ask for, and a useless thing to make
 * somebody spell out.
 */
export function PeriodReportDialog({ teacherToken, onClose }: PeriodReportDialogProps) {
  const { t } = useI18n();
  const today = new Date();
  const [from, setFrom] = useState(isoDay(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [to, setTo] = useState(isoDay(today));
  const [busy, setBusy] = useState<'pdf' | 'xlsx' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  /**
   * Downloaded through fetch rather than a plain link: the endpoint wants an
   * Authorization header and the room token, and a navigation carries
   * neither. Same reason the board's own export does it this way.
   */
  const download = async (kind: 'pdf' | 'xlsx') => {
    setBusy(kind);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (from) params.set('from', from);
      if (to) params.set('to', to);

      const res = await fetch(`/api/reports/period.${kind}?${params}`, {
        headers: withRoomHeaders({ Authorization: `Bearer ${teacherToken}` })
      });
      if (!res.ok) {
        throw new Error(res.status === 401 ? t('report.expired') : t('report.error'));
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `relatorio-${from || 'inicio'}_${to || 'hoje'}.${kind}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('report.error'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 p-6 shadow-xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <CalendarRange className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('report.title')}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            title={t('report.close')}
            className="rounded-lg p-1.5 text-gray-500 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">{t('report.description')}</p>

        <div className="mb-4 flex gap-3">
          <label className="flex-1">
            <span className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">{t('report.from')}</span>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
            />
          </label>
          <label className="flex-1">
            <span className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">{t('report.to')}</span>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
            />
          </label>
        </div>

        {error && (
          <p className="mb-4 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm font-medium text-red-700 dark:text-red-300">
            {error}
          </p>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void download('pdf')}
            disabled={busy !== null}
            className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FileText className="h-4 w-4" />
            {busy === 'pdf' ? t('report.building') : 'PDF'}
          </button>
          <button
            type="button"
            onClick={() => void download('xlsx')}
            disabled={busy !== null}
            className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-gray-200 dark:border-gray-600 px-4 py-2.5 text-sm font-medium text-gray-700 dark:text-gray-200 transition-colors hover:border-indigo-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Sheet className="h-4 w-4" />
            {busy === 'xlsx' ? t('report.building') : 'Excel'}
          </button>
        </div>

        <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">{t('report.note')}</p>
      </div>
    </div>
  );
}
