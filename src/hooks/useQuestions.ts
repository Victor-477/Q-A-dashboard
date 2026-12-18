import { useEffect, useState, useCallback } from 'react';
import { Announcement, PollState, Question } from '../types';

import { useI18n } from '../i18n/I18nContext';
import { clearRoomToken, eventsUrl, getRoomToken, withRoomHeaders, withVoterHeaders } from '../lib/room';

// Per-tab cache, so switching locales back and forth does not re-request.
// The server keeps its own shared cache; this one only avoids round trips.
const translationCache = new Map<string, string>();

/**
 * Translates a batch of strings through our own server.
 *
 * This used to call translate.googleapis.com directly from the browser, which
 * meant an undocumented endpoint, every student's device sending the class's
 * questions to Google, and thirty devices requesting the same strings. The
 * server now owns the provider and the cache; it answers 404 when no provider
 * is configured, in which case the originals are returned unchanged.
 */
/**
 * Asks the stream endpoint what it thinks of this device, without holding the
 * stream open.
 *
 * EventSource reports every failure as the same bare `error` event, so a
 * rejected room token and a server that merely blipped look identical. `fetch`
 * resolves as soon as the response headers arrive, which is all we need; the
 * body is aborted immediately so this does not leave a second stream running.
 */
async function roomTokenRejected(): Promise<boolean> {
  const controller = new AbortController();
  try {
    const res = await fetch(eventsUrl(), {
      headers: withRoomHeaders(),
      signal: controller.signal
    });
    return res.status === 403;
  } catch {
    // Offline, or the server is down. Not a token problem: keep retrying.
    return false;
  } finally {
    controller.abort();
  }
}

async function translateBatch(texts: string[], targetLocale: string): Promise<string[]> {
  if (texts.length === 0) return texts;

  const target = targetLocale || 'en';
  try {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts, target })
    });
    if (!res.ok) throw new Error(`Translation failed (${res.status})`);

    const data = await res.json();
    if (!Array.isArray(data.translations) || data.translations.length !== texts.length) {
      throw new Error('Malformed translation response');
    }
    return data.translations.map((value: unknown, index: number) =>
      typeof value === 'string' && value ? value : texts[index]
    );
  } catch (err) {
    console.warn('Translation unavailable, showing the original text:', err);
    return texts;
  }
}

export function useQuestions() {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [translatedQuestions, setTranslatedQuestions] = useState<Question[]>([]);
  // Notices pinned above the board. The server sends the whole list every time
  // one changes, so this is a plain replace -- there is no delta to merge.
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  // Vote counts by question id, and the subset this device cast. Kept beside
  // the questions rather than inside them: a count is not part of what the
  // student wrote, and keeping it out means a vote never rewrites a question.
  const [voteCounts, setVoteCounts] = useState<Record<string, number>>({});
  const [myVotes, setMyVotes] = useState<string[]>([]);
  const [pollState, setPollState] = useState<PollState>({ poll: null, counts: null, total: 0, mine: null });

  const [translatedAnnouncements, setTranslatedAnnouncements] = useState<Announcement[]>([]);
  // Starts false: translation is opt-in server-side, so nothing is requested
  // until /api/config confirms a provider is configured.
  const [autoTranslateEnabled, setAutoTranslateEnabled] = useState(false);
  // Whether this server is published with a room code. Reported by /api/config.
  const [requiresRoomCode, setRequiresRoomCode] = useState(false);

  /**
   * The room this device is connected to, as the server names it on every
   * connect. Kept here rather than read back from localStorage so that a room
   * the teacher renames is correct on screen without a reload.
   */
  const [room, setRoom] = useState<{ id: string; name: string } | null>(null);
  // The stream must not open before /api/config has answered, or a gated server
  // answers 403 and the client shows a connection error instead of the form.
  const [configLoaded, setConfigLoaded] = useState(false);
  // Bumped when the student enters the code, to (re)open the stream.
  const [roomJoins, setRoomJoins] = useState(0);
  // Bumped when the server turns this device away. The app watches it to put
  // the room code screen back up: forgetting the stored token is not enough on
  // its own, because App.tsx keeps the token it read at mount in its own state.
  const [roomRejections, setRoomRejections] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<{ id: string; message: string }[]>([]);
  const { t, locale } = useI18n();

  const addNotification = useCallback((message: string) => {
    const id = Math.random().toString(36).substring(2, 9);
    setNotifications(prev => [...prev, { id, message }]);
    setTimeout(() => {
      setNotifications(prev => prev.filter(n => n.id !== id));
    }, 5000);
  }, []);

  /**
   * Forgets this device's room token and sends the app back to the code screen.
   *
   * A device that was admitted can stop being admitted while the board is open:
   * the token expires on its own (QA_ROOM_TTL_HOURS) and the teacher can rotate
   * the code mid-class.
   */
  const rejectRoomToken = useCallback(() => {
    clearRoomToken();
    setRoomRejections(count => count + 1);
  }, []);

  // Fetch translation configuration from server on load
  useEffect(() => {
    fetch('/api/config')
      .then(res => {
        if (res.ok) return res.json();
        throw new Error('Not OK');
      })
      .then(data => {
        setAutoTranslateEnabled(data.enableAutoTranslate === true);
        setRequiresRoomCode(data.requiresRoomCode === true);
      })
      .catch(err => {
        console.warn('Failed to load server config:', err);
      })
      .finally(() => setConfigLoaded(true));
  }, []);

  // SSE event source subscription
  useEffect(() => {
    if (!configLoaded) {
      return;
    }

    // A gated server would answer 403 here. Stay disconnected and let the app
    // render the room code form instead of a reconnect loop.
    if (requiresRoomCode && !getRoomToken()) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    let eventSource: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;

    const connect = () => {
      if (cancelled) return;

      const es = new EventSource(eventsUrl());
      eventSource = es;

      es.addEventListener('init', (e) => {
        const data = JSON.parse(e.data);
        setQuestions(data);
        setLoading(false);
        setError(null);
        attempt = 0;
      });

      es.addEventListener('room_info', (e) => {
        const data = JSON.parse(e.data);
        setRoom({ id: data.id, name: typeof data.name === 'string' ? data.name : '' });
      });

      es.addEventListener('poll', (e) => {
        const data = JSON.parse(e.data);
        // A broadcast carries no `mine`, because it goes to the whole room.
        // Keeping the answer this device already knows is its own is the
        // difference between a tally update and the board forgetting what
        // the student just picked.
        setPollState(prev => ({
          poll: data.poll ?? null,
          counts: data.counts ?? null,
          total: data.total ?? 0,
          mine: 'mine' in data ? data.mine : (data.poll?.id === prev.poll?.id ? prev.mine : null)
        }));
      });

      es.addEventListener('votes', (e) => {
        const data = JSON.parse(e.data);
        setVoteCounts(data?.counts ?? {});
        setMyVotes(Array.isArray(data?.mine) ? data.mine : []);
      });

      es.addEventListener('question_voted', (e) => {
        const data = JSON.parse(e.data);
        setVoteCounts(prev => ({ ...prev, [data.id]: data.votes }));
      });


      es.addEventListener('announcements', (e) => {
        const data = JSON.parse(e.data);
        setAnnouncements(Array.isArray(data) ? data : []);
      });

      es.addEventListener('new_question', (e) => {
        const data = JSON.parse(e.data);
        setQuestions(prev => {
          if (prev.some(q => q.id === data.id)) return prev;
          return [...prev, data];
        });
        addNotification(t('notify.newQuestion', { topic: data.topicNumber }));
      });

      es.addEventListener('question_answered', (e) => {
        const data = JSON.parse(e.data);
        setQuestions(prev => prev.map(q => q.id === data.id ? data : q));
        addNotification(t('notify.questionAnswered', { topic: data.topicNumber }));
      });

      es.addEventListener('question_answer_edited', (e) => {
        const data = JSON.parse(e.data);
        setQuestions(prev => prev.map(q => q.id === data.id ? data : q));
        addNotification(t('notify.answerEdited', { topic: data.topicNumber }));
      });

      es.addEventListener('board_cleared', () => {
        setQuestions([]);
        setVoteCounts({});
        setMyVotes([]);
        addNotification(t('notify.boardCleared'));
      });

      es.onerror = () => {
        if (cancelled) return;

        // The browser retries by itself after a dropped connection, and the
        // message is true while it does.
        if (es.readyState === EventSource.CONNECTING) {
          setError(t('error.sseConnection'));
          return;
        }

        // CLOSED: the response was not a 2xx event-stream, so the browser has
        // given up for good. Before this, the board sat there promising to
        // reconnect while nothing was reconnecting, and only a reload fixed it.
        es.close();
        void recover();
      };
    };

    const recover = async () => {
      if (cancelled) return;

      if (await roomTokenRejected()) {
        if (cancelled) return;
        // No amount of retrying will get this device back in.
        setError(null);
        setLoading(false);
        rejectRoomToken();
        return;
      }
      if (cancelled) return;

      setError(t('error.sseConnection'));
      attempt += 1;
      // Back off to 30s, with jitter: a class is thirty devices that all lost
      // the same server at the same instant, and they must not come back in
      // lockstep.
      const ceiling = Math.min(30_000, 1_000 * 2 ** (attempt - 1));
      retryTimer = setTimeout(connect, ceiling / 2 + Math.random() * (ceiling / 2));
    };

    connect();

    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      eventSource?.close();
    };
  }, [addNotification, configLoaded, rejectRoomToken, requiresRoomCode, roomJoins, t]);

  // Translate the board whenever it changes or the locale does.
  useEffect(() => {
    let active = true;

    if (!autoTranslateEnabled) {
      setTranslatedQuestions(questions);
      setTranslatedAnnouncements(announcements);
      return;
    }

    async function translateAll() {
      // Collect every distinct string still missing from the cache, so one
      // request covers the whole board instead of one request per field.
      const pending: string[] = [];
      const seen = new Set<string>();

      const sources: (string | undefined)[] = [];
      for (const q of questions) {
        sources.push(q.text, q.answer);
      }
      // A notice is read by the same students as the questions are, so leaving
      // it in the teacher's language while the board around it is translated
      // would be the one untranslated thing on screen.
      for (const a of announcements) {
        sources.push(a.text);
      }

      for (const value of sources) {
        if (!value) continue;
        const key = `${value}::${locale}`;
        if (translationCache.has(key) || seen.has(key)) continue;
        seen.add(key);
        pending.push(value);
      }

      if (pending.length > 0) {
        const translations = await translateBatch(pending, locale);
        if (!active) return;
        pending.forEach((original, index) => {
          translationCache.set(`${original}::${locale}`, translations[index]);
        });
      }

      const translated = questions.map((q) => ({
        ...q,
        text: q.text ? translationCache.get(`${q.text}::${locale}`) ?? q.text : q.text,
        answer: q.answer ? translationCache.get(`${q.answer}::${locale}`) ?? q.answer : q.answer,
      }));

      const translatedNotices = announcements.map((a) => ({
        ...a,
        text: translationCache.get(`${a.text}::${locale}`) ?? a.text
      }));

      if (active) {
        setTranslatedQuestions(translated);
        setTranslatedAnnouncements(translatedNotices);
      }
    }

    translateAll();

    return () => {
      active = false;
    };
  }, [questions, announcements, locale, autoTranslateEnabled]);

  const submitQuestion = async (topicNumber: string, text: string, studentName: string) => {
    const res = await fetch('/api/questions', {
      method: 'POST',
      headers: withRoomHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ topicNumber, text, studentName })
    });
    if (!res.ok) {
      if (res.status === 403) {
        // The room code was rotated or the token expired: ask for it again.
        rejectRoomToken();
        throw new Error('Room code required');
      }
      if (res.status === 429) {
        throw new Error('Too many questions');
      }
      throw new Error('Could not submit question');
    }
  };

  const submitAnswer = async (id: string, answer: string, teacherToken: string) => {
    const res = await fetch(`/api/questions/${id}/answer`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`
      },
      body: JSON.stringify({ answer })
    });
    if (!res.ok) {
      throw new Error(res.status === 401 ? 'Teacher access has expired' : 'Could not submit answer');
    }
  };

  const editAnswer = async (id: string, answer: string, teacherToken: string) => {
    const res = await fetch(`/api/questions/${id}/answer`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`
      },
      body: JSON.stringify({ answer })
    });
    if (!res.ok) {
      throw new Error(res.status === 401 ? 'Teacher access has expired' : 'Could not edit answer');
    }
  };

  const clearBoard = async (teacherToken: string) => {
    // The room token decides which board is cleared. Without it the server
    // falls back to the main board, so the class on screen stayed full while
    // a board nobody was looking at was the one archived.
    const res = await fetch('/api/questions', {
      method: 'DELETE',
      headers: withRoomHeaders({ Authorization: `Bearer ${teacherToken}` })
    });
    if (!res.ok) {
      throw new Error(res.status === 401 ? 'Teacher access has expired' : 'Could not clear the board');
    }
  };

  /**
   * Casts or withdraws this device's vote.
   *
   * The count on screen is moved before the request goes out and corrected
   * from the server's answer, because a student tapping a button on a phone
   * in classroom wifi should not watch it do nothing for half a second. The
   * server's number always wins: it is counting rows, this is guessing.
   */
  const toggleVote = async (id: string) => {
    const voted = myVotes.includes(id);
    const delta = voted ? -1 : 1;

    setMyVotes(prev => (voted ? prev.filter(x => x !== id) : [...prev, id]));
    setVoteCounts(prev => ({ ...prev, [id]: Math.max(0, (prev[id] ?? 0) + delta) }));

    try {
      const res = await fetch(`/api/questions/${id}/vote`, {
        method: voted ? 'DELETE' : 'POST',
        headers: withVoterHeaders()
      });
      if (!res.ok) throw new Error(`Vote failed (${res.status})`);
      const data = await res.json();
      setVoteCounts(prev => ({ ...prev, [id]: data.votes }));
      setMyVotes(prev => {
        const without = prev.filter(x => x !== id);
        return data.voted ? [...without, id] : without;
      });
    } catch (err) {
      // Put the button back where it was. A vote that did not reach the
      // server must not stay lit, or the student believes it counted.
      setMyVotes(prev => (voted ? [...prev.filter(x => x !== id), id] : prev.filter(x => x !== id)));
      setVoteCounts(prev => ({ ...prev, [id]: Math.max(0, (prev[id] ?? 0) - delta) }));
      console.warn('Could not register the vote:', err);
    }
  };

  const answerPoll = async (optionIndex: number) => {
    const poll = pollState.poll;
    if (!poll) return;

    const res = await fetch(`/api/polls/${poll.id}/vote`, {
      method: 'POST',
      headers: withVoterHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ optionIndex })
    });
    if (!res.ok) {
      throw new Error(res.status === 409 ? 'This poll is closed' : 'Could not record the answer');
    }
    setPollState(await res.json());
  };

  const openPoll = async (question: string, options: string[], teacherToken: string) => {
    const res = await fetch('/api/polls', {
      method: 'POST',
      headers: withRoomHeaders({ 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` }),
      body: JSON.stringify({ question, options })
    });
    if (!res.ok) {
      throw new Error(res.status === 401 ? 'Teacher access has expired' : 'Could not open the poll');
    }
  };

  const changePoll = async (
    id: string,
    fields: { status?: 'open' | 'closed'; showResults?: boolean },
    teacherToken: string
  ) => {
    const res = await fetch(`/api/polls/${id}`, {
      method: 'PATCH',
      headers: withRoomHeaders({ 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` }),
      body: JSON.stringify(fields)
    });
    if (!res.ok) {
      throw new Error(res.status === 401 ? 'Teacher access has expired' : 'Could not update the poll');
    }
  };

  const removePoll = async (id: string, teacherToken: string) => {
    const res = await fetch(`/api/polls/${id}`, {
      method: 'DELETE',
      headers: withRoomHeaders({ Authorization: `Bearer ${teacherToken}` })
    });
    if (!res.ok) {
      throw new Error(res.status === 401 ? 'Teacher access has expired' : 'Could not remove the poll');
    }
  };


  const postAnnouncement = async (topicNumber: string, text: string, teacherToken: string) => {
    // The room token as well as the teacher token: the server reads the room
    // off the token this device holds, so without it the notice is pinned to
    // the main board instead of the class on screen.
    const res = await fetch('/api/announcements', {
      method: 'POST',
      headers: withRoomHeaders({
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`
      }),
      body: JSON.stringify({ topicNumber, text })
    });
    if (!res.ok) {
      throw new Error(res.status === 401 ? 'Teacher access has expired' : 'Could not post the notice');
    }
  };

  const removeAnnouncement = async (id: string, teacherToken: string) => {
    const res = await fetch(`/api/announcements/${id}`, {
      method: 'DELETE',
      headers: withRoomHeaders({ Authorization: `Bearer ${teacherToken}` })
    });
    if (!res.ok) {
      throw new Error(res.status === 401 ? 'Teacher access has expired' : 'Could not remove the notice');
    }
  };

  /** Called after the student enters the room code, to open the stream. */
  const notifyRoomJoined = useCallback(() => {
    setLoading(true);
    setError(null);
    setRoomJoins(count => count + 1);
  }, []);

  return { questions: translatedQuestions, announcements: translatedAnnouncements, voteCounts, myVotes, toggleVote, pollState, answerPoll, openPoll, changePoll, removePoll, room, loading, error, notifications, requiresRoomCode, roomRejections, notifyRoomJoined, submitQuestion, submitAnswer, editAnswer, clearBoard, postAnnouncement, removeAnnouncement };

}
