import "dotenv/config";
import express from "express";
import fs from "fs";
import http from "http";
import https from "https";
import path from "path";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "crypto";
import * as XLSX from "xlsx";
import PDFDocument from "pdfkit";
import {
  Announcement,
  Poll,

  Question,
  Room,
  TeacherSession,
  archiveActiveQuestions,
  archiveRoom,
  DEFAULT_ROOM_ID,
  findRoomById,
  codeIsTaken,
  castPollVote,
  closeOpenPolls,
  countStoredQuestions,
  countVotes,
  currentPoll,
  deletePoll,

  deleteAnnouncement,
  deleteSession,
  deleteVote,
  deleteVotesForRoom,
  findSession,
  initDatabase,
  findPoll,
  insertAnnouncement,
  insertSummary,
  insertPoll,

  insertQuestion,
  insertSession,
  insertVote,
  insertRoom,
  latestSummary,

  listAnnouncements,
  listRooms,
  loadActiveQuestions,
  loadAllActiveQuestions,
  loadAllQuestions,
  pollTally,
  pollVoteOf,
  trimSummaries,
  updatePoll,
  updateRoom,
  voteCounts,
  votesByVoter,
  purgeExpiredSessions,
  closeDatabase,
  readSetting,
  updateAnswer,
  writeSetting
} from "./db";
import { ensureCertificate, getLanAddresses, isTlsEnabled } from "./tls";
import { isCloudMode, platformName, warnAboutCloudConfiguration } from "./cloud";
import { studentAddresses, renderQrSvg } from "./qr";
import { buildInsights } from "./insights";
import { addProviderNarrative, buildLocalSummary, summaryProviderConfigured, summaryProviderHost } from "./summary";

import { getRoomToken, isRoomCodeRequired, issueRoomToken, openRoom, rateLimit, readRoomToken, requireRoom, resolveRoomByCode, roomOf, summarizeLedgerQuota } from "./access";
import { isTranslationEnabled, translateBatch, translationProviderHost, translationProviderStatus } from "./translate";

// In-memory mirror of each active board, keyed by room. SQLite is the source of
// truth; these are read caches so SSE fan-out and stats stay allocation-free.
//
// Keyed rather than a single array because rooms must not see each other: a
// question posted in one room is only ever written to that room's listeners,
// and clearing a board touches one key.
const boards = new Map<string, Question[]>();
const listeners = new Map<string, Set<express.Response>>();

function boardOf(roomId: string): Question[] {
  let board = boards.get(roomId);
  if (!board) {
    board = [];
    boards.set(roomId, board);
  }
  return board;
}

function listenersOf(roomId: string): Set<express.Response> {
  let set = listeners.get(roomId);
  if (!set) {
    set = new Set();
    listeners.set(roomId, set);
  }
  return set;
}

function totalListeners() {
  let total = 0;
  for (const set of listeners.values()) {
    total += set.size;
  }
  return total;
}

/**
 * Finds an active question in whichever room holds it.
 *
 * The teacher answers from an authenticated session rather than a room token,
 * so the question's room is not known from the request — but the event still
 * has to reach that room's listeners and nobody else's.
 */
function locateQuestion(id: string): { roomId: string; index: number } | null {
  for (const [roomId, board] of boards) {
    const index = board.findIndex(question => question.id === id);
    if (index !== -1) {
      return { roomId, index };
    }
  }
  return null;
}

function totalActiveQuestions() {
  let total = 0;
  for (const board of boards.values()) {
    total += board.length;
  }
  return total;
}

/**
 * How long a teacher stays logged in. Sessions outlive a restart (they are in
 * SQLite) but not a school day, so an abandoned token stops working by itself.
 */
const SESSION_TTL_MS = Number(process.env.QA_SESSION_TTL_HOURS ?? 12) * 60 * 60 * 1000;

/**
 * Accepted teacher passwords.
 *
 * There is deliberately no password in the source. TEACHER_PASSWORDS wins when
 * set; otherwise one is generated on first run, stored in the database and
 * printed at startup, so every install has a different secret.
 */
let TEACHER_PASSWORDS: string[] = [];

function parsePasswords(raw: string) {
  return raw
    .split(",")
    .map(password => password.trim())
    .filter(Boolean);
}

/** Readable, high-entropy password: 4 groups of 4 (~62 bits). */
function generatePassword() {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789"; // no look-alike characters
  const bytes = randomBytes(16);
  const chars = [...bytes].map(byte => alphabet[byte % alphabet.length]);
  return [0, 4, 8, 12].map(start => chars.slice(start, start + 4).join("")).join("-");
}

function resolveTeacherPasswords() {
  const fromEnv = parsePasswords(process.env.TEACHER_PASSWORDS ?? "");
  if (fromEnv.length > 0) {
    TEACHER_PASSWORDS = fromEnv;
    return { passwords: fromEnv, generated: false };
  }

  const stored = readSetting("teacher_password");
  if (stored) {
    TEACHER_PASSWORDS = [stored];
    return { passwords: [stored], generated: false };
  }

  const created = generatePassword();
  writeSetting("teacher_password", created);
  TEACHER_PASSWORDS = [created];
  return { passwords: [created], generated: true };
}

function normalizeName(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 80) : "";
}

// The Electron dashboard is the local operator: it spawned this process, so it
// gets a per-run token instead of a teacher password. Exports accept either.
const EXPORT_TOKEN = process.env.QA_EXPORT_TOKEN?.trim() ?? "";

function getBearerToken(req: express.Request) {
  const [scheme, token] = (req.header("authorization") ?? "").split(" ");
  return scheme === "Bearer" && token ? token : null;
}

/**
 * Constant-time membership test, so the time taken to reject a wrong password
 * does not reveal how much of it was correct.
 */
function timingSafeIncludes(candidates: string[], value: string) {
  const supplied = Buffer.from(value);
  let matched = false;

  for (const candidate of candidates) {
    const expected = Buffer.from(candidate);
    // timingSafeEqual throws on length mismatch, which would itself leak the
    // length, so compare fixed-size digests of equal length instead.
    const a = createHash("sha256").update(supplied).digest();
    const b = createHash("sha256").update(expected).digest();
    if (timingSafeEqual(a, b)) {
      matched = true;
    }
  }

  return matched;
}

function isExportAuthorized(req: express.Request) {
  if (getTeacherSession(req)) {
    return true;
  }

  return Boolean(EXPORT_TOKEN) && getBearerToken(req) === EXPORT_TOKEN;
}

function getTeacherSession(req: express.Request): TeacherSession | null {
  const token = getBearerToken(req);
  return token ? findSession(token) : null;
}

async function startServer() {
  const app = express();
  const preferredPort = getPreferredPort(process.env.PORT);
  const HOST = process.env.HOST ?? "0.0.0.0";

  // What the listener actually bound to. The QR routes read these rather than
  // the port that was asked for: routes are registered before listen() runs,
  // and on a LAN the fallback may land on a different port -- a QR built from
  // the wrong port is a QR that never loads.
  let boundPort = preferredPort;
  let boundSecure = false;

  // Restore the board before accepting connections, so the first SSE client
  // already receives the questions from before the restart.
  const databaseFile = initDatabase();
  for (const question of loadAllActiveQuestions()) {
    boardOf(question.roomId).push(question);
  }
  console.log(`[server] Database: ${databaseFile}`);
  console.log(
    `[server] Restored ${totalActiveQuestions()} active question(s) across ${listRooms().length} room(s), ` +
      `${countStoredQuestions()} stored in total.`
  );

  const { passwords, generated } = resolveTeacherPasswords();
  if (generated) {
    console.log("");
    console.log("  ┌──────────────────────────────────────────────┐");
    console.log("  │  TEACHER PASSWORD (generated on first run)   │");
    console.log(`  │           ${passwords[0].padEnd(35)}│`);
    console.log("  │  Change it in the dashboard or with          │");
    console.log("  │  TEACHER_PASSWORDS in the environment.       │");
    console.log("  └──────────────────────────────────────────────┘");
    console.log("");
  } else {
    console.log(`[server] Teacher password: ${passwords.length} configured (not shown).`);
  }

  // Old sessions are dropped at boot and hourly thereafter, so the table does
  // not accumulate tokens from past classes.
  const purged = purgeExpiredSessions();
  if (purged > 0) {
    console.log(`[server] Purged ${purged} expired teacher session(s).`);
  }
  setInterval(() => {
    try {
      purgeExpiredSessions();
    } catch (error) {
      console.error("Failed to purge expired sessions:", error);
    }
  }, 60 * 60 * 1000).unref();

  if (isTranslationEnabled()) {
    const sources = translationProviderStatus()
      .map(source => `${source.host} (${source.role})`)
      .join(", ");
    console.log(`[server] Translation sources: ${sources}`);
  } else {
    console.log("[server] Translation: disabled (set QA_TRANSLATE_URL to enable).");
  }

  // Said out loud at startup for the same reason translation is: if any of a
  // class's words are going to leave this machine, the person starting the
  // server should read where to, before the lesson rather than after.
  if (summaryProviderConfigured()) {
    console.log(`[server] Summary provider: ${summaryProviderHost() ?? "configured"} (grouping stays local).`);
  } else {
    console.log("[server] Summary: local grouping only (set QA_SUMMARY_URL to add an AI write-up).");
  }

  const cloud = isCloudMode();

  if (cloud) {
    // Every request arrives from the platform's load balancer. Without this the
    // rate limiter sees a single address for the whole internet.
    app.set("trust proxy", 1);
  }

  // Increase payload limit for large sessions
  app.use(express.json({ limit: "1mb" }));

  // Disable ETag generation for better throughput under high concurrency
  app.set("etag", false);

  /**
   * Liveness probe for the hosting platform.
   *
   * Deliberately cheap and free of database work: a health check that touches
   * SQLite would turn a slow disk into a restart loop.
   */
  app.get("/healthz", (req, res) => {
    res.json({
      status: "ok",
      uptime: Math.round(process.uptime()),
      clients: totalListeners(),
      questions: totalActiveQuestions()
    });
  });

  /**
   * Exchanges the room code for a signed token.
   *
   * Rate limited hard: this endpoint is the one a stranger would guess against.
   */
  app.post(
    "/api/room/join",
    rateLimit({ name: "room-join", max: 10, windowMs: 60_000 }),
    (req, res) => {
      // An open main board still admits a student who typed nothing, exactly as
      // before rooms existed.
      const open = openRoom();
      if (open && !req.body?.code) {
        res.json({ token: null, requiresRoomCode: false, room: { id: open.id, name: open.name } });
        return;
      }

      const room = resolveRoomByCode(req.body?.code);
      if (!room) {
        res.status(403).json({ error: "Invalid room code" });
        return;
      }

      res.json({
        token: issueRoomToken(room),
        requiresRoomCode: true,
        room: { id: room.id, name: room.name }
      });
    }
  );

  // ------------------------------------------------------------------ rooms

  /**
   * A code a teacher can read out loud and a student can type without asking
   * twice. No O/0, I/1 or similar: those are read back wrong across a room.
   */
  const generateRoomCode = () => {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (const byte of randomBytes(4)) {
      code += alphabet[byte % alphabet.length];
    }
    return `AULA-${code}`;
  };

  const roomSummary = (room: Room) => ({
    id: room.id,
    name: room.name,
    code: room.code,
    createdAt: room.createdAt,
    pending: boardOf(room.id).filter(question => !question.answer).length,
    total: boardOf(room.id).length
  });

  app.get("/api/rooms", (req, res) => {
    if (!getTeacherSession(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }
    res.json(listRooms().map(roomSummary));
  });

  app.post("/api/rooms", (req, res) => {
    if (!getTeacherSession(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name || name.length > 60) {
      res.status(400).json({ error: "A room needs a name of up to 60 characters" });
      return;
    }

    // A room created here always carries a code. An open room would be one
    // anybody on the network walks into, which is the opposite of what having
    // separate rooms is for.
    const asked = typeof req.body?.code === "string" ? req.body.code.trim() : "";
    const code = asked || generateRoomCode();
    if (code.length > 40) {
      res.status(400).json({ error: "A room code may be up to 40 characters" });
      return;
    }
    if (codeIsTaken(code)) {
      res.status(409).json({ error: "That code is already in use by another room" });
      return;
    }

    const room: Room = {
      id: randomUUID(),
      name,
      code,
      createdAt: new Date().toISOString(),
      archived: false
    };

    try {
      insertRoom(room);
    } catch (error) {
      console.error("Failed to create room:", error);
      res.status(500).json({ error: "Failed to create the room" });
      return;
    }

    res.status(201).json(roomSummary(room));
  });

  app.patch("/api/rooms/:id", (req, res) => {
    if (!getTeacherSession(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const existing = findRoomById(req.params.id);
    if (!existing || existing.archived) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    const name = typeof req.body?.name === "string" ? req.body.name.trim() : undefined;
    const code = typeof req.body?.code === "string" ? req.body.code.trim() : undefined;

    if (code !== undefined && codeIsTaken(code, existing.id)) {
      res.status(409).json({ error: "That code is already in use by another room" });
      return;
    }
    // Only the main board may be open, and only through QA_ROOM_CODE.
    if (code !== undefined && !code && existing.id !== DEFAULT_ROOM_ID) {
      res.status(400).json({ error: "A room created here must keep a code" });
      return;
    }

    const updated = updateRoom(existing.id, { name, code });
    if (!updated) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    // Rotating the code turns away the devices admitted under the old one: the
    // token is signed over the code that was in force when it was issued, so
    // their next request is refused and they are sent back to the code screen.
    if (code !== undefined && code !== existing.code) {
      notifyRoom(updated.id, "room_code_rotated", { id: updated.id });
    }

    // A renamed room tells its devices at once, so the title a student is
    // looking at is never the one it used to have.
    if (name !== undefined && name !== existing.name) {
      notifyRoom(updated.id, "room_info", { id: updated.id, name: updated.name });
    }

    res.json(roomSummary(updated));
  });

  app.delete("/api/rooms/:id", (req, res) => {
    if (!getTeacherSession(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    if (req.params.id === DEFAULT_ROOM_ID) {
      res.status(400).json({ error: "The main board cannot be closed" });
      return;
    }

    const room = findRoomById(req.params.id);
    if (!room || room.archived) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    // Questions are archived, not deleted: they stay reachable through the
    // "include previous sessions" export, same as clearing a board.
    const archivedQuestions = archiveActiveQuestions(room.id);
    archiveRoom(room.id);
    notifyRoom(room.id, "room_closed", { id: room.id });
    boards.delete(room.id);
    listeners.delete(room.id);

    res.json({ id: room.id, archivedQuestions });
  });

  /**
   * The link and QR a teacher shows the class.
   *
   * The image comes back inside this JSON rather than from an <img src> of its
   * own, because an <img> cannot carry an Authorization header: a separate image
   * route would need its own way in, and the room code is in the URL being
   * encoded. One authenticated request keeps it to the credential that already
   * exists.
   *
   * The panel is allowed in with its export token for the same reason it is
   * allowed to export: it is the process that started this server.
   */
  app.get("/api/room/qr", async (req, res) => {
    if (!getTeacherSession(req) && !isExportAuthorized(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const room = teacherRoom(req);
    if (!room) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    const addresses = studentAddresses({
      cloud,
      forwardedProto: req.get("x-forwarded-proto") ?? undefined,
      host: req.get("host") ?? undefined,
      port: boundPort,
      secure: boundSecure,
      code: room.code
    });

    const asked = Number(req.query.i);
    const selected =
      Number.isInteger(asked) && asked >= 0 && asked < addresses.length ? asked : 0;

    try {
      const svg = await renderQrSvg(addresses[selected].url);
      res.json({
        room: { id: room.id, name: room.name },
        code: room.code,
        addresses,
        selected,
        svg
      });
    } catch (error) {
      console.error("Failed to render the room QR code:", error);
      res.status(500).json({ error: "Failed to render the QR code" });
    }
  });

  // Subscribe to real-time events via SSE
  app.get("/api/events", requireRoom, (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no"); // Disable proxy buffering (nginx)

    // Disable Nagle algorithm for low-latency SSE delivery
    req.socket.setNoDelay(true);
    req.socket.setKeepAlive(true, 30000);

    // The stream belongs to the room the token admitted this device to, so a
    // question posted in another room never reaches it.
    const room = roomOf(req);
    const set = listenersOf(room.id);
    set.add(res);

    // Send initial active questions immediately
    res.write(`event: init\ndata: ${JSON.stringify(boardOf(room.id))}\n\n`);

    // Which class this is, named by the server rather than by whatever the
    // device remembered when it joined. A student who can see the title knows
    // they are in the right class, and a room the teacher renames mid-lesson
    // corrects itself on every device without a reload. The code is left out
    // deliberately: the device already typed it, and echoing it back over a
    // stream would put it somewhere it does not need to be.
    res.write(
      `event: room_info\ndata: ${JSON.stringify({ id: room.id, name: room.name })}\n\n`
    );

    // Any notice the teacher has pinned, in full. A student who joins ten
    // minutes late gets the correction the rest of the class already saw --
    // which is the whole point of storing notices instead of broadcasting
    // them once. Every later change resends the whole list under this same
    // event, so a reconnect and an edit take the identical code path and
    // there is no delta to merge wrongly.
    res.write(
      `event: announcements\ndata: ${JSON.stringify(listAnnouncements(room.id))}\n\n`
    );

    // Vote counts, plus which of them are this device's own. EventSource
    // cannot set a header, so the voter id rides in the query string next to
    // the room token -- it is an opaque random string, not a secret, and
    // without it the device would redraw its own votes as unvoted on reload.
    res.write(
      `event: votes\ndata: ${JSON.stringify(voteSnapshot(room, voterKey(room, req)))}\n\n`
    );

    // The room's poll, if it has one, with this device's own answer. Every
    // later change resends the whole thing under the same event -- minus the
    // answer, which is nobody else's business.
    res.write(
      `event: poll\ndata: ${JSON.stringify(pollSnapshot(room, voterKey(room, req)))}\n\n`
    );


    req.on("close", () => {
      set.delete(res);
    });
  });

  // Heartbeat: send a comment every 30s to keep SSE connections alive
  setInterval(() => {
    const beat = `:heartbeat ${Date.now()}\n\n`;
    for (const set of listeners.values()) {
      for (const client of set) {
        try {
          client.write(beat);
        } catch {
          set.delete(client);
        }
      }
    }
  }, 30_000);

  /** Pushes an event to one room's listeners, and only that room's. */
  const notifyRoom = (roomId: string, event: string, data: any) => {
    const set = listeners.get(roomId);
    if (!set) {
      return;
    }
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of set) {
      try {
        client.write(payload);
      } catch {
        set.delete(client);
      }
    }
  };

  app.post(
    "/api/teacher/login",
    rateLimit({ name: "login", max: 5, windowMs: 60_000 }),
    (req, res) => {
    const { password } = req.body;
    const teacherName = normalizeName(req.body.name);

    if (typeof password !== "string" || !timingSafeIncludes(TEACHER_PASSWORDS, password)) {
      res.status(401).json({ error: "Invalid teacher password" });
      return;
    }

    const now = Date.now();
    const session: TeacherSession = {
      token: randomUUID(),
      name: teacherName || undefined,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + SESSION_TTL_MS).toISOString()
    };

    insertSession(session);

    res.json({ token: session.token, name: teacherName || "", expiresAt: session.expiresAt });
  });

  app.post("/api/teacher/logout", (req, res) => {
    const token = getBearerToken(req);

    if (token) {
      deleteSession(token);
    }

    res.status(204).send();
  });

  // REST endpoints
  app.get("/api/stats", (req, res) => {
    // Reaching countStoredQuestions() means the database answered a real query,
    // so the dashboard can report storage health from the response itself
    // instead of guessing from whether the process is alive.
    const stored = countStoredQuestions();

    // Across every room: this is the panel's view of the whole server, and a
    // teacher running three classes wants one set of numbers, not three.
    const active = [...boards.values()].flat();

    res.json({
      connectedClients: totalListeners(),
      rooms: listRooms().length,
      totalQuestions: active.length,
      answeredQuestions: active.filter(q => q.answer).length,
      pendingQuestions: active.filter(q => !q.answer).length,
      storedQuestions: stored,
      runtime: readRuntimeMetrics(),
      access: summarizeLedgerQuota(),
      // Which source is answering right now: a board translating from the
      // fallback is working, but the teacher should know the first one is down.
      translation: translationProviderStatus()
    });
  });

  app.get("/api/config", (req, res) => {
    // Translation now happens on the server, so the client only needs to know
    // whether asking for it is worthwhile at all.
    res.json({
      enableAutoTranslate: isTranslationEnabled() && process.env.ENABLE_AUTO_TRANSLATE !== "false",
      requiresRoomCode: isRoomCodeRequired()
    });
  });

  /**
   * Translates a batch of strings through the configured provider.
   *
   * Clients used to call an undocumented Google endpoint directly, which leaked
   * the class's questions from every student device. Routing it here means one
   * request per distinct string for the whole room, a cache that is shared, and
   * no third party unless the operator explicitly configured one.
   */
  app.post("/api/translate", async (req, res) => {
    if (!isTranslationEnabled() || process.env.ENABLE_AUTO_TRANSLATE === "false") {
      res.status(404).json({ error: "Translation is not configured on this server" });
      return;
    }

    const { texts, target } = req.body ?? {};

    if (
      !Array.isArray(texts) ||
      texts.length === 0 ||
      texts.length > 200 ||
      !texts.every(text => typeof text === "string" && text.length <= 2000) ||
      typeof target !== "string" ||
      !/^[a-z]{2}(-[A-Za-z0-9]{2,8})?$/.test(target)
    ) {
      res.status(400).json({ error: "Invalid payload" });
      return;
    }

    try {
      res.json({ translations: await translateBatch(texts, target) });
    } catch (error) {
      console.error("Translation request failed:", error);
      // Returning the originals keeps the board readable when the provider dies.
      res.json({ translations: texts });
    }
  });

  app.get("/api/questions", requireRoom, (req, res) => {
    res.json(boardOf(roomOf(req).id));
  });

  app.post(
    "/api/questions",
    requireRoom,
    rateLimit({ name: "ask", max: 10, windowMs: 60_000 }),
    (req, res) => {
    const { topicNumber, text } = req.body;
    const studentName = normalizeName(req.body.studentName);
    
    // The topic is a label the student typed ("3", "1.5", "2.3.1"), not a
    // quantity. Requiring a number is what pushed the form to
    // <input type="number">, where the arrow keys and the spinner silently
    // counted the topic up while the student was still typing.
    const topic = typeof topicNumber === "string" ? topicNumber.trim() : "";

    if (
      !topic ||
      topic.length > 20 ||
      typeof text !== "string" ||
      !text.trim() ||
      text.length > 500 ||
      !studentName
    ) {
      res.status(400).json({ error: "Invalid payload" });
      return;
    }

    // The room comes from the token, never from the request body: a student
    // cannot post into a room they do not hold the code for.
    const room = roomOf(req);

    const newQuestion: Question = {
      // randomUUID instead of a 7-char random string: ids now have to stay
      // unique across every session kept in the database, not just one run.
      id: randomUUID(),
      roomId: room.id,
      topicNumber: topic,
      studentName,
      text: text.trim(),
      createdAt: new Date().toISOString()
    };

    try {
      insertQuestion(newQuestion);
    } catch (error) {
      console.error("Failed to persist question:", error);
      res.status(500).json({ error: "Failed to save question" });
      return;
    }

    boardOf(room.id).push(newQuestion);
    notifyRoom(room.id, "new_question", newQuestion);

    res.status(201).json(newQuestion);
  });

  // POST to answer a question (new answer)
  app.post("/api/questions/:id/answer", (req, res) => {
    const teacherSession = getTeacherSession(req);
    if (!teacherSession) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const { id } = req.params;
    const { answer } = req.body;

    const found = locateQuestion(id);
    if (!found) {
      res.status(404).json({ error: "Question not found" });
      return;
    }

    if (typeof answer !== "string" || !answer.trim() || answer.length > 1000) {
      res.status(400).json({ error: "Invalid answer" });
      return;
    }

    const board = boardOf(found.roomId);
    const updated: Question = {
      ...board[found.index],
      answer: answer.trim(),
      answeredBy: teacherSession.name || undefined,
      answeredAt: new Date().toISOString()
    };

    try {
      updateAnswer(updated);
    } catch (error) {
      console.error("Failed to persist answer:", error);
      res.status(500).json({ error: "Failed to save answer" });
      return;
    }

    board[found.index] = updated;
    notifyRoom(found.roomId, "question_answered", updated);

    res.json(updated);
  });

  // PUT to edit an existing answer (stores previous answer)
  app.put("/api/questions/:id/answer", (req, res) => {
    const teacherSession = getTeacherSession(req);
    if (!teacherSession) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const { id } = req.params;
    const { answer } = req.body;

    const found = locateQuestion(id);
    if (!found) {
      res.status(404).json({ error: "Question not found" });
      return;
    }

    if (typeof answer !== "string" || !answer.trim() || answer.length > 1000) {
      res.status(400).json({ error: "Invalid answer" });
      return;
    }

    const board = boardOf(found.roomId);
    const oldAnswer = board[found.index].answer;

    const updated: Question = {
      ...board[found.index],
      answer: answer.trim(),
      previousAnswer: oldAnswer,
      answeredBy: teacherSession.name || undefined,
      answeredAt: new Date().toISOString()
    };

    try {
      updateAnswer(updated);
    } catch (error) {
      console.error("Failed to persist edited answer:", error);
      res.status(500).json({ error: "Failed to save answer" });
      return;
    }

    board[found.index] = updated;
    notifyRoom(found.roomId, "question_answer_edited", updated);

    res.json(updated);
  });

  // Close the current board. Nothing is deleted: rows are archived and stay
  // reachable through the "include previous sessions" export.
  app.delete("/api/questions", (req, res) => {
    const teacherSession = getTeacherSession(req);
    if (!teacherSession) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    // One room at a time. Clearing every board at once from a single button is
    // exactly the mistake a teacher running three classes must not be able to
    // make by accident, so the room is named explicitly.
    const room = teacherRoom(req);
    if (!room) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    let archived: number;
    try {
      archived = archiveActiveQuestions(room.id);
      // A vote said "answer this one today". Once the board is cleared the
      // question is no longer today's, so the votes go with it rather than
      // greeting the next class as a number nobody cast.
      deleteVotesForRoom(room.id);
    } catch (error) {
      console.error("Failed to archive questions:", error);
      res.status(500).json({ error: "Failed to clear the board" });
      return;
    }

    boards.set(room.id, []);
    notifyRoom(room.id, "board_cleared", { archived });

    res.json({ archived, room: { id: room.id, name: room.name } });
  });

  /**
   * The room a teacher-authenticated request acts on, or null if it names one
   * that does not exist.
   *
   * The room token comes first. A teacher working a class holds that room's
   * token, so clearing the board or exporting it can only reach the class on
   * screen — there is no id to get wrong and no way to wipe another teacher's
   * room from a stale tab. `?room=` stays for scripts and for a panel that
   * predates rooms, and the main board is the default, so every link that
   * worked before still hits the board it always did.
   */
  const teacherRoom = (req: express.Request) => {
    const held = readRoomToken(getRoomToken(req));
    if (held) {
      return held;
    }
    const asked = typeof req.query.room === "string" ? req.query.room.trim() : "";
    return findRoomById(asked || DEFAULT_ROOM_ID);
  };

  // `?all=1` widens an export from the current board to every stored session,
  // and `?room=` picks the room. An export never spans rooms: a class's
  // questions belong to that class.
  const resolveExportScope = (req: express.Request) => {
    const room = teacherRoom(req);
    if (!room) {
      return null;
    }
    const includeArchived = req.query.all === "1" || req.query.all === "true";
    return {
      room,
      questions: includeArchived ? loadAllQuestions(room.id) : boardOf(room.id)
    };
  };

  // --------------------------------------------------------------------- votes

  /**
   * The identity a vote is counted against: this device, inside this room.
   *
   * A board has no accounts, so "one vote per student" can only ever mean one
   * vote per device. The device makes up an id once and keeps it; the server
   * never issues one, because issuing one would be a second thing to expire
   * and get wrong. A student who clears their browser storage can vote again
   * -- that is the honest limit of a board anyone can join by typing a code,
   * and the alternative is making students log in.
   *
   * Stored hashed, with the room mixed in, for two reasons: the raw id never
   * reaches the database, and the same device in two rooms is two unrelated
   * rows, so nothing here can line a student's votes up across their classes.
   */
  const voterKey = (room: Room, req: express.Request): string | null => {
    const header = req.header("x-voter-id");
    const raw = (typeof header === "string" ? header : String(req.query.voter ?? "")).trim();
    if (raw.length < 8 || raw.length > 100) {
      return null;
    }
    return createHash("sha256").update(room.id).update("\0").update(raw).digest("hex");
  };

  /** Everything a device needs to draw the vote counts and its own votes. */
  const voteSnapshot = (room: Room, voter: string | null) => ({
    counts: voteCounts(room.id),
    mine: voter ? votesByVoter(room.id, voter) : []
  });

  app.post("/api/questions/:id/vote", requireRoom, (req, res) => {
    const room = roomOf(req);
    const voter = voterKey(room, req);
    if (!voter) {
      res.status(400).json({ error: "A voter id is required" });
      return;
    }

    // The question has to be on this room's board. Looking it up by id alone
    // would let a device holding one room's token vote in another.
    const question = boardOf(room.id).find((q) => q.id === req.params.id);
    if (!question) {
      res.status(404).json({ error: "Question not found" });
      return;
    }

    try {
      insertVote(question.id, voter, new Date().toISOString());
    } catch (error) {
      console.error("Failed to record vote:", error);
      res.status(500).json({ error: "Failed to record the vote" });
      return;
    }

    // Already voted is not an error: a double tap on a phone is the ordinary
    // case. Either way the answer is the count, so the device ends up showing
    // the truth rather than its own guess.
    const votes = countVotes(question.id);
    notifyRoom(room.id, "question_voted", { id: question.id, votes });
    res.json({ id: question.id, votes, voted: true });
  });

  app.delete("/api/questions/:id/vote", requireRoom, (req, res) => {
    const room = roomOf(req);
    const voter = voterKey(room, req);
    if (!voter) {
      res.status(400).json({ error: "A voter id is required" });
      return;
    }

    const question = boardOf(room.id).find((q) => q.id === req.params.id);
    if (!question) {
      res.status(404).json({ error: "Question not found" });
      return;
    }

    try {
      deleteVote(question.id, voter);
    } catch (error) {
      console.error("Failed to withdraw vote:", error);
      res.status(500).json({ error: "Failed to withdraw the vote" });
      return;
    }

    const votes = countVotes(question.id);
    notifyRoom(room.id, "question_voted", { id: question.id, votes });
    res.json({ id: question.id, votes, voted: false });
  });

  // --------------------------------------------------------------------- polls

  /**
   * What a device should draw for the room's poll.
   *
   * The tally is held back until the teacher releases it. A class that can
   * watch the bars move answers the bars, not the question, and the teacher
   * loses the one thing the poll was for -- finding out what the room
   * actually thinks. Students still see how many have answered, because
   * "are we waiting for you?" is not a hint.
   *
   * `mine` is only included when the caller is identified, so the broadcast
   * sent to a whole room carries nobody's answer. A client that receives a
   * payload without the key keeps the answer it already knows is its own.
   */
  const pollSnapshot = (room: Room, voter: string | null) => {
    const poll = currentPoll(room.id);
    if (!poll) {
      return { poll: null, counts: null, total: 0, ...(voter ? { mine: null } : {}) };
    }

    const counts = pollTally(poll.id, poll.options.length);
    const total = counts.reduce((sum, n) => sum + n, 0);

    return {
      poll,
      counts: poll.showResults ? counts : null,
      total,
      ...(voter ? { mine: pollVoteOf(poll.id, voter) } : {})
    };
  };

  const broadcastPoll = (room: Room) => {
    notifyRoom(room.id, "poll", pollSnapshot(room, null));
  };

  app.get("/api/polls", requireRoom, (req, res) => {
    const room = roomOf(req);
    res.json(pollSnapshot(room, voterKey(room, req)));
  });

  /**
   * The tally, for the teacher, whether or not the class may see it.
   *
   * A teacher deciding when to close a poll has to know how it is going, and
   * the stream is shared with the students, so this is a request of its own
   * behind the teacher session rather than an event everyone receives.
   */
  app.get("/api/polls/:id/results", (req, res) => {
    if (!getTeacherSession(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const room = teacherRoom(req);
    if (!room) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    const poll = findPoll(room.id, req.params.id);
    if (!poll) {
      res.status(404).json({ error: "Poll not found" });
      return;
    }

    const counts = pollTally(poll.id, poll.options.length);
    res.json({ id: poll.id, counts, total: counts.reduce((sum, n) => sum + n, 0) });
  });

  app.post("/api/polls", (req, res) => {
    if (!getTeacherSession(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const room = teacherRoom(req);
    if (!room) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    const question = typeof req.body.question === "string" ? req.body.question.trim() : "";
    const options = Array.isArray(req.body.options)
      ? req.body.options.map((value: unknown) => (typeof value === "string" ? value.trim() : "")).filter(Boolean)
      : [];

    // Two is the fewest that is a question rather than a statement, and six
    // is as many as fit on a phone before a student has to scroll to see the
    // choice they were about to pick.
    if (!question || question.length > 300 || options.length < 2 || options.length > 6) {
      res.status(400).json({ error: "A poll needs a question and two to six options" });
      return;
    }
    if (options.some((option: string) => option.length > 120)) {
      res.status(400).json({ error: "An option is too long" });
      return;
    }

    const now = new Date().toISOString();
    const poll: Poll = {
      id: randomUUID(),
      roomId: room.id,
      question,
      options,
      status: "open",
      showResults: false,
      createdAt: now
    };

    try {
      // Opening a poll closes whatever was open. One poll at a time is what a
      // class is; leaving the old one open would mean two live questions and
      // a tally the teacher has to work out which of them belongs to.
      closeOpenPolls(room.id, now);
      insertPoll(poll);
    } catch (error) {
      console.error("Failed to open poll:", error);
      res.status(500).json({ error: "Failed to open the poll" });
      return;
    }

    broadcastPoll(room);
    res.status(201).json(poll);
  });

  app.patch("/api/polls/:id", (req, res) => {
    if (!getTeacherSession(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const room = teacherRoom(req);
    if (!room) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    const fields: { status?: "open" | "closed"; showResults?: boolean; closedAt?: string | null } = {};
    if (req.body.status === "closed" || req.body.status === "open") {
      fields.status = req.body.status;
      fields.closedAt = req.body.status === "closed" ? new Date().toISOString() : null;
    }
    if (typeof req.body.showResults === "boolean") {
      fields.showResults = req.body.showResults;
    }

    if (fields.status === undefined && fields.showResults === undefined) {
      res.status(400).json({ error: "Nothing to change" });
      return;
    }

    let changed: boolean;
    try {
      changed = updatePoll(room.id, req.params.id, fields);
    } catch (error) {
      console.error("Failed to update poll:", error);
      res.status(500).json({ error: "Failed to update the poll" });
      return;
    }

    if (!changed) {
      res.status(404).json({ error: "Poll not found" });
      return;
    }

    broadcastPoll(room);
    res.json(findPoll(room.id, req.params.id));
  });

  app.delete("/api/polls/:id", (req, res) => {
    if (!getTeacherSession(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const room = teacherRoom(req);
    if (!room) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    let removed: boolean;
    try {
      removed = deletePoll(room.id, req.params.id);
    } catch (error) {
      console.error("Failed to remove poll:", error);
      res.status(500).json({ error: "Failed to remove the poll" });
      return;
    }

    if (!removed) {
      res.status(404).json({ error: "Poll not found" });
      return;
    }

    broadcastPoll(room);
    res.json({ removed: true });
  });

  app.post("/api/polls/:id/vote", requireRoom, (req, res) => {
    const room = roomOf(req);
    const voter = voterKey(room, req);
    if (!voter) {
      res.status(400).json({ error: "A voter id is required" });
      return;
    }

    const poll = findPoll(room.id, req.params.id);
    if (!poll) {
      res.status(404).json({ error: "Poll not found" });
      return;
    }

    // A closed poll is closed. Without this a tab left open since before the
    // teacher closed it could still change the tally the class is looking at.
    if (poll.status !== "open") {
      res.status(409).json({ error: "This poll is closed" });
      return;
    }

    const optionIndex = Number(req.body.optionIndex);
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= poll.options.length) {
      res.status(400).json({ error: "Unknown option" });
      return;
    }

    try {
      castPollVote(poll.id, voter, optionIndex, new Date().toISOString());
    } catch (error) {
      console.error("Failed to record poll vote:", error);
      res.status(500).json({ error: "Failed to record the answer" });
      return;
    }

    broadcastPoll(room);
    res.json(pollSnapshot(room, voter));
  });


  // ------------------------------------------------------------- announcements

  /**
   * A notice the teacher pins above the board: a typo in the handout, a topic
   * to skip. It answers a question nobody has asked yet, which is why it is
   * not a question -- it needs no author, no answer, and it must be visible
   * before anyone types.
   *
   * Read with the room token, exactly like the board: a notice is part of what
   * the class sees. Written with a teacher session, like an answer.
   */
  app.get("/api/announcements", requireRoom, (req, res) => {
    res.json(listAnnouncements(roomOf(req).id));
  });

  app.post("/api/announcements", (req, res) => {
    const teacherSession = getTeacherSession(req);
    if (!teacherSession) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const room = teacherRoom(req);
    if (!room) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    const text = typeof req.body.text === "string" ? req.body.text.trim() : "";
    // Optional, and free text when given: the same label a student types into
    // the question form, so "1.22.1" matches "1.22.1" and the notice lands
    // beside the questions it is about.
    const topicNumber =
      typeof req.body.topicNumber === "string" ? req.body.topicNumber.trim() : "";

    if (!text || text.length > 500 || topicNumber.length > 20) {
      res.status(400).json({ error: "Invalid payload" });
      return;
    }

    const announcement: Announcement = {
      id: randomUUID(),
      roomId: room.id,
      topicNumber,
      text,
      createdBy: teacherSession.name || "",
      createdAt: new Date().toISOString()
    };

    try {
      insertAnnouncement(announcement);
    } catch (error) {
      console.error("Failed to persist announcement:", error);
      res.status(500).json({ error: "Failed to save the notice" });
      return;
    }

    notifyRoom(room.id, "announcements", listAnnouncements(room.id));
    res.status(201).json(announcement);
  });

  app.delete("/api/announcements/:id", (req, res) => {
    const teacherSession = getTeacherSession(req);
    if (!teacherSession) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const room = teacherRoom(req);
    if (!room) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    let removed: boolean;
    try {
      removed = deleteAnnouncement(room.id, req.params.id);
    } catch (error) {
      console.error("Failed to remove announcement:", error);
      res.status(500).json({ error: "Failed to remove the notice" });
      return;
    }

    if (!removed) {
      res.status(404).json({ error: "Notice not found" });
      return;
    }

    notifyRoom(room.id, "announcements", listAnnouncements(room.id));
    res.json({ removed: true });
  });

  /**
   * Where the lesson went, by topic.
   *
   * Same scope rules as an export -- the room on screen, and `?all=1` to
   * include sessions already cleared -- and the same function behind it as
   * the PDF's table, so the panel and the report cannot disagree.
   */
  app.get("/api/insights", (req, res) => {
    if (!isExportAuthorized(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const scope = resolveExportScope(req);
    if (!scope) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    res.json({
      room: { id: scope.room.id, name: scope.room.name },
      ...buildInsights(scope.questions, voteCounts(scope.room.id))
    });
  });

  // ------------------------------------------------------------------ summary

  /** The last summary built for this room, if there is one. */
  app.get("/api/summary", (req, res) => {
    if (!isExportAuthorized(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const room = teacherRoom(req);
    if (!room) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    const stored = latestSummary(room.id);
    if (!stored) {
      res.json({ summary: null, providerConfigured: summaryProviderConfigured() });
      return;
    }

    try {
      res.json({ summary: JSON.parse(stored.payload), providerConfigured: summaryProviderConfigured() });
    } catch {
      // A stored summary that will not parse is a summary that is gone, not
      // a reason to fail the request: the teacher can simply build another.
      res.json({ summary: null, providerConfigured: summaryProviderConfigured() });
    }
  });

  /**
   * Builds a summary of the room's questions.
   *
   * The grouping happens here, on this machine, always, and is already the
   * whole answer. A provider configured through QA_SUMMARY_URL is asked to
   * write that grouping up in prose afterwards; if it is slow, down, or
   * says nothing useful, the grouping is returned with a note saying so.
   * Nothing is ever withheld because an external service did not answer.
   */
  app.post("/api/summary", async (req, res) => {
    if (!isExportAuthorized(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    const scope = resolveExportScope(req);
    if (!scope) {
      res.status(404).json({ error: "Unknown room" });
      return;
    }

    const locale = typeof req.body?.locale === "string" && /^[a-zA-Z-]{2,10}$/.test(req.body.locale)
      ? req.body.locale
      : "pt-BR";

    let summary = buildLocalSummary(scope.questions, voteCounts(scope.room.id));

    // Opt-in only, and the local result is already complete before this runs.
    if (summaryProviderConfigured()) {
      summary = await addProviderNarrative(summary, locale);
    }

    try {
      insertSummary(
        randomUUID(),
        scope.room.id,
        summary.source,
        JSON.stringify(summary),
        summary.generatedAt
      );
      trimSummaries(scope.room.id);
    } catch (error) {
      // Not being able to keep it is not a reason not to show it.
      console.error("Failed to store summary:", error);
    }

    res.json({ summary, providerConfigured: summaryProviderConfigured() });
  });

  // ------------------------------------------------------------------ reports

  /**
   * The questions of one class between two dates, archived ones included.
   *
   * The ordinary export is about today's board. This one is about a term:
   * what a class asked in March, which topics kept coming back, how much of
   * it was ever answered. That means reading past the archive line, which is
   * exactly what clearing the board was designed not to destroy.
   *
   * Dates are read as whole days in the server's own timezone -- a teacher
   * asking for "the 3rd to the 14th" means those days as they lived them,
   * not as UTC cuts them.
   */
  const resolvePeriod = (req: express.Request) => {
    const room = teacherRoom(req);
    if (!room) {
      return null;
    }

    const parseDay = (value: unknown, endOfDay: boolean): Date | null => {
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return null;
      }
      const [year, month, day] = value.split("-").map(Number);
      const date = new Date(year, month - 1, day, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0);
      return Number.isNaN(date.getTime()) ? null : date;
    };

    // An open end is an open end: no `from` means "since the class started",
    // no `to` means "up to now". A teacher who gives neither gets everything,
    // which is a reasonable thing to ask for and a useless thing to refuse.
    const from = parseDay(req.query.from, false);
    const to = parseDay(req.query.to, true);

    const all = loadAllQuestions(room.id);
    const questions = all.filter((question) => {
      const at = new Date(question.createdAt).getTime();
      if (Number.isNaN(at)) return false;
      if (from && at < from.getTime()) return false;
      if (to && at > to.getTime()) return false;
      return true;
    });

    return { room, questions, from, to, storedTotal: all.length };
  };

  const periodLabel = (from: Date | null, to: Date | null) => {
    const day = (date: Date) => date.toLocaleDateString("pt-BR");
    if (from && to) return `${day(from)} a ${day(to)}`;
    if (from) return `desde ${day(from)}`;
    if (to) return `até ${day(to)}`;
    return "todo o período registrado";
  };

  app.get("/api/reports/period.xlsx", (req, res) => {
    if (!isExportAuthorized(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    try {
      const scope = resolvePeriod(req);
      if (!scope) {
        res.status(404).json({ error: "Unknown room" });
        return;
      }

      const counts = voteCounts(scope.room.id);
      const insights = buildInsights(scope.questions, counts);
      const workbook = XLSX.utils.book_new();

      // Three sheets rather than one: the numbers a teacher reports upward,
      // the topics they plan the next lesson from, and the questions
      // themselves for when somebody asks what a number is made of.
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet([
          { Campo: "Turma", Valor: scope.room.name },
          { Campo: "Período", Valor: periodLabel(scope.from, scope.to) },
          { Campo: "Perguntas no período", Valor: insights.totals.questions },
          { Campo: "Respondidas", Valor: insights.totals.answered },
          { Campo: "Pendentes", Valor: insights.totals.pending },
          { Campo: "Tópicos distintos", Valor: insights.totals.topics },
          { Campo: "Alunos distintos", Valor: insights.totals.students },
          { Campo: "Votos", Valor: insights.totals.votes },
          { Campo: "Perguntas guardadas na turma", Valor: scope.storedTotal },
          { Campo: "Gerado em", Valor: new Date().toLocaleString("pt-BR") }
        ]),
        "Resumo"
      );

      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(
          insights.topics.map((topic) => ({
            "Tópico": topic.topicNumber,
            "Perguntas": topic.total,
            "Respondidas": topic.answered,
            "Pendentes": topic.pending,
            "Votos": topic.votes,
            "Alunos": topic.students,
            "Primeira": new Date(topic.firstAt).toLocaleString("pt-BR"),
            "Última": new Date(topic.lastAt).toLocaleString("pt-BR")
          }))
        ),
        "Tópicos"
      );

      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(
          scope.questions.map((q, index) => ({
            "#": index + 1,
            "Tópico": q.topicNumber,
            "Aluno": q.studentName,
            "Pergunta": q.text,
            "Votos": counts[q.id] ?? 0,
            "Resposta": q.answer || "",
            "Respondido por": q.answeredBy || "",
            "Data Pergunta": q.createdAt ? new Date(q.createdAt).toLocaleString("pt-BR") : "",
            "Data Resposta": q.answeredAt ? new Date(q.answeredAt).toLocaleString("pt-BR") : ""
          }))
        ),
        "Perguntas"
      );

      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="qa-period-${Date.now()}.xlsx"`);
      res.send(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
    } catch (error) {
      console.error("Failed to build the period report:", error);
      res.status(500).json({ error: "Failed to generate the report" });
    }
  });

  app.get("/api/reports/period.pdf", (req, res) => {
    if (!isExportAuthorized(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    try {
      const scope = resolvePeriod(req);
      if (!scope) {
        res.status(404).json({ error: "Unknown room" });
        return;
      }

      const counts = voteCounts(scope.room.id);
      const insights = buildInsights(scope.questions, counts);

      const doc = new PDFDocument({ margin: 50, size: "A4", bufferPages: true });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="qa-period-${Date.now()}.pdf"`);
      doc.pipe(res);

      doc.rect(0, 0, doc.page.width, 110).fill("#4f46e5");
      doc.fillColor("#ffffff");
      doc.font("Helvetica-Bold").fontSize(20).text("Relatório do Período", 50, 28);
      doc.fontSize(11).font("Helvetica").text(scope.room.name, 50, 56);
      doc.fontSize(10).text(`Período: ${periodLabel(scope.from, scope.to)}`, 50, 73);
      doc.fontSize(9).text(`Gerado em ${new Date().toLocaleString("pt-BR")}`, 50, 88);

      const boxes: [string, string, string, string][] = [
        ["PERGUNTAS", String(insights.totals.questions), "#f3f4f6", "#111827"],
        ["RESPONDIDAS", String(insights.totals.answered), "#ecfdf5", "#065f46"],
        ["PENDENTES", String(insights.totals.pending), "#fffbeb", "#92400e"],
        ["ALUNOS", String(insights.totals.students), "#eef2ff", "#3730a3"]
      ];
      const boxY = 135;
      boxes.forEach(([label, value, background, ink], index) => {
        const x = 50 + index * 125;
        doc.rect(x, boxY, 115, 50).fill(background);
        doc.fillColor("#4b5563").font("Helvetica-Bold").fontSize(7.5).text(label, x + 10, boxY + 12);
        doc.fillColor(ink).fontSize(16).text(value, x + 10, boxY + 24);
      });

      doc.y = boxY + 72;

      if (insights.topics.length === 0) {
        doc.fillColor("#6b7280").font("Helvetica-Oblique").fontSize(11)
          .text("Nenhuma pergunta registrada neste período.", 50, doc.y);
        doc.end();
        return;
      }

      doc.fillColor("#111827").font("Helvetica-Bold").fontSize(13).text("Tópicos do período", 50, doc.y);
      doc.moveDown(0.6);

      const columns = [
        { label: "TÓPICO", x: 50, width: 150 },
        { label: "PERGUNTAS", x: 210, width: 80 },
        { label: "RESPONDIDAS", x: 295, width: 85 },
        { label: "PENDENTES", x: 385, width: 75 },
        { label: "VOTOS", x: 465, width: 50 },
        { label: "ALUNOS", x: 505, width: 45 }
      ];

      const headerY = doc.y;
      doc.rect(50, headerY, 495, 18).fill("#f3f4f6");
      doc.fillColor("#4b5563").font("Helvetica-Bold").fontSize(7.5);
      for (const column of columns) {
        doc.text(column.label, column.x + 4, headerY + 6, { width: column.width - 8 });
      }
      doc.y = headerY + 18;
      doc.font("Helvetica").fontSize(9);

      for (const topic of insights.topics) {
        if (doc.y + 16 > 750) {
          doc.addPage();
          doc.fillColor("#4f46e5").font("Helvetica-Bold").fontSize(9).text("Tópicos do período (continuação)", 50, 30);
          doc.strokeColor("#e5e7eb").moveTo(50, 42).lineTo(545, 42).stroke();
          doc.y = 55;
          doc.font("Helvetica").fontSize(9);
        }

        const rowY = doc.y;
        [
          topic.topicNumber,
          String(topic.total),
          String(topic.answered),
          String(topic.pending),
          String(topic.votes),
          String(topic.students)
        ].forEach((value, index) => {
          doc.fillColor(topic.pending > 0 ? "#92400e" : "#111827");
          doc.text(value, columns[index].x + 4, rowY + 3, {
            width: columns[index].width - 8,
            ellipsis: true,
            lineBreak: false
          });
        });
        doc.y = rowY + 16;
        doc.strokeColor("#f3f4f6").lineWidth(0.5).moveTo(50, doc.y - 2).lineTo(545, doc.y - 2).stroke();
      }

      // The questions themselves, so a number in the table above can always
      // be traced to what was actually asked.
      doc.addPage();
      doc.fillColor("#111827").font("Helvetica-Bold").fontSize(13).text("Perguntas do período", 50, 50);
      doc.y = 75;

      scope.questions.forEach((question, index) => {
        if (doc.y + 60 > 750) {
          doc.addPage();
          doc.fillColor("#4f46e5").font("Helvetica-Bold").fontSize(9).text("Perguntas do período (continuação)", 50, 30);
          doc.strokeColor("#e5e7eb").moveTo(50, 42).lineTo(545, 42).stroke();
          doc.y = 55;
        }

        doc.fillColor("#4b5563").font("Helvetica-Bold").fontSize(8.5)
          .text(
            `#${index + 1}  |  Tópico ${question.topicNumber}  |  ${question.studentName}  |  ${new Date(question.createdAt).toLocaleString("pt-BR")}`,
            50,
            doc.y,
            { width: 495 }
          );
        doc.moveDown(0.3);
        doc.fillColor("#111827").font("Helvetica").fontSize(10).text(question.text, 50, doc.y, { width: 495 });

        if (question.answer) {
          doc.moveDown(0.3);
          doc.fillColor("#065f46").font("Helvetica-Oblique").fontSize(9)
            .text(`Resposta${question.answeredBy ? ` (${question.answeredBy})` : ""}: ${question.answer}`, 60, doc.y, { width: 485 });
        } else {
          doc.moveDown(0.3);
          doc.fillColor("#92400e").font("Helvetica-Oblique").fontSize(9).text("Sem resposta.", 60, doc.y, { width: 485 });
        }

        doc.moveDown(0.8);
        doc.strokeColor("#f3f4f6").lineWidth(0.5).moveTo(50, doc.y).lineTo(545, doc.y).stroke();
        doc.moveDown(0.5);
      });

      doc.end();
    } catch (error) {
      console.error("Failed to build the period report PDF:", error);
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to generate the report" });
      }
    }
  });


  app.get("/api/questions/export", (req, res) => {
    if (!isExportAuthorized(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    try {
      const scope = resolveExportScope(req);
      if (!scope) {
        res.status(404).json({ error: "Unknown room" });
        return;
      }
      const exported = scope.questions;
      const data = exported.map((q, idx) => ({
        "#": idx + 1,
        "Tópico": q.topicNumber,
        "Aluno": q.studentName,
        "Pergunta": q.text,
        "Resposta": q.answer || "",
        "Respondido por": q.answeredBy || "",
        "Data Pergunta": q.createdAt ? new Date(q.createdAt).toLocaleString("pt-BR") : "",
        "Data Resposta": q.answeredAt ? new Date(q.answeredAt).toLocaleString("pt-BR") : ""
      }));

      const worksheet = XLSX.utils.json_to_sheet(data);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Perguntas e Respostas");

      const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });

      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="qa-log-${Date.now()}.xlsx"`);
      res.send(buffer);
    } catch (error) {
      console.error("Failed to export questions to Excel:", error);
      res.status(500).json({ error: "Failed to generate Excel file" });
    }
  });

  app.get("/api/questions/export/pdf", (req, res) => {
    if (!isExportAuthorized(req)) {
      res.status(401).json({ error: "Teacher access is required" });
      return;
    }

    try {
      const scope = resolveExportScope(req);
      if (!scope) {
        res.status(404).json({ error: "Unknown room" });
        return;
      }
      const exported = scope.questions;
      const doc = new PDFDocument({ margin: 50, size: "A4", bufferPages: true });

      // Pipe to response
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="qa-report-${Date.now()}.pdf"`);
      doc.pipe(res);

      const totalQuestions = exported.length;
      const totalAnswered = exported.filter(q => q.answer).length;
      const totalPending = totalQuestions - totalAnswered;

      // Header Banner (dark indigo background color)
      doc.rect(0, 0, doc.page.width, 110).fill("#4f46e5");
      doc.fillColor("#ffffff");
      doc.font("Helvetica-Bold").fontSize(20).text("Relatório de Perguntas e Respostas", 50, 30);
      doc.fontSize(10).font("Helvetica").text("Q&A Session Report — Dashboard Manager", 50, 56);
      doc.text(`Data do Relatório: ${new Date().toLocaleString("pt-BR")}`, 50, 72);

      // Summary Title
      doc.y = 135;
      doc.fillColor("#111827");
      doc.font("Helvetica-Bold").fontSize(13).text("Resumo da Sessão", 50, 135);
      
      const summaryY = 155;
      
      // Box 1: Total
      doc.rect(50, summaryY, 150, 50).fill("#f3f4f6");
      doc.fillColor("#4b5563").font("Helvetica-Bold").fontSize(8).text("TOTAL DE PERGUNTAS", 60, summaryY + 12);
      doc.fillColor("#111827").fontSize(16).text(String(totalQuestions), 60, summaryY + 24);

      // Box 2: Answered
      doc.rect(215, summaryY, 150, 50).fill("#ecfdf5");
      doc.fillColor("#047857").font("Helvetica-Bold").fontSize(8).text("RESPONDIDAS", 225, summaryY + 12);
      doc.fillColor("#065f46").fontSize(16).text(String(totalAnswered), 225, summaryY + 24);

      // Box 3: Pending
      doc.rect(380, summaryY, 150, 50).fill("#fffbeb");
      doc.fillColor("#b45309").font("Helvetica-Bold").fontSize(8).text("PENDENTES", 390, summaryY + 12);
      doc.fillColor("#92400e").fontSize(16).text(String(totalPending), 390, summaryY + 24);

      doc.y = summaryY + 70;

      // Where the lesson went, by topic. Built by the same function that
      // answers /api/insights, so the printed table and the panel on screen
      // cannot disagree -- a report that contradicts the screen makes the
      // teacher work out which one lied before they can use either.
      const insights = buildInsights(exported, voteCounts(scope.room.id));

      if (insights.topics.length > 0) {
        doc.strokeColor("#e5e7eb").lineWidth(1).moveTo(50, doc.y).lineTo(545, doc.y).stroke();
        doc.moveDown(0.8);

        doc.fillColor("#111827").font("Helvetica-Bold").fontSize(13).text("Tópicos que mais geraram perguntas", 50, doc.y);
        doc.moveDown(0.6);

        const columns = [
          { label: "TÓPICO", x: 50, width: 150 },
          { label: "PERGUNTAS", x: 210, width: 80 },
          { label: "RESPONDIDAS", x: 295, width: 85 },
          { label: "PENDENTES", x: 385, width: 75 },
          { label: "VOTOS", x: 465, width: 50 },
          { label: "ALUNOS", x: 505, width: 45 }
        ];

        const headerY = doc.y;
        doc.rect(50, headerY, 495, 18).fill("#f3f4f6");
        doc.fillColor("#4b5563").font("Helvetica-Bold").fontSize(7.5);
        for (const column of columns) {
          doc.text(column.label, column.x + 4, headerY + 6, { width: column.width - 8 });
        }
        doc.y = headerY + 18;

        doc.font("Helvetica").fontSize(9);
        for (const topic of insights.topics) {
          // A long list of topics must not run off the page; the same break
          // the question cards use, so a continued table looks like the rest.
          if (doc.y + 16 > 750) {
            doc.addPage();
            doc.fillColor("#4f46e5").font("Helvetica-Bold").fontSize(9).text("Tópicos (continuação)", 50, 30);
            doc.strokeColor("#e5e7eb").moveTo(50, 42).lineTo(545, 42).stroke();
            doc.y = 55;
            doc.font("Helvetica").fontSize(9);
          }

          const rowY = doc.y;
          const cells = [
            topic.topicNumber,
            String(topic.total),
            String(topic.answered),
            String(topic.pending),
            String(topic.votes),
            String(topic.students)
          ];

          doc.fillColor(topic.pending > 0 ? "#92400e" : "#111827");
          cells.forEach((value, index) => {
            doc.text(value, columns[index].x + 4, rowY + 3, {
              width: columns[index].width - 8,
              ellipsis: true,
              lineBreak: false
            });
          });

          doc.y = rowY + 16;
          doc.strokeColor("#f3f4f6").lineWidth(0.5).moveTo(50, doc.y - 2).lineTo(545, doc.y - 2).stroke();
        }

        doc.moveDown(0.8);
      }

      // Divider line
      doc.strokeColor("#e5e7eb").lineWidth(1).moveTo(50, doc.y).lineTo(545, doc.y).stroke();
      doc.moveDown(1.2);

      // List of questions
      if (exported.length === 0) {
        doc.fillColor("#6b7280").font("Helvetica-Oblique").fontSize(11).text("Nenhuma pergunta registrada nesta sessão.", 50, doc.y + 10);
      } else {
        exported.forEach((q, idx) => {
          const cardHeight = calculateCardHeight(doc, q);

          if (doc.y + cardHeight > 750) {
            doc.addPage();
            doc.fillColor("#4f46e5").font("Helvetica-Bold").fontSize(9).text("Relatório de Perguntas e Respostas (Continuação)", 50, 30);
            doc.strokeColor("#e5e7eb").moveTo(50, 42).lineTo(545, 42).stroke();
            doc.y = 55;
          }

          const cardY = doc.y;

          // Metadata header
          doc.fillColor("#4b5563").font("Helvetica").fontSize(8.5);
          const dateStr = q.createdAt ? new Date(q.createdAt).toLocaleString("pt-BR") : "";
          doc.text(`Pergunta #${idx + 1}  |  Tópico ${q.topicNumber}  |  Aluno: ${q.studentName}  |  ${dateStr}`, 50, cardY);
          
          // Question body
          doc.moveDown(0.35);
          doc.fillColor("#1f2937").font("Helvetica-Oblique").fontSize(10.5).text(`"${q.text}"`, 60, doc.y, { width: 470 });
          doc.moveDown(0.5);

          // Answer or Pending status
          if (q.answer) {
            const answerY = doc.y;
            const answerText = q.answer;
            const answeredBy = q.answeredBy ? `por ${q.answeredBy}` : "";
            const answeredDate = q.answeredAt ? `em ${new Date(q.answeredAt).toLocaleString("pt-BR")}` : "";
            
            // Calculate height of the answer block components
            doc.font("Helvetica-Bold").fontSize(9);
            const labelHeight = doc.heightOfString(`Resposta ${answeredBy} ${answeredDate}:`, { width: 450 });
            
            doc.font("Helvetica").fontSize(10);
            const bodyHeight = doc.heightOfString(answerText, { width: 450 });
            
            const boxHeight = labelHeight + 3 + bodyHeight + 14;
            
            doc.rect(55, answerY, 480, boxHeight).fill("#f3f4f6");
            doc.fillColor("#374151").font("Helvetica-Bold").fontSize(9).text(`Resposta ${answeredBy} ${answeredDate}:`, 65, answerY + 7);
            doc.fillColor("#111827").font("Helvetica").fontSize(10).text(answerText, 65, doc.y + 3, { width: 450 });
            doc.y = answerY + boxHeight + 8;
          } else {
            doc.fillColor("#dc2626").font("Helvetica-Bold").fontSize(9).text("●  Pendente de resposta", 60, doc.y);
            doc.y = doc.y + 12;
          }

          doc.moveDown(1.2);
          doc.strokeColor("#f3f4f6").lineWidth(1).moveTo(50, doc.y).lineTo(545, doc.y).stroke();
          doc.moveDown(0.8);
        });
      }

      // Dynamic page numbers footer.
      //
      // The footer sits at y=785, but with a 50pt bottom margin the writable
      // area of an A4 page ends at y=792. An 8pt line is ~9.6pt tall, so
      // PDFKit treated every footer as an overflow and appended a fresh page
      // for it — turning a 9-page report into 9 content pages with no numbers
      // followed by 9 near-blank pages carrying only the numbers. Dropping the
      // bottom margin while stamping keeps the text on the page it belongs to.
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);

        const bottomMargin = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;

        doc.fillColor("#9ca3af").font("Helvetica").fontSize(8);
        doc.text(`Página ${i + 1} de ${range.count}`, 50, 785, { align: "center", width: 495 });

        doc.page.margins.bottom = bottomMargin;
      }

      doc.end();
    } catch (error) {
      console.error("Failed to export questions to PDF:", error);
      res.status(500).json({ error: "Failed to generate PDF file" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = typeof __dirname !== 'undefined'
      ? __dirname
      : path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // TLS material lives beside the database so a device that accepted the
  // certificate keeps working across restarts.
  const tls = cloud || !isTlsEnabled() ? null : ensureCertificate(path.dirname(databaseFile));

  if (tls) {
    console.log(`[server] TLS enabled, certificate: ${tls.certPath}`);
    if (tls.generated) {
      console.log("[server] A new self-signed certificate was created. Browsers will");
      console.log("[server] warn once per device; choose Advanced and proceed.");
    }
  } else if (cloud) {
    console.log("[server] TLS handled by the platform; serving plain HTTP behind its proxy.");
  } else {
    console.warn("[server] WARNING: TLS is off (QA_TLS=off). The teacher password");
    console.warn("[server] crosses the network in cleartext and can be read by anyone");
    console.warn("[server] sniffing this Wi-Fi.");
  }

  // On a platform the router forwards only to the port it assigned, so trying
  // the next one would leave the app reachable by nobody. Bind once or fail.
  const { port, server } = cloud
    ? await listenExactly(app, preferredPort, HOST, tls)
    : await listenWithFallback(app, preferredPort, HOST, tls);

  boundPort = port;
  boundSecure = Boolean(tls);

  installShutdownHandlers(server);

  if (cloud) {
    console.log(`[server] Cloud mode: ${platformName()}, listening on ${HOST}:${port}`);
    console.log(`[server] Room code: ${isRoomCodeRequired() ? "required" : "NOT set"}`);
    for (const warning of warnAboutCloudConfiguration(path.dirname(databaseFile))) {
      console.warn(`[server] WARNING: ${warning}`);
    }
  } else {
    logAvailableUrls(port, Boolean(tls));
  }
}

/**
 * Closes everything a redeploy interrupts.
 *
 * Platforms send SIGTERM and then kill the process a few seconds later. Open
 * SSE responses never end on their own, so without this the server would sit
 * there until the hard kill, cutting students off mid-write instead of letting
 * them reconnect to the new instance.
 */
function installShutdownHandlers(server: http.Server | https.Server) {
  let shuttingDown = false;

  const shutdown = (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[server] ${signal} received, shutting down.`);

    for (const set of listeners.values()) {
      for (const client of set) {
        try {
          client.end();
        } catch {
          // Already gone.
        }
      }
    }
    listeners.clear();

    server.close(() => {
      try {
        closeDatabase();
      } catch (error) {
        console.error("Failed to close the database:", error);
      }
      process.exit(0);
    });

    // Do not let a stuck socket hold the deploy open.
    setTimeout(() => process.exit(0), 8000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

startServer();

/**
 * Previous CPU sample, so usage can be reported as a percentage over the
 * interval between two calls rather than since the process started.
 */
let lastCpuSample: { at: number; usage: NodeJS.CpuUsage } | null = null;

/**
 * Real process metrics for the desktop dashboard.
 *
 * The panel used to draw Math.random() values here, which looked plausible and
 * told the teacher nothing. These come from the process actually serving the
 * class.
 */
function readRuntimeMetrics() {
  const memory = process.memoryUsage();
  const now = Date.now();
  const usage = process.cpuUsage();

  let cpuPercent: number | null = null;
  if (lastCpuSample) {
    const elapsedMs = now - lastCpuSample.at;
    if (elapsedMs > 0) {
      // cpuUsage() is in microseconds of CPU time across user and system.
      const usedMicros =
        usage.user - lastCpuSample.usage.user + (usage.system - lastCpuSample.usage.system);
      const percent = (usedMicros / 1000 / elapsedMs) * 100;
      // One core can exceed 100% on multi-core machines; clamp for the gauge.
      cpuPercent = Math.max(0, Math.min(100, Math.round(percent * 10) / 10));
    }
  }
  lastCpuSample = { at: now, usage };

  return {
    cpuPercent,
    memoryUsedMb: Math.round(memory.rss / 1024 / 1024),
    heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
    uptimeSeconds: Math.round(process.uptime())
  };
}

function getPreferredPort(value: string | undefined) {
  const port = Number(value ?? 3000);

  if (Number.isInteger(port) && port > 0 && port <= 65535) {
    return port;
  }

  console.warn(`Invalid PORT "${value}", falling back to 3000.`);
  return 3000;
}

function calculateCardHeight(doc: any, q: Question): number {
  let height = 12; // Metadata header (Helvetica 8.5)
  height += 5;     // Spacing (moveDown 0.35)
  
  doc.font("Helvetica-Oblique").fontSize(10.5);
  height += doc.heightOfString(`"${q.text}"`, { width: 470 });
  
  height += 7;     // Spacing (moveDown 0.5)
  
  if (q.answer) {
    const answeredBy = q.answeredBy ? `por ${q.answeredBy}` : "";
    const answeredDate = q.answeredAt ? `em ${new Date(q.answeredAt).toLocaleString("pt-BR")}` : "";
    
    doc.font("Helvetica-Bold").fontSize(9);
    const labelHeight = doc.heightOfString(`Resposta ${answeredBy} ${answeredDate}:`, { width: 450 });
    
    doc.font("Helvetica").fontSize(10);
    const bodyHeight = doc.heightOfString(q.answer, { width: 450 });
    
    height += labelHeight + 3 + bodyHeight + 14; // Grey box height + internal padding
  } else {
    height += 12; // Pending status height
  }
  
  height += 15; // Spacing (moveDown 1.2)
  height += 1;  // Divider line stroke
  height += 10; // Spacing (moveDown 0.8)
  
  return height;
}

interface TlsOptions {
  key: string;
  cert: string;
}

interface Listening {
  port: number;
  server: http.Server | https.Server;
}

function listen(app: express.Express, port: number, host: string, tls: TlsOptions | null) {
  return new Promise<Listening>((resolve, reject) => {
    // One Express app, served over TLS or plain HTTP depending on configuration.
    const server = tls
      ? https.createServer({ key: tls.key, cert: tls.cert }, app)
      : http.createServer(app);

    // Increase max listeners to support 100+ simultaneous SSE connections
    server.setMaxListeners(300);

    // Long keep-alive and header timeout for SSE
    server.keepAliveTimeout = 120_000;
    server.headersTimeout = 125_000;

    server.once("listening", () => {
      server.off("error", reject);
      console.log(`[server] Max listeners set to ${server.getMaxListeners()}, keepAliveTimeout=${server.keepAliveTimeout}ms`);
      resolve({ port, server });
    });

    server.once("error", reject);
    server.listen(port, host);
  });
}

async function listenWithFallback(
  app: express.Express,
  preferredPort: number,
  host: string,
  tls: TlsOptions | null
) {
  const ports = Array.from({ length: 20 }, (_, index) => preferredPort + index);

  for (const port of ports) {
    try {
      return await listen(app, port, host, tls);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") {
        throw error;
      }

      console.warn(`Port ${port} is already in use, trying ${port + 1}...`);
    }
  }

  throw new Error(`No available port found between ${preferredPort} and ${preferredPort + ports.length - 1}`);
}

/**
 * Binds the requested port or fails. Used in cloud mode, where silently moving
 * to another port would make the app unreachable rather than resilient.
 */
async function listenExactly(
  app: express.Express,
  port: number,
  host: string,
  tls: TlsOptions | null
) {
  try {
    return await listen(app, port, host, tls);
  } catch (error) {
    throw new Error(
      `Could not bind ${host}:${port} (${(error as NodeJS.ErrnoException).code}). ` +
        "In cloud mode the platform routes only to the assigned port, so no fallback is attempted.",
      { cause: error }
    );
  }
}

function logAvailableUrls(port: number, secure: boolean) {
  const scheme = secure ? "https" : "http";
  const urls = [
    `Local:   ${scheme}://localhost:${port}`,
    ...getLanAddresses().map(address => `Network: ${scheme}://${address}:${port}`)
  ];

  console.log("Server running:");
  urls.forEach(url => console.log(`  ${url}`));
  console.log("Interfaces:");
  console.log("  Student: /student");
  console.log("  Teacher: /teacher");
  console.log("  Legacy routes still work: /aluno and /professor");
}
