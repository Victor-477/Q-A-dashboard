import { DatabaseSync } from "node:sqlite";
import fs from "fs";
import path from "path";

export interface Question {
  id: string;
  /** The topic as the student wrote it: "3", "1.5", "2.3.1". Kept verbatim. */
  topicNumber: string;
  studentName: string;
  text: string;
  answer?: string;
  previousAnswer?: string;
  answeredBy?: string;
  createdAt: string;
  answeredAt?: string;
}

type Row = Record<string, any>;

let db: DatabaseSync | null = null;

// Resolve the folder that holds the database file.
// The Electron panel passes QA_DATA_DIR so the data survives the portable
// executable being re-extracted on every launch.
function resolveDataDir() {
  const configured = process.env.QA_DATA_DIR?.trim();
  return configured ? path.resolve(configured) : path.join(process.cwd(), "data");
}

function requireDb() {
  if (!db) {
    throw new Error("Database has not been initialised. Call initDatabase() first.");
  }
  return db;
}

function toQuestion(row: Row): Question {
  return {
    id: String(row.id),
    topicNumber: String(row.topic_number),
    studentName: String(row.student_name),
    text: String(row.text),
    answer: row.answer ?? undefined,
    previousAnswer: row.previous_answer ?? undefined,
    answeredBy: row.answered_by ?? undefined,
    createdAt: String(row.created_at),
    answeredAt: row.answered_at ?? undefined
  };
}

/**
 * Open (or create) the database and make sure the schema is in place.
 * Returns the absolute path of the database file.
 */
export function initDatabase() {
  const dir = resolveDataDir();
  fs.mkdirSync(dir, { recursive: true });

  const file = path.join(dir, "qa-board.db");
  db = new DatabaseSync(file);

  // WAL keeps reads from blocking writes, which matters because every answer
  // is written while dozens of SSE clients are being served.
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS questions (
      id              TEXT PRIMARY KEY,
      topic_number    TEXT NOT NULL,
      student_name    TEXT NOT NULL,
      text            TEXT NOT NULL,
      answer          TEXT,
      previous_answer TEXT,
      answered_by     TEXT,
      created_at      TEXT NOT NULL,
      answered_at     TEXT,
      archived        INTEGER NOT NULL DEFAULT 0
    )
  `);

  migrateTopicNumberToText();

  db.exec("CREATE INDEX IF NOT EXISTS idx_questions_archived ON questions (archived, created_at)");

  // Teacher sessions live here rather than in a Map so a restart does not log
  // the teacher out mid-class. Unlike the questions table they expire, so a
  // stolen or forgotten token stops working on its own.
  db.exec(`
    CREATE TABLE IF NOT EXISTS teacher_sessions (
      token      TEXT PRIMARY KEY,
      name       TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )
  `);

  db.exec("CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON teacher_sessions (expires_at)");

  // Small key/value table for values that must survive a restart but are not
  // questions, such as the generated teacher password.
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);

  purgeExpiredSessions();

  return file;
}

// ---------------------------------------------------------------- settings

export function readSetting(key: string): string | null {
  const row = requireDb().prepare("SELECT value FROM settings WHERE key = ?").get(key) as Row | undefined;
  return row?.value ?? null;
}

export function writeSetting(key: string, value: string) {
  requireDb()
    .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, value);
}

// -------------------------------------------------------- teacher sessions

export interface TeacherSession {
  token: string;
  name?: string;
  createdAt: string;
  expiresAt: string;
}

function toSession(row: Row): TeacherSession {
  return {
    token: String(row.token),
    name: row.name ?? undefined,
    createdAt: String(row.created_at),
    expiresAt: String(row.expires_at)
  };
}

export function insertSession(session: TeacherSession) {
  requireDb()
    .prepare("INSERT INTO teacher_sessions (token, name, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .run(session.token, session.name ?? null, session.createdAt, session.expiresAt);
}

/**
 * Looks up a session, treating an expired one as absent and deleting it on the
 * way out so the table does not grow without bound.
 */
export function findSession(token: string): TeacherSession | null {
  const row = requireDb()
    .prepare("SELECT * FROM teacher_sessions WHERE token = ?")
    .get(token) as Row | undefined;

  if (!row) {
    return null;
  }

  const session = toSession(row);
  if (Date.parse(session.expiresAt) <= Date.now()) {
    deleteSession(token);
    return null;
  }
  return session;
}

export function deleteSession(token: string) {
  requireDb().prepare("DELETE FROM teacher_sessions WHERE token = ?").run(token);
}

/** Drops every session already past its expiry. Returns how many were removed. */
export function purgeExpiredSessions() {
  const result = requireDb()
    .prepare("DELETE FROM teacher_sessions WHERE expires_at <= ?")
    .run(new Date().toISOString());
  return Number(result.changes);
}

export function countActiveSessions() {
  const row = requireDb()
    .prepare("SELECT COUNT(*) AS total FROM teacher_sessions WHERE expires_at > ?")
    .get(new Date().toISOString()) as Row | undefined;
  return Number(row?.total ?? 0);
}

/** Questions on the current board, oldest first (the order the UI expects). */
/**
 * Rebuilds `questions` with a TEXT topic column.
 *
 * The column used to be REAL, which is the whole bug this migration exists for:
 * SQLite's REAL affinity rewrites anything that parses as a number, so a topic
 * typed as "1.10" came back as "1.1" — the same string as section 1.1 — and
 * "007" came back as "7". A topic is a label the teacher chose, not a quantity,
 * so it is stored exactly as typed.
 *
 * SQLite cannot change a column's type in place, so the table is rebuilt. Rows
 * already stored as REAL are converted once, here, and a database created after
 * this change skips the work entirely.
 */
function migrateTopicNumberToText() {
  const columns = db.prepare("PRAGMA table_info(questions)").all() as Array<{
    name: string;
    type: string;
  }>;
  const topic = columns.find(column => column.name === "topic_number");

  if (!topic || topic.type.toUpperCase() === "TEXT") {
    return;
  }

  // One transaction: a crash halfway must not leave the table missing.
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`
      CREATE TABLE questions_migrated (
        id              TEXT PRIMARY KEY,
        topic_number    TEXT NOT NULL,
        student_name    TEXT NOT NULL,
        text            TEXT NOT NULL,
        answer          TEXT,
        previous_answer TEXT,
        answered_by     TEXT,
        created_at      TEXT NOT NULL,
        answered_at     TEXT,
        archived        INTEGER NOT NULL DEFAULT 0
      )
    `);
    db.exec(`
      INSERT INTO questions_migrated
      SELECT id,
             -- A whole number stored as REAL casts to "7.0", so topic 7 would
             -- come back reading 7.0. Whole values go through INTEGER first;
             -- anything already text (a topic SQLite could not parse, such as
             -- "2.3.1") is copied untouched.
             CASE
               WHEN typeof(topic_number) = 'text' THEN topic_number
               WHEN CAST(topic_number AS INTEGER) = topic_number
                 THEN CAST(CAST(topic_number AS INTEGER) AS TEXT)
               ELSE CAST(topic_number AS TEXT)
             END,
             student_name, text, answer,
             previous_answer, answered_by, created_at, answered_at, archived
      FROM questions
    `);
    db.exec("DROP TABLE questions");
    db.exec("ALTER TABLE questions_migrated RENAME TO questions");
    db.exec("COMMIT");
    console.log("[db] Migrated topic_number to TEXT so topics keep the form the student typed.");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function loadActiveQuestions(): Question[] {
  return requireDb()
    .prepare("SELECT * FROM questions WHERE archived = 0 ORDER BY created_at ASC, rowid ASC")
    .all()
    .map(toQuestion);
}

/** Every question ever stored, including archived sessions. */
export function loadAllQuestions(): Question[] {
  return requireDb()
    .prepare("SELECT * FROM questions ORDER BY created_at ASC, rowid ASC")
    .all()
    .map(toQuestion);
}

export function insertQuestion(question: Question) {
  requireDb()
    .prepare(
      `INSERT INTO questions (id, topic_number, student_name, text, created_at, archived)
       VALUES (?, ?, ?, ?, ?, 0)`
    )
    .run(
      question.id,
      question.topicNumber,
      question.studentName,
      question.text,
      question.createdAt
    );
}

export function updateAnswer(question: Question) {
  requireDb()
    .prepare(
      `UPDATE questions
          SET answer = ?, previous_answer = ?, answered_by = ?, answered_at = ?
        WHERE id = ?`
    )
    .run(
      question.answer ?? null,
      question.previousAnswer ?? null,
      question.answeredBy ?? null,
      question.answeredAt ?? null,
      question.id
    );
}

/**
 * Close the current board without deleting anything: rows stay in the database
 * and remain available through the "include previous sessions" export.
 * Returns how many questions were archived.
 */
export function archiveActiveQuestions() {
  const result = requireDb().prepare("UPDATE questions SET archived = 1 WHERE archived = 0").run();
  return Number(result.changes);
}

export function countStoredQuestions() {
  const row = requireDb().prepare("SELECT COUNT(*) AS total FROM questions").get();
  return Number(row?.total ?? 0);
}

export function closeDatabase() {
  db?.close();
  db = null;
}
