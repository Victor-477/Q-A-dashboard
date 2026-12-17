import { DatabaseSync } from "node:sqlite";
import fs from "fs";
import path from "path";

export interface Question {
  id: string;
  /** Which room the question was asked in. */
  roomId: string;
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

export interface Room {
  id: string;
  name: string;
  /** What a student types to get in. Empty means the room is open. */
  code: string;
  createdAt: string;
  archived: boolean;
}

/**
 * The room every question belonged to before rooms existed, and the one the
 * QA_ROOM_CODE environment variable still drives. Keeping it under a fixed id
 * means an existing database needs no row rewritten: the column is added with
 * this as its default.
 */
export interface Announcement {
  id: string;
  /** Which room the notice belongs to. A notice never crosses rooms. */
  roomId: string;
  /**
   * The topic the notice is about, written exactly as the teacher typed it, or
   * an empty string for a notice about the lesson as a whole. Free text for the
   * same reason a question's topic is: a board numbered "1.22.1" is normal.
   */
  topicNumber: string;
  text: string;
  /** The teacher's name, when the session carried one. */
  createdBy: string;
  createdAt: string;
}

export const DEFAULT_ROOM_ID = "default";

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

function toRoom(row: Row): Room {
  return {
    id: String(row.id),
    name: String(row.name),
    code: String(row.code ?? ""),
    createdAt: String(row.created_at),
    archived: Number(row.archived) === 1
  };
}

function toQuestion(row: Row): Question {
  return {
    id: String(row.id),
    roomId: String(row.room_id ?? DEFAULT_ROOM_ID),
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

  // A board used to be a single room, so the column did not exist. Rooms are
  // created here before the backfill so the default room is a real row other
  // queries can join against.
  db.exec(`
    CREATE TABLE IF NOT EXISTS rooms (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      code       TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      archived   INTEGER NOT NULL DEFAULT 0
    )
  `);

  // Two rooms sharing a code would make the code ambiguous, and a student's
  // token is bound to whichever room the code resolved to. NOCASE because a
  // student typing "aula-7x2k" means the same room as "AULA-7X2K".
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_rooms_code ON rooms (code COLLATE NOCASE) WHERE code <> ''"
  );

  migrateQuestionsToRooms();

  db.exec("CREATE INDEX IF NOT EXISTS idx_questions_archived ON questions (room_id, archived, created_at)");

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

  // Notices a teacher pins above the board: a typo in the handout, a topic to
  // skip. Stored rather than broadcast and forgotten, so a student who joins
  // ten minutes late still sees the correction the rest of the class got.
  // Withdrawn notices are deleted outright instead of flagged inactive -- a
  // correction that is no longer true has no reason to stay readable, and the
  // period report counts questions, not notices.
  db.exec(`
    CREATE TABLE IF NOT EXISTS announcements (
      id           TEXT PRIMARY KEY,
      room_id      TEXT NOT NULL,
      topic_number TEXT NOT NULL DEFAULT '',
      text         TEXT NOT NULL,
      created_by   TEXT NOT NULL DEFAULT '',
      created_at   TEXT NOT NULL
    )
  `);

  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_announcements_room ON announcements (room_id, created_at)"
  );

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
/**
 * Gives every question a room.
 *
 * Adding the column with a constant default is enough: SQLite fills existing
 * rows in place, so a database holding a term's questions is not rewritten.
 * The default room is created first, and carries whatever QA_ROOM_CODE says,
 * so a board that was gated by that variable stays gated by it and the
 * students already admitted keep working.
 */
function migrateQuestionsToRooms() {
  const configuredCode = (process.env.QA_ROOM_CODE ?? "").trim();

  const existing = db!
    .prepare("SELECT id FROM rooms WHERE id = ?")
    .get(DEFAULT_ROOM_ID) as { id?: string } | undefined;

  if (!existing?.id) {
    db!
      .prepare("INSERT INTO rooms (id, name, code, created_at, archived) VALUES (?, ?, ?, ?, 0)")
      .run(DEFAULT_ROOM_ID, "Main board", configuredCode, new Date().toISOString());
  } else {
    // The variable stays the authority for this one room, so changing it in the
    // panel or the environment still rotates the code as it always did.
    db!.prepare("UPDATE rooms SET code = ? WHERE id = ?").run(configuredCode, DEFAULT_ROOM_ID);
  }

  const columns = db!.prepare("PRAGMA table_info(questions)").all() as Array<{ name: string }>;
  if (columns.some(column => column.name === "room_id")) {
    return;
  }

  db!.exec(`ALTER TABLE questions ADD COLUMN room_id TEXT NOT NULL DEFAULT '${DEFAULT_ROOM_ID}'`);
  console.log("[db] Added room_id to questions; existing questions belong to the main board.");
}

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

// ------------------------------------------------------------------- rooms

/** Rooms, newest last. Archived ones are left out unless asked for. */
export function listRooms(includeArchived = false): Room[] {
  const sql = includeArchived
    ? "SELECT * FROM rooms ORDER BY created_at ASC"
    : "SELECT * FROM rooms WHERE archived = 0 ORDER BY created_at ASC";
  return requireDb().prepare(sql).all().map(toRoom);
}

export function findRoomById(id: string): Room | null {
  const row = requireDb().prepare("SELECT * FROM rooms WHERE id = ?").get(id) as Row | undefined;
  return row ? toRoom(row) : null;
}

/**
 * The room a code opens.
 *
 * An empty code never matches: that would let a student with no code at all
 * walk into whichever room happens to be open, and a code is what separates
 * one class from another.
 */
export function findRoomByCode(code: string): Room | null {
  const trimmed = code.trim();
  if (!trimmed) {
    return null;
  }
  const row = requireDb()
    .prepare("SELECT * FROM rooms WHERE code <> '' AND code = ? COLLATE NOCASE AND archived = 0")
    .get(trimmed) as Row | undefined;
  return row ? toRoom(row) : null;
}

export function insertRoom(room: Room) {
  requireDb()
    .prepare("INSERT INTO rooms (id, name, code, created_at, archived) VALUES (?, ?, ?, ?, ?)")
    .run(room.id, room.name, room.code, room.createdAt, room.archived ? 1 : 0);
}

export function updateRoom(id: string, fields: { name?: string; code?: string }) {
  const room = findRoomById(id);
  if (!room) {
    return null;
  }
  const name = fields.name?.trim() || room.name;
  const code = fields.code === undefined ? room.code : fields.code.trim();
  requireDb().prepare("UPDATE rooms SET name = ?, code = ? WHERE id = ?").run(name, code, id);
  return findRoomById(id);
}

/**
 * Closes a room without deleting its questions, which stay available to the
 * "include previous sessions" export. The main board cannot be archived: it is
 * where a board with no rooms configured still lives.
 */
export function archiveRoom(id: string) {
  if (id === DEFAULT_ROOM_ID) {
    return false;
  }
  const result = requireDb().prepare("UPDATE rooms SET archived = 1 WHERE id = ?").run(id);
  return Number(result.changes) > 0;
}

export function codeIsTaken(code: string, exceptRoomId?: string) {
  const trimmed = code.trim();
  if (!trimmed) {
    return false;
  }
  const row = requireDb()
    .prepare("SELECT id FROM rooms WHERE code <> '' AND code = ? COLLATE NOCASE")
    .get(trimmed) as { id?: string } | undefined;
  return Boolean(row?.id) && row?.id !== exceptRoomId;
}

// --------------------------------------------------------------- questions

export function loadActiveQuestions(roomId: string): Question[] {
  return requireDb()
    .prepare(
      "SELECT * FROM questions WHERE room_id = ? AND archived = 0 ORDER BY created_at ASC, rowid ASC"
    )
    .all(roomId)
    .map(toQuestion);
}

/** Every active question in every room, for restoring the board at startup. */
export function loadAllActiveQuestions(): Question[] {
  return requireDb()
    .prepare("SELECT * FROM questions WHERE archived = 0 ORDER BY created_at ASC, rowid ASC")
    .all()
    .map(toQuestion);
}

/** Every question ever stored in a room, including archived sessions. */
export function loadAllQuestions(roomId: string): Question[] {
  return requireDb()
    .prepare("SELECT * FROM questions WHERE room_id = ? ORDER BY created_at ASC, rowid ASC")
    .all(roomId)
    .map(toQuestion);
}

export function insertQuestion(question: Question) {
  requireDb()
    .prepare(
      `INSERT INTO questions (id, room_id, topic_number, student_name, text, created_at, archived)
       VALUES (?, ?, ?, ?, ?, ?, 0)`
    )
    .run(
      question.id,
      question.roomId,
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
export function archiveActiveQuestions(roomId: string) {
  const result = requireDb()
    .prepare("UPDATE questions SET archived = 1 WHERE room_id = ? AND archived = 0")
    .run(roomId);
  return Number(result.changes);
}

export function countStoredQuestions() {
  const row = requireDb().prepare("SELECT COUNT(*) AS total FROM questions").get();
  return Number(row?.total ?? 0);
}

// ----------------------------------------------------------- announcements

function toAnnouncement(row: Row): Announcement {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    topicNumber: String(row.topic_number ?? ""),
    text: String(row.text),
    createdBy: String(row.created_by ?? ""),
    createdAt: String(row.created_at)
  };
}

/** Newest first: the most recent correction is the one that matters. */
export function listAnnouncements(roomId: string): Announcement[] {
  return requireDb()
    .prepare(
      "SELECT * FROM announcements WHERE room_id = ? ORDER BY created_at DESC, rowid DESC"
    )
    .all(roomId)
    .map(toAnnouncement);
}

export function insertAnnouncement(announcement: Announcement) {
  requireDb()
    .prepare(
      `INSERT INTO announcements (id, room_id, topic_number, text, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      announcement.id,
      announcement.roomId,
      announcement.topicNumber,
      announcement.text,
      announcement.createdBy,
      announcement.createdAt
    );
}

/**
 * Deletes one notice, but only from the room that asked. The room is part of
 * the WHERE clause rather than checked beforehand: a teacher holding one
 * class's token cannot withdraw another class's notice by guessing an id.
 */
export function deleteAnnouncement(roomId: string, id: string) {
  const result = requireDb()
    .prepare("DELETE FROM announcements WHERE room_id = ? AND id = ?")
    .run(roomId, id);
  return Number(result.changes) > 0;
}

export function countAnnouncements(roomId: string) {
  const row = requireDb()
    .prepare("SELECT COUNT(*) AS total FROM announcements WHERE room_id = ?")
    .get(roomId);
  return Number(row?.total ?? 0);
}

export function closeDatabase() {
  db?.close();
  db = null;
}
