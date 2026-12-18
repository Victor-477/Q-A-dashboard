import { FormEvent, ReactNode, useEffect, useMemo, useState } from 'react';
import { StudentView } from './components/StudentView';
import { TeacherView } from './components/TeacherView';
import { AnnouncementBoard } from './components/AnnouncementBoard';
import { PollCard } from './components/PollCard';

import { RoomSelector } from './components/RoomSelector';
import { LanguageSelector } from './components/LanguageSelector';
import { ThemeToggle } from './components/ThemeToggle';
import { useQuestions } from './hooks/useQuestions';
import { useI18n } from './i18n/I18nContext';
import { motion, AnimatePresence } from 'motion/react';
import { Bell, GraduationCap, KeyRound, LockKeyhole, LogOut, UserRound } from 'lucide-react';
import { getRoomToken, getJoinedRoom, joinRoom, RoomSummary } from './lib/room';

type AppRole = 'student' | 'teacher' | 'selector';

interface TeacherSession {
  token: string;
  name: string;
}

const STUDENT_NAME_KEY = 'qa-board.studentName';
const TEACHER_SESSION_KEY = 'qa-board.teacherSession';

function getInitialRole(): AppRole {
  const path = window.location.pathname.toLowerCase();

  if (path.startsWith('/teacher') || path.startsWith('/professor')) {
    return 'teacher';
  }

  if (path.startsWith('/student') || path.startsWith('/aluno')) {
    return 'student';
  }

  return 'selector';
}

function readTeacherSession(): TeacherSession | null {
  try {
    const raw = window.localStorage.getItem(TEACHER_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const role = getInitialRole();
  const { t } = useI18n();
  const [studentName, setStudentName] = useState(() => window.localStorage.getItem(STUDENT_NAME_KEY) ?? '');
  const [studentNameDraft, setStudentNameDraft] = useState('');
  const [teacherSession, setTeacherSession] = useState<TeacherSession | null>(() => readTeacherSession());
  const [teacherNameDraft, setTeacherNameDraft] = useState('');
  const [teacherPassword, setTeacherPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const { questions, announcements, voteCounts, myVotes, toggleVote, pollState, answerPoll, openPoll, changePoll, removePoll, room, loading, error, notifications, requiresRoomCode, roomRejections, notifyRoomJoined, submitQuestion, submitAnswer, editAnswer, clearBoard, postAnnouncement, removeAnnouncement } = useQuestions();

  const [roomToken, setRoomTokenState] = useState(() => getRoomToken());
  // Which room the stored token belongs to, so the teacher's header can name it
  // after a reload without asking the server again.
  const [joinedRoom, setJoinedRoom] = useState(() => getJoinedRoom());
  const [roomCodeDraft, setRoomCodeDraft] = useState('');
  const [roomError, setRoomError] = useState<string | null>(null);
  const [isJoiningRoom, setIsJoiningRoom] = useState(false);

  const pageTitle = role === 'teacher' ? t('role.teacher') : role === 'student' ? t('role.student') : t('role.home');
  const isTeacherAuthenticated = role === 'teacher' && Boolean(teacherSession?.token);
  const isStudentIdentified = role === 'student' && Boolean(studentName.trim());

  // When the server is published with a room code, a device without a valid
  // token sees only the code screen — including on the teacher route.
  const needsRoomCode = requiresRoomCode && !roomToken;

  // The server turned this device away mid-session (expired token, rotated
  // code). The hook has already forgotten the token; drop the copy held here
  // so the code screen comes back instead of a board that can no longer load.
  useEffect(() => {
    if (roomRejections > 0) {
      setRoomTokenState(null);
    }
  }, [roomRejections]);

  const contentKey = useMemo(() => {
    if (needsRoomCode) return 'room';
    if (role === 'selector') return 'selector';
    if (role === 'teacher') return isTeacherAuthenticated ? 'teacher' : 'teacher-login';
    return isStudentIdentified ? 'student' : 'student-login';
  }, [isStudentIdentified, isTeacherAuthenticated, needsRoomCode, role]);

  /**
   * Moves the teacher to another classroom.
   *
   * Entering the room by its code rather than by its id on a teacher-only path
   * keeps one gate in the system: the token this device ends up with is signed
   * over that one room, so nothing on screen can come from another class.
   */
  const handleRoomSwitch = async (room: RoomSummary): Promise<boolean> => {
    const joined = await joinRoom(room.code);
    if (!joined) {
      return false;
    }
    setRoomTokenState(getRoomToken());
    setJoinedRoom(joined);
    // Reopens the stream against the new room, so the board on screen is
    // replaced rather than mixed with the questions of the room just left.
    notifyRoomJoined();
    return true;
  };

  const handleRoomJoin = async (e: FormEvent) => {
    e.preventDefault();
    const code = roomCodeDraft.trim();
    if (!code) return;

    setRoomError(null);
    setIsJoiningRoom(true);
    try {
      const room = await joinRoom(code);
      if (room) {
        setRoomTokenState(getRoomToken());
        setJoinedRoom(room);
        setRoomCodeDraft('');
        // Opens the event stream now that this device is admitted.
        notifyRoomJoined();
      } else {
        setRoomError(t('room.errorInvalid'));
      }
    } catch {
      setRoomError(t('room.errorNetwork'));
    } finally {
      setIsJoiningRoom(false);
    }
  };

  /**
   * Joins the room named in the address bar, once.
   *
   * This is what makes the teacher's QR code worth scanning: it carries
   * ?code=, so a phone lands in the right class instead of on a code prompt
   * the student then has to be told how to fill in.
   *
   * The code is stripped from the address afterwards. It is the same secret
   * the teacher just projected, so this is not hiding it from the student --
   * it keeps it out of the browser history, out of a shared screenshot, and
   * out of the referrer of anything the page loads later.
   */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code')?.trim();
    if (!code) return;

    let cancelled = false;

    const clearFromAddress = () => {
      params.delete('code');
      const query = params.toString();
      window.history.replaceState(
        null,
        '',
        window.location.pathname + (query ? `?${query}` : '') + window.location.hash
      );
    };

    void (async () => {
      try {
        const room = await joinRoom(code);
        if (cancelled) return;
        if (room) {
          setRoomTokenState(getRoomToken());
          setJoinedRoom(room);
          notifyRoomJoined();
        } else {
          // A stale QR from a rotated code: fall through to the normal prompt
          // rather than leaving the student staring at nothing.
          setRoomError(t('room.errorInvalid'));
        }
      } catch {
        if (!cancelled) setRoomError(t('room.errorNetwork'));
      } finally {
        if (!cancelled) clearFromAddress();
      }
    })();

    return () => {
      cancelled = true;
    };
    // Runs once: the address bar is read at load, and cleared right after.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStudentIdentification = (e: FormEvent) => {
    e.preventDefault();
    const nextName = studentNameDraft.trim();
    if (!nextName) return;

    window.localStorage.setItem(STUDENT_NAME_KEY, nextName);
    setStudentName(nextName);
    setStudentNameDraft('');
  };

  const handleTeacherLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setIsLoggingIn(true);

    try {
      const res = await fetch('/api/teacher/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: teacherPassword,
          name: teacherNameDraft.trim()
        })
      });

      if (!res.ok) {
        setLoginError(t('teacherLogin.errorInvalid'));
        return;
      }

      const session = await res.json();
      const nextSession: TeacherSession = {
        token: session.token,
        name: session.name ?? ''
      };

      window.localStorage.setItem(TEACHER_SESSION_KEY, JSON.stringify(nextSession));
      setTeacherSession(nextSession);
      setTeacherPassword('');
      setTeacherNameDraft('');
    } catch {
      setLoginError(t('teacherLogin.errorNetwork'));
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleTeacherLogout = async () => {
    const token = teacherSession?.token;
    window.localStorage.removeItem(TEACHER_SESSION_KEY);
    setTeacherSession(null);

    if (token) {
      await fetch('/api/teacher/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      }).catch(() => undefined);
    }
  };

  const handleSubmitAnswer = async (id: string, answer: string) => {
    if (!teacherSession?.token) {
      throw new Error('Teacher is not authenticated');
    }

    try {
      await submitAnswer(id, answer, teacherSession.token);
    } catch (err) {
      if (err instanceof Error && err.message === 'Teacher access has expired') {
        window.localStorage.removeItem(TEACHER_SESSION_KEY);
        setTeacherSession(null);
      }
      throw err;
    }
  };

  const handleEditAnswer = async (id: string, answer: string) => {
    if (!teacherSession?.token) {
      throw new Error('Teacher is not authenticated');
    }

    try {
      await editAnswer(id, answer, teacherSession.token);
    } catch (err) {
      if (err instanceof Error && err.message === 'Teacher access has expired') {
        window.localStorage.removeItem(TEACHER_SESSION_KEY);
        setTeacherSession(null);
      }
      throw err;
    }
  };

  const handlePostAnnouncement = async (topicNumber: string, text: string) => {
    if (!teacherSession?.token) {
      throw new Error('Teacher is not authenticated');
    }

    try {
      await postAnnouncement(topicNumber, text, teacherSession.token);
    } catch (err) {
      if (err instanceof Error && err.message === 'Teacher access has expired') {
        window.localStorage.removeItem(TEACHER_SESSION_KEY);
        setTeacherSession(null);
      }
      throw err;
    }
  };

  const handleRemoveAnnouncement = async (id: string) => {
    if (!teacherSession?.token) {
      throw new Error('Teacher is not authenticated');
    }

    try {
      await removeAnnouncement(id, teacherSession.token);
    } catch (err) {
      if (err instanceof Error && err.message === 'Teacher access has expired') {
        window.localStorage.removeItem(TEACHER_SESSION_KEY);
        setTeacherSession(null);
      }
      throw err;
    }
  };

  /**
   * Teacher actions all fail the same way -- an expired session -- so they all
   * clear it the same way, which puts the login screen back instead of leaving
   * buttons that quietly do nothing.
   */
  const asTeacher = async <T,>(action: (token: string) => Promise<T>): Promise<T> => {
    if (!teacherSession?.token) {
      throw new Error('Teacher is not authenticated');
    }
    try {
      return await action(teacherSession.token);
    } catch (err) {
      if (err instanceof Error && err.message === 'Teacher access has expired') {
        window.localStorage.removeItem(TEACHER_SESSION_KEY);
        setTeacherSession(null);
      }
      throw err;
    }
  };

  const handleOpenPoll = (question: string, options: string[]) =>
    asTeacher(token => openPoll(question, options, token));

  const handleChangePoll = (id: string, fields: { status?: 'open' | 'closed'; showResults?: boolean }) =>
    asTeacher(token => changePoll(id, fields, token));

  const handleRemovePoll = (id: string) => asTeacher(token => removePoll(id, token));


  const handleClearBoard = async () => {
    if (!teacherSession?.token) {
      throw new Error('Teacher is not authenticated');
    }

    try {
      await clearBoard(teacherSession.token);
    } catch (err) {
      if (err instanceof Error && err.message === 'Teacher access has expired') {
        window.localStorage.removeItem(TEACHER_SESSION_KEY);
        setTeacherSession(null);
      }
      throw err;
    }
  };

  return (
    <div className="flex flex-col min-h-screen bg-gray-50/50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 font-sans transition-colors">
      <header className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 sticky top-0 z-40 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16 gap-4">
            <div className="flex items-center space-x-2">
              <GraduationCap className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
              <span className="text-xl font-semibold tracking-tight text-gray-900 dark:text-gray-100">{t('header.title')}</span>
              <span className="hidden sm:inline-flex rounded-full bg-gray-100 dark:bg-gray-700 px-3 py-1 text-xs font-medium text-gray-600 dark:text-gray-300">
                {pageTitle}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <LanguageSelector />
              <ThemeToggle />
              {role === 'teacher' && teacherSession && (
                <button
                  type="button"
                  onClick={handleTeacherLogout}
                  className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-gray-600 dark:text-gray-300 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100"
                >
                  <LogOut className="h-4 w-4" />
                  {t('header.signOut')}
                </button>
              )}
              {role === 'teacher' && (
                <a
                  href="/student"
                  className="rounded-lg px-3 py-2 text-sm font-medium text-gray-600 dark:text-gray-300 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100"
                >
                  {t('header.studentPage')}
                </a>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-12">
        {error && !needsRoomCode && (
          <div className="bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 px-4 py-3 rounded-lg mb-6 max-w-4xl mx-auto flex items-center">
            <span className="text-sm font-medium">{error}</span>
          </div>
        )}

        {loading && !needsRoomCode ? (
          <div className="flex justify-center items-center h-64">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600 dark:border-indigo-400"></div>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={contentKey}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
            >
              {needsRoomCode && (
                <AccessPanel
                  icon={<KeyRound className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />}
                  title={t('room.title')}
                  description={t('room.description')}
                >
                  <form onSubmit={handleRoomJoin} className="space-y-4">
                    <label className="block">
                      <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">{t('room.codeLabel')}</span>
                      <input
                        autoFocus
                        required
                        maxLength={40}
                        value={roomCodeDraft}
                        onChange={(e) => setRoomCodeDraft(e.target.value)}
                        className="w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 px-4 py-3 text-gray-900 dark:text-gray-100 outline-none transition-all focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
                        placeholder={t('room.codePlaceholder')}
                      />
                    </label>
                    {roomError && (
                      <p className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm font-medium text-red-700 dark:text-red-300">
                        {roomError}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={isJoiningRoom || !roomCodeDraft.trim()}
                      className="w-full rounded-lg bg-indigo-600 px-4 py-3 font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isJoiningRoom ? t('room.checking') : t('room.submit')}
                    </button>
                  </form>
                </AccessPanel>
              )}

              {!needsRoomCode && role === 'selector' && (
                <AccessPanel
                  icon={<GraduationCap className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />}
                  title={t('selector.title')}
                  description={t('selector.description')}
                >
                  <div className="grid gap-3">
                    <a
                      href="/student"
                      className="flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-3 font-medium text-white transition-colors hover:bg-indigo-700"
                    >
                      <UserRound className="h-4 w-4" />
                      {t('selector.continueStudent')}
                    </a>
                    <a
                      href="/teacher"
                      className="flex items-center justify-center gap-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 px-4 py-3 font-medium text-gray-700 dark:text-gray-300 transition-colors hover:bg-gray-50 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100"
                    >
                      <LockKeyhole className="h-4 w-4" />
                      {t('selector.continueTeacher')}
                    </a>
                  </div>
                </AccessPanel>
              )}

              {!needsRoomCode && role === 'student' && !isStudentIdentified && (
                <AccessPanel
                  icon={<UserRound className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />}
                  title={t('studentLogin.title')}
                  description={t('studentLogin.description')}
                >
                  <form onSubmit={handleStudentIdentification} className="space-y-4">
                    <label className="block">
                      <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">{t('studentLogin.nameLabel')}</span>
                      <input
                        autoFocus
                        required
                        maxLength={80}
                        value={studentNameDraft}
                        onChange={(e) => setStudentNameDraft(e.target.value)}
                        className="w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 px-4 py-3 text-gray-900 dark:text-gray-100 outline-none transition-all focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
                        placeholder={t('studentLogin.namePlaceholder')}
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={!studentNameDraft.trim()}
                      className="w-full rounded-lg bg-indigo-600 px-4 py-3 font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {t('studentLogin.submit')}
                    </button>
                  </form>
                </AccessPanel>
              )}

              {/* Above both boards, full width, before anything else on the
                  page. A correction that has to be scrolled to is a correction
                  the class asks about anyway. */}
              {/* The composer and the withdraw buttons hang on the teacher
                  route, not on a stored teacher session: a teacher who opens
                  the student page on the projector is looking at what the
                  class sees, and those buttons do not belong on that screen. */}
              {!needsRoomCode && (isStudentIdentified || isTeacherAuthenticated) && (
                <AnnouncementBoard
                  announcements={announcements}
                  teacherToken={isTeacherAuthenticated ? teacherSession?.token : undefined}
                  onPost={handlePostAnnouncement}
                  onRemove={handleRemoveAnnouncement}
                />
              )}

              {!needsRoomCode && (isStudentIdentified || isTeacherAuthenticated) && (
                <PollCard
                  state={pollState}
                  teacherToken={isTeacherAuthenticated ? teacherSession?.token : undefined}
                  onAnswer={answerPoll}
                  onOpen={handleOpenPoll}
                  onChange={handleChangePoll}
                  onRemove={handleRemovePoll}
                />
              )}


              {!needsRoomCode && role === 'student' && isStudentIdentified && (
                <StudentView
                  questions={questions}
                  roomName={room?.name || joinedRoom?.name}
                  studentName={studentName}
                  voteCounts={voteCounts}
                  myVotes={myVotes}
                  onToggleVote={toggleVote}
                  onSubmitQuestion={submitQuestion}
                  onChangeStudentName={() => {
                    window.localStorage.removeItem(STUDENT_NAME_KEY);
                    setStudentName('');
                    setStudentNameDraft(studentName);
                  }}
                />
              )}

              {!needsRoomCode && role === 'teacher' && !isTeacherAuthenticated && (
                <AccessPanel
                  icon={<LockKeyhole className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />}
                  title={t('teacherLogin.title')}
                  description={t('teacherLogin.description')}
                >
                  <form onSubmit={handleTeacherLogin} className="space-y-4">
                    <label className="block">
                      <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">{t('teacherLogin.passwordLabel')}</span>
                      <input
                        autoFocus
                        required
                        type="password"
                        value={teacherPassword}
                        onChange={(e) => setTeacherPassword(e.target.value)}
                        className="w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 px-4 py-3 text-gray-900 dark:text-gray-100 outline-none transition-all focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
                        placeholder={t('teacherLogin.passwordPlaceholder')}
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">{t('teacherLogin.nameLabel')}</span>
                      <input
                        maxLength={80}
                        value={teacherNameDraft}
                        onChange={(e) => setTeacherNameDraft(e.target.value)}
                        className="w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 px-4 py-3 text-gray-900 dark:text-gray-100 outline-none transition-all focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500"
                        placeholder={t('teacherLogin.namePlaceholder')}
                      />
                    </label>
                    {loginError && (
                      <p className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm font-medium text-red-700 dark:text-red-300">
                        {loginError}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={isLoggingIn || !teacherPassword.trim()}
                      className="w-full rounded-lg bg-indigo-600 px-4 py-3 font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isLoggingIn ? t('teacherLogin.validating') : t('teacherLogin.submit')}
                    </button>
                  </form>
                </AccessPanel>
              )}

              {!needsRoomCode && role === 'teacher' && isTeacherAuthenticated && (
                <TeacherView
                  questions={questions}
                  teacherName={teacherSession?.name}
                  teacherToken={teacherSession?.token}
                  roomSelector={teacherSession?.token ? (
                    <RoomSelector
                      teacherToken={teacherSession.token}
                      currentRoomId={joinedRoom?.id}
                      currentRoomName={joinedRoom?.name}
                      onSwitch={handleRoomSwitch}
                    />
                  ) : null}
                  voteCounts={voteCounts}
                  onSubmitAnswer={handleSubmitAnswer}
                  onEditAnswer={handleEditAnswer}
                  onClearBoard={handleClearBoard}
                />
              )}
            </motion.div>
          </AnimatePresence>
        )}

      </main>

      <div className="fixed bottom-4 right-4 z-50 flex flex-col space-y-2 pointer-events-none">
        <AnimatePresence>
          {notifications.map((notif) => (
            <motion.div
              key={notif.id}
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, x: 20 }}
              className="bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 px-5 py-3 rounded-xl shadow-lg border border-gray-800 dark:border-gray-300 flex items-center space-x-3 pointer-events-auto"
            >
              <Bell className="w-4 h-4 text-indigo-400 dark:text-indigo-600" />
              <span className="text-sm font-medium">{notif.message}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <footer className="flex h-[34px] shrink-0 items-center justify-between bg-black dark:bg-gray-950 px-3 text-xs font-semibold text-white">
        <span>{t('footer.text').replace('{version}', __APP_VERSION__)} <a href="https://github.com/Victor-477" target="_blank" rel="noopener noreferrer" className="underline hover:text-indigo-300 transition-colors">Victor Samuel</a></span>
      </footer>
    </div>
  );
}

function AccessPanel({
  icon,
  title,
  description,
  children
}: {
  icon: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-md rounded-2xl border border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800 p-6 shadow-sm">
      <div className="mb-6 flex items-start gap-3">
        <div className="rounded-xl bg-indigo-50 dark:bg-indigo-900/30 p-3">{icon}</div>
        <div>
          <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">{title}</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{description}</p>
        </div>
      </div>
      {children}
    </div>
  );
}
