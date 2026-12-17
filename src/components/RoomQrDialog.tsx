import { useEffect, useState } from 'react';
import { X, Copy, Check, QrCode, AlertTriangle } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { withRoomHeaders } from '../lib/room';

interface StudentAddress {
  index: number;
  url: string;
  host: string;
  label: string;
  kind: 'public' | 'lan' | 'virtual' | 'local';
}

interface QrPayload {
  room: { id: string; name: string };
  code: string;
  addresses: StudentAddress[];
  selected: number;
  svg: string;
}

interface RoomQrDialogProps {
  teacherToken: string;
  onClose: () => void;
}

/**
 * The link and QR a teacher projects so a class can join by scanning.
 *
 * The image is rendered by the server and arrives inside the JSON: an <img>
 * cannot carry the Authorization header this needs, and the server is where the
 * QR encoder lives so the student bundle never grows for a screen only the
 * teacher opens.
 */
export function RoomQrDialog({ teacherToken, onClose }: RoomQrDialogProps) {
  const { t } = useI18n();
  const [payload, setPayload] = useState<QrPayload | null>(null);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setError(false);
      try {
        const res = await fetch(`/api/room/qr?i=${index}`, {
          headers: withRoomHeaders({ Authorization: `Bearer ${teacherToken}` })
        });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as QrPayload;
        if (!cancelled) setPayload(data);
      } catch {
        if (!cancelled) setError(true);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [teacherToken, index]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const current = payload?.addresses[payload.selected];

  const copyLink = async () => {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(current.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* A browser that refuses the clipboard still shows the link as text. */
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
        aria-label={t('qr.title')}
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 p-6 shadow-xl"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-gray-100">
              <QrCode className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
              {t('qr.title')}
            </h2>
            {payload && (
              <p className="mt-1 truncate text-sm text-gray-500 dark:text-gray-400">
                {payload.room.name}
                {payload.code ? ` · ${payload.code}` : ''}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('qr.close')}
            className="flex-none rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-600 dark:hover:text-gray-300"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && <p className="text-sm text-red-600 dark:text-red-400">{t('qr.error')}</p>}

        {!error && !payload && (
          <p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">{t('qr.loading')}</p>
        )}

        {payload && current && (
          <>
            {/* The server sends a self-contained SVG it generated itself. */}
            <div
              className="mx-auto mb-4 w-full max-w-[320px] rounded-xl bg-white p-3 [&>svg]:h-auto [&>svg]:w-full"
              dangerouslySetInnerHTML={{ __html: payload.svg }}
            />

            <div className="mb-3 rounded-lg bg-gray-50 dark:bg-gray-900/40 px-3 py-2">
              <p className="break-all font-mono text-xs text-gray-700 dark:text-gray-300">{current.url}</p>
            </div>

            <button
              type="button"
              onClick={copyLink}
              className="mb-4 flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? t('qr.copied') : t('qr.copy')}
            </button>

            {/*
              More than one address means this machine has several adapters, and
              only the teacher knows which network the class is on. A virtual
              switch answers only on this computer, so a QR built from one scans
              perfectly and never loads -- which is why they are named here
              rather than quietly ranked.
            */}
            {payload.addresses.length > 1 && (
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
                  {t('qr.addressLabel')}
                </p>
                <div className="space-y-1">
                  {payload.addresses.map((address) => (
                    <button
                      key={address.index}
                      type="button"
                      onClick={() => setIndex(address.index)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                        address.index === payload.selected
                          ? 'bg-indigo-50 dark:bg-indigo-900/30 text-indigo-900 dark:text-indigo-200'
                          : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block font-mono">{address.host}</span>
                        <span className="block truncate text-gray-400 dark:text-gray-500">{address.label}</span>
                      </span>
                      {address.kind === 'virtual' && (
                        <span className="flex flex-none items-center gap-1 text-amber-600 dark:text-amber-400">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          {t('qr.virtual')}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
