import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Question } from '../types';
import { ArrowBigUp, CalendarRange, CheckCircle, Pencil, Reply, UserRound, History, Eraser, FileText, Sheet, Wrench, ChevronDown, QrCode } from 'lucide-react';
import { RoomQrDialog } from './RoomQrDialog';
import { VoteCount } from './VoteButton';
import { TopicInsights } from './TopicInsights';
import { SummaryPanel } from './SummaryPanel';
import { PeriodReportDialog } from './PeriodReportDialog';

import { withRoomHeaders } from '../lib/room';
import { useI18n } from '../i18n/I18nContext';
import { motion, AnimatePresence } from 'motion/react';

interface TeacherViewProps {
  questions: Question[];
  teacherName?: string;
  /** Bearer token for the export endpoints, which require teacher access. */
  teacherToken?: string;
  /** The room picker, rendered beside the filter. */
  roomSelector?: React.ReactNode;
  /** Vote count per question id, for the badge and the "most asked" order. */
  voteCounts: Record<string, number>;
  onSubmitAnswer: (id: string, answer: string) => Promise<void>;
  onEditAnswer: (id: string, answer: string) => Promise<void>;
  onClearBoard: () => Promise<void>;
}

export function TeacherView({ questions, teacherName, teacherToken, roomSelector, voteCounts, onSubmitAnswer, onEditAnswer, onClearBoard }: TeacherViewProps) {
  const { t, formatDate } = useI18n();
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [answerText, setAnswerText] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [filter, setFilter] = useState<'pending' | 'answered' | 'all'>('pending');
  // Newest first is the default and stays the default: it is what a teacher
  // following a lesson expects. Most-voted is a second way of looking at the
  // same board, for the moment a teacher has five minutes left and has to
  // pick which question to answer.
  const [byVotes, setByVotes] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [showPrevious, setShowPrevious] = useState<Record<string, boolean>>({});
  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const toolsRef = useRef<HTMLDivElement>(null);

  // Clicking anywhere else closes the menu, so it never sits open over the
  // board while the teacher reads a question behind it.
  useEffect(() => {
    if (!toolsOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (toolsRef.current && !toolsRef.current.contains(event.target as Node)) {
        setToolsOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setToolsOpen(false);
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [toolsOpen]);

  const filteredQuestions = useMemo(() => {
    let result = questions.slice().reverse();
    if (filter === 'pending') {
      result = result.filter(q => !q.answer);
    } else if (filter === 'answered') {
      result = result.filter(q => q.answer);
    }
    if (byVotes) {
      // Ties keep the order they already had, which is newest first, so an
      // unvoted board does not shuffle itself when the button is pressed.
      result = result
        .map((q, index) => ({ q, index }))
        .sort((a, b) => ((voteCounts[b.q.id] ?? 0) - (voteCounts[a.q.id] ?? 0)) || (a.index - b.index))
        .map((entry) => entry.q);
    }
    return result;
  }, [questions, filter, byVotes, voteCounts]);

  const handleAnswerSubmit = async (id: string) => {
    if (!answerText.trim()) return;
    setIsSubmitting(true);
    try {
      await onSubmitAnswer(id, answerText.trim());
      setAnsweringId(null);
      setAnswerText('');
    } catch (err) {
      console.error(err);
      alert(t('teacher.submitError'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditSubmit = async (id: string) => {
    if (!answerText.trim()) return;
    setIsSubmitting(true);
    try {
      await onEditAnswer(id, answerText.trim());
      setEditingId(null);
      setAnswerText('');
    } catch (err) {
      console.error(err);
      alert(t('teacher.editError'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const startEditing = (question: Question) => {
    setEditingId(question.id);
    setAnsweringId(null);
    setAnswerText(question.answer ?? '');
  };

  const cancelEditing = () => {
    setEditingId(null);
    setAnswerText('');
  };

  const handleClearBoard = async () => {
    if (!window.confirm(t('teacher.clearBoardConfirm', { count: questions.length }))) return;

    setIsClearing(true);
    try {
      await onClearBoard();
    } catch (err) {
      console.error(err);
      alert(t('teacher.clearBoardError'));
    } finally {
      setIsClearing(false);
    }
  };

  /**
   * Downloads an export.
   *
   * These endpoints used to be reachable only from the Electron panel, so a
   * teacher running the board in the browser — which is how the hosted
   * deployment is used — had no way to take the class away with them.
   *
   * The file cannot be fetched by pointing the browser at the URL: the
   * endpoints authenticate with a Bearer token, and a plain navigation sends no
   * headers. So the response is read as a blob and handed to a temporary link.
   */
  const downloadExport = async (kind: 'pdf' | 'xlsx') => {
    if (!teacherToken) return;

    setExporting(kind);
    try {
      const path = kind === 'pdf' ? '/api/questions/export/pdf' : '/api/questions/export';
      // With the room token, or the export is of the main board rather than
      // the class whose questions are on screen.
      const res = await fetch(`${path}${includeArchived ? '?all=1' : ''}`, {
        headers: withRoomHeaders({ Authorization: `Bearer ${teacherToken}` })
      });
      if (!res.ok) {
        throw new Error(res.status === 401 ? 'Teacher access has expired' : `Export failed (${res.status})`);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().slice(0, 10);
      const link = document.createElement('a');
      link.href = url;
      link.download = `qa-log-${stamp}.${kind}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Revoked on the next tick: Safari cancels the download if the object URL
      // disappears while the click is still being handled.
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (err) {
      console.error(err);
      alert(t('teacher.exportError'));
    } finally {
      setExporting(null);
    }
  };

  const pendingCount = questions.filter(q => !q.answer).length;

  return (
    <div className="max-w-4xl mx-auto w-full">
      <div className="flex flex-col md:flex-row md:items-center justify-between mb-8 space-y-4 md:space-y-0">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">{t('teacher.dashboard')}</h2>
            {teacherName && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 dark:bg-indigo-900/30 px-3 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300">
                <UserRound className="h-3.5 w-3.5" />
                {teacherName}
              </span>
            )}
          </div>
          <p className="text-gray-500 dark:text-gray-400 text-sm mt-1">{t('teacher.pendingCount', { count: pendingCount })}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {roomSelector}
          {/*
            Export and clear live in one menu instead of three buttons in the
            header. They are occasional, end-of-class actions, and side by side
            with the filter they crowded the row on a laptop and pushed the
            filter onto a second line. Behind one control the filter — which the
            teacher uses constantly — keeps its place.
          */}
          <div className="relative" ref={toolsRef}>
            <button
              type="button"
              onClick={() => setToolsOpen(prev => !prev)}
              aria-haspopup="menu"
              aria-expanded={toolsOpen}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-200 dark:border-gray-600 px-3 py-1.5 text-sm font-medium text-gray-600 dark:text-gray-300 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100"
            >
              <Wrench className="h-4 w-4" />
              {t('teacher.tools')}
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${toolsOpen ? 'rotate-180' : ''}`} />
            </button>

            {toolsOpen && (
              <div
                role="menu"
                className="absolute right-0 z-20 mt-2 w-64 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-1.5 shadow-lg"
              >
                {teacherToken && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setToolsOpen(false); setQrOpen(true); }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-gray-600 dark:text-gray-300 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100"
                    >
                      <QrCode className="h-4 w-4" />
                      {t('qr.menu')}
                    </button>
                    <div className="my-1.5 border-t border-gray-200 dark:border-gray-700" />
                    <p className="px-2.5 pt-1.5 pb-1 text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
                      {t('teacher.exportSection')}
                    </p>
                    <label className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-gray-600 dark:text-gray-300 select-none cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-700">
                      <input
                        type="checkbox"
                        checked={includeArchived}
                        onChange={(e) => setIncludeArchived(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-gray-300 dark:border-gray-600"
                      />
                      {t('teacher.exportIncludeArchived')}
                    </label>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => downloadExport('pdf')}
                      disabled={exporting !== null}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-gray-600 dark:text-gray-300 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <FileText className="h-4 w-4" />
                      {exporting === 'pdf' ? t('teacher.exporting') : t('teacher.exportPdf')}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => downloadExport('xlsx')}
                      disabled={exporting !== null}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-gray-600 dark:text-gray-300 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Sheet className="h-4 w-4" />
                      {exporting === 'xlsx' ? t('teacher.exporting') : t('teacher.exportXls')}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setToolsOpen(false); setReportOpen(true); }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-gray-600 dark:text-gray-300 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-900 dark:hover:text-gray-100"
                    >
                      <CalendarRange className="h-4 w-4" />
                      {t('report.menu')}
                    </button>
                    <div className="my-1.5 border-t border-gray-200 dark:border-gray-700" />
                  </>
                )}
                {/*
                  Clearing is the one action here that changes the board, so it
                  sits apart from the exports and carries the warning colour.
                */}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setToolsOpen(false); void handleClearBoard(); }}
                  disabled={isClearing || questions.length === 0}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-red-600 dark:text-red-400 transition-colors hover:bg-red-50 dark:hover:bg-red-900/20 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Eraser className="h-4 w-4" />
                  {t('teacher.clearBoard')}
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setByVotes(v => !v)}
            aria-pressed={byVotes}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
              byVotes
                ? 'border-indigo-300 dark:border-indigo-600 bg-indigo-100 dark:bg-indigo-900/40 text-indigo-800 dark:text-indigo-200'
                : 'border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:border-indigo-300'
            }`}
          >
            <ArrowBigUp className={`h-4 w-4 ${byVotes ? 'fill-current' : ''}`} />
            {t('teacher.sortByVotes')}
          </button>

          <div className="flex bg-gray-100 dark:bg-gray-700 p-1 rounded-lg">
          {(['pending', 'answered', 'all'] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors ${
                filter === f
                  ? 'bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 shadow-sm'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              {f === 'pending' ? t('teacher.filterPending') : f === 'answered' ? t('teacher.filterAnswered') : t('teacher.filterAll')}
            </button>
          ))}
          </div>
        </div>
      </div>

      {teacherToken && (
        <TopicInsights
          teacherToken={teacherToken}
          revision={`${questions.length}:${questions.filter(q => q.answer).length}`}
          includeArchived={includeArchived}
        />
      )}

      {teacherToken && <SummaryPanel teacherToken={teacherToken} includeArchived={includeArchived} />}

      <div className="space-y-6">
        <AnimatePresence mode="popLayout">
          {filteredQuestions.length === 0 ? (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="text-center py-16 bg-white dark:bg-gray-800 border border-gray-100 dark:border-gray-700 rounded-2xl shadow-sm"
            >
              <CheckCircle className="w-12 h-12 text-green-400 mx-auto mb-3" />
              <p className="text-lg font-medium text-gray-900 dark:text-gray-100">{t('teacher.allCaughtUp')}</p>
              <p className="text-gray-500 dark:text-gray-400">{t('teacher.noMatching')}</p>
            </motion.div>
          ) : (
            filteredQuestions.map((question) => (
              <motion.div
                layout
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                key={question.id}
                className={`bg-white dark:bg-gray-800 rounded-2xl shadow-sm border p-6 ${
                  !question.answer ? 'border-primary/20 border-l-4 border-l-indigo-500' : 'border-gray-100 dark:border-gray-700'
                }`}
              >
                <div className="flex justify-between gap-4 items-start mb-4">
                  <div className="flex flex-wrap gap-2 items-center">
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-indigo-100 dark:bg-indigo-900/40 text-indigo-800 dark:text-indigo-300">
                      {t('teacher.topic')} {question.topicNumber}
                    </span>
                    <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{t('teacher.studentLabel')} {question.studentName}</span>
                    <span className="text-xs text-gray-400 dark:text-gray-500">{formatDate(question.createdAt)}</span>
                    <VoteCount votes={voteCounts[question.id] ?? 0} />
                  </div>
                  {!question.answer && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300">
                      {t('teacher.pending')}
                    </span>
                  )}
                </div>

                <p className="text-gray-900 dark:text-gray-100 text-base mb-6 leading-relaxed bg-gray-50 dark:bg-gray-900 p-4 rounded-lg border border-gray-100 dark:border-gray-700 whitespace-pre-wrap">
                  {question.text}
                </p>

                {/* --- ANSWERED: show answer + Edit button --- */}
                {question.answer && editingId !== question.id ? (
                  <div className="pl-4 border-l-2 border-indigo-200 dark:border-indigo-700 mt-4">
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">{t('teacher.answerLabel')}</h4>
                      <button
                        onClick={() => startEditing(question)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors rounded-md px-2 py-1 hover:bg-indigo-50 dark:hover:bg-indigo-900/30"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        {t('teacher.editButton')}
                      </button>
                    </div>
                    <p className="text-gray-800 dark:text-gray-200 text-sm whitespace-pre-wrap">{question.answer}</p>
                    {question.answeredBy && (
                      <p className="mt-3 text-xs font-medium text-gray-500 dark:text-gray-400">{t('teacher.answeredBy')} {question.answeredBy}</p>
                    )}
                    {question.previousAnswer && (
                      <div className="mt-3 pt-3 border-t border-indigo-100/30 dark:border-indigo-800/30 flex flex-col gap-2">
                        <button
                          type="button"
                          onClick={() => setShowPrevious(prev => ({ ...prev, [question.id]: !prev[question.id] }))}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 transition-colors w-fit px-2 py-1 rounded-md hover:bg-indigo-50 dark:hover:bg-indigo-900/30"
                        >
                          <History className="h-3.5 w-3.5" />
                          {showPrevious[question.id] ? t('teacher.hidePrevious') : t('teacher.showPrevious')}
                        </button>
                        {showPrevious[question.id] && (
                          <div className="bg-gray-50 dark:bg-gray-900 rounded-lg p-3 border border-gray-100 dark:border-gray-700 mt-1">
                            <p className="text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-1">{t('teacher.previousVersion')}</p>
                            <p className="text-gray-600 dark:text-gray-400 whitespace-pre-wrap text-sm">{question.previousAnswer}</p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : editingId === question.id ? (
                  /* --- EDITING MODE --- */
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    className="mt-4 space-y-3"
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <Pencil className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      <span className="text-sm font-semibold text-amber-700 dark:text-amber-300">{t('teacher.editingAnswer')}</span>
                    </div>
                    <textarea
                      autoFocus
                      rows={4}
                      maxLength={1000}
                      value={answerText}
                      onChange={(e) => setAnswerText(e.target.value)}
                      placeholder={t('teacher.editPlaceholder')}
                      className="w-full px-4 py-3 bg-white dark:bg-gray-700 border border-amber-300 dark:border-amber-600 rounded-lg focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none resize-none text-sm text-gray-900 dark:text-gray-100 dark:placeholder-gray-500"
                    />
                    <div className="flex justify-end space-x-2">
                      <button
                        onClick={cancelEditing}
                        className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors"
                      >
                        {t('teacher.cancel')}
                      </button>
                      <button
                        onClick={() => handleEditSubmit(question.id)}
                        disabled={isSubmitting || !answerText.trim()}
                        className="flex items-center space-x-2 px-4 py-2 text-sm font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors disabled:opacity-50"
                      >
                        <span>{t('teacher.saveChanges')}</span>
                        <Pencil className="w-4 h-4 ml-1" />
                      </button>
                    </div>
                  </motion.div>
                ) : answeringId === question.id ? (
                  /* --- ANSWERING MODE (new answer) --- */
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    className="mt-4 space-y-3"
                  >
                    <textarea
                      autoFocus
                      rows={4}
                      maxLength={1000}
                      value={answerText}
                      onChange={(e) => setAnswerText(e.target.value)}
                      placeholder={t('teacher.answerPlaceholder')}
                      className="w-full px-4 py-3 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none resize-none text-sm text-gray-900 dark:text-gray-100 dark:placeholder-gray-500"
                    />
                    <div className="flex justify-end space-x-2">
                      <button
                        onClick={() => {
                          setAnsweringId(null);
                          setAnswerText('');
                        }}
                        className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors"
                      >
                        {t('teacher.cancel')}
                      </button>
                      <button
                        onClick={() => handleAnswerSubmit(question.id)}
                        disabled={isSubmitting || !answerText.trim()}
                        className="flex items-center space-x-2 px-4 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors disabled:opacity-50"
                      >
                        <span>{t('teacher.submitAnswer')}</span>
                        <Reply className="w-4 h-4 ml-1" />
                      </button>
                    </div>
                  </motion.div>
                ) : (
                  /* --- NOT ANSWERED: show Answer Question button --- */
                  <button
                    onClick={() => {
                      setAnsweringId(question.id);
                      setEditingId(null);
                      setAnswerText('');
                    }}
                    className="mt-2 inline-flex items-center space-x-2 text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors"
                  >
                    <Reply className="w-4 h-4" />
                    <span>{t('teacher.answerQuestion')}</span>
                  </button>
                )}
              </motion.div>
            ))
          )}
        </AnimatePresence>
      </div>

      {qrOpen && teacherToken && (
        <RoomQrDialog teacherToken={teacherToken} onClose={() => setQrOpen(false)} />
      )}

      {reportOpen && teacherToken && (
        <PeriodReportDialog teacherToken={teacherToken} onClose={() => setReportOpen(false)} />
      )}

    </div>
  );
}
