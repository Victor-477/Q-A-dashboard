import { useState, useRef, useEffect, FormEvent } from 'react';
import { DoorOpen, ChevronDown, Plus, Check } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { fetchRooms, createRoom, RoomSummary } from '../lib/room';

/**
 * The main board is created by the server, in English, before anyone picks a
 * language — so its name is the one room name that has to be translated here.
 * Rooms the teacher opens keep the name the teacher typed.
 */
const MAIN_ROOM_ID = 'default';

interface RoomSelectorProps {
  teacherToken: string;
  /** The room this device is currently admitted to. */
  currentRoomId?: string;
  currentRoomName?: string;
  /** Enters a room by its code; the caller swaps the token and reopens the stream. */
  onSwitch: (room: RoomSummary) => Promise<boolean>;
}

/**
 * Lets the teacher work one classroom at a time.
 *
 * A class is entered by its code, the same way a student enters it, so the
 * teacher's own token is bound to a single room too. Switching is deliberate
 * and visible: the board on screen always belongs to the room named here.
 */
export function RoomSelector({ teacherToken, currentRoomId, currentRoomName, onSwitch }: RoomSelectorProps) {
  const { t } = useI18n();
  const nameOf = (room: { id: string; name: string }) =>
    room.id === MAIN_ROOM_ID ? t('rooms.mainBoard') : room.name;
  const [open, setOpen] = useState(false);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  // Reloads on every opening: the pending counts are what the teacher came to
  // read, and a list cached from the start of the lesson would be wrong.
  useEffect(() => {
    if (!open) return;

    let active = true;
    fetchRooms(teacherToken)
      .then(list => { if (active) setRooms(list); })
      .catch(() => { if (active) setError(t('rooms.switchError')); });
    return () => { active = false; };
  }, [open, teacherToken, t]);

  const handleSwitch = async (room: RoomSummary) => {
    if (room.id === currentRoomId) {
      setOpen(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (await onSwitch(room)) {
        setOpen(false);
      } else {
        setError(t('rooms.switchError'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;

    setBusy(true);
    setError(null);
    try {
      const room = await createRoom(teacherToken, name);
      setRooms(prev => [...prev, room]);
      setNewName('');
      setCreating(false);
      // Opening a room and then having to pick it from the list again is a step
      // with no decision in it, so the teacher lands in the new room directly.
      if (await onSwitch(room)) {
        setOpen(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('rooms.createError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(prev => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center gap-2 rounded-lg border border-gray-200 dark:border-gray-600 px-3 py-1.5 text-sm font-medium text-gray-600 dark:text-gray-300 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100"
      >
        <DoorOpen className="h-4 w-4" />
        <span className="max-w-[12rem] truncate">
          {currentRoomId ? nameOf({ id: currentRoomId, name: currentRoomName ?? '' }) : t('rooms.label')}
        </span>
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-20 mt-2 w-72 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-1.5 shadow-lg"
        >
          <p className="px-2.5 pt-1.5 pb-1 text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
            {t('rooms.switch')}
          </p>

          <div className="max-h-64 overflow-y-auto">
            {rooms.map(room => (
              <button
                key={room.id}
                type="button"
                role="menuitem"
                onClick={() => handleSwitch(room)}
                disabled={busy}
                className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="mt-0.5 w-4 shrink-0">
                  {room.id === currentRoomId && <Check className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-gray-700 dark:text-gray-200">{nameOf(room)}</span>
                  <span className="block text-xs text-gray-400 dark:text-gray-500">
                    {room.code ? `${t('rooms.codeLabel')}: ${room.code}` : ''}
                    {room.code && room.pending > 0 ? ' · ' : ''}
                    {room.pending > 0 ? t('rooms.pendingCount', { count: room.pending }) : ''}
                  </span>
                </span>
              </button>
            ))}
          </div>

          <div className="my-1.5 border-t border-gray-200 dark:border-gray-700" />

          {creating ? (
            <form onSubmit={handleCreate} className="px-1.5 pb-1">
              <input
                type="text"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder={t('rooms.namePlaceholder')}
                maxLength={60}
                autoFocus
                className="w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-900 px-2.5 py-1.5 text-sm text-gray-700 dark:text-gray-200 placeholder:text-gray-400"
              />
              <button
                type="submit"
                disabled={busy || !newName.trim()}
                className="mt-1.5 w-full rounded-lg bg-indigo-600 px-2.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? t('rooms.creating') : t('rooms.create')}
              </button>
            </form>
          ) : (
            <button
              type="button"
              role="menuitem"
              onClick={() => setCreating(true)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-gray-600 dark:text-gray-300 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100"
            >
              <Plus className="h-4 w-4" />
              {t('rooms.create')}
            </button>
          )}

          {error && (
            <p className="px-2.5 pt-1 pb-1.5 text-xs text-red-600 dark:text-red-400">{error}</p>
          )}
        </div>
      )}
    </div>
  );
}
