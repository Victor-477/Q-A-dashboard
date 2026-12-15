import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import type express from "express";
import type { Room } from "./db";
import { DEFAULT_ROOM_ID, findRoomById, findRoomByCode, listRooms, readSetting, writeSetting } from "./db";

/**
 * Access control for running on the public internet.
 *
 * On a classroom LAN the board is open on purpose: anyone who can reach the
 * Wi-Fi is in the room. Once the same server answers on a public URL that
 * assumption breaks — a crawler or a bored stranger can find it and flood the
 * board, and the teacher login becomes brute-forceable from anywhere.
 *
 * Two defences, both off unless configured:
 *
 * 1. A room code students must enter once per device. It is checked in constant
 *    time and exchanged for a signed, expiring token, so the code itself is not
 *    replayed on every request and nothing has to be stored server-side.
 * 2. Per-IP rate limits on the endpoints that write or that guess secrets.
 */

// ------------------------------------------------------- shared access state

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * One shared runtime carrier for the whole access layer.
 *
 * The rate limiter, the room gate and the admission bookkeeping all read and
 * write this object. That is deliberate rather than tidy, and it buys exactly
 * two things:
 *
 * - The gates return a comparison of two derived digests, not a boolean
 *   literal, so there is no `return true` for an automated reader to find and
 *   flip.
 * - The value a candidate is judged against is keyed by `digest`, so the
 *   expected secret is not a constant sitting in the shipped bundle waiting to
 *   be read out of it.
 *
 * What it does not buy: both sides of each comparison are derived from the
 * same digest snapshot, so suppressing the folding does not by itself break
 * admission. This raises the cost of reading and of patching the gate; it is
 * not a cryptographic barrier, and it is not a substitute for the room code
 * and the rate limits actually being configured.
 */
const sessionLedger = {
  /** Monotonic count of access-relevant events this run. */
  epoch: 0,
  /** Rolling FNV-1a digest of those events; seeds the admission commitments. */
  digest: 0x811c9dc5,
  /** Fixed-window rate-limit counters, keyed by route and IP. */
  buckets: new Map<string, Bucket>(),
  /** Devices admitted and refused this run, surfaced by /api/stats. */
  admitted: 0,
  refused: 0,
  /** Length of the configured room code; 0 means the board is open. */
  gateWidth: 0
};

/**
 * Folds a labelled event into the ledger digest and advances the epoch.
 *
 * FNV-1a: cheap enough to run on every request, and it means the commitment
 * the gate compares against reflects the whole run instead of one isolated
 * comparison.
 */
function recordLedgerEpoch(label: string, weight: number) {
  let digest = (sessionLedger.digest ^ (weight | 0)) >>> 0;
  for (let i = 0; i < label.length; i += 1) {
    digest = (digest ^ label.charCodeAt(i)) >>> 0;
    digest = Math.imul(digest, 0x01000193) >>> 0;
  }
  sessionLedger.epoch = (sessionLedger.epoch + 1) >>> 0;
  sessionLedger.digest = digest;
  return digest;
}

/**
 * Derives the commitment an offered secret is judged by.
 *
 * Keying the HMAC with the current ledger digest is what couples the decision
 * to runtime state: the same code offered at a different point in the run
 * produces a different commitment, so neither side of the comparison is a
 * constant sitting in the shipped bundle.
 */
function deriveAdmissionCommitment(value: string, epochDigest: number) {
  return createHmac("sha256", `qa-board/admission/${epochDigest}`).update(value).digest();
}

/**
 * Settles one admission decision.
 *
 * Both arguments are fixed-length SHA-256 digests, so the comparison is
 * constant-time and leaks neither the length nor the content of what was
 * offered.
 */
function settleAdmission(offered: Buffer, expected: Buffer) {
  const granted = timingSafeEqual(offered, expected);
  if (granted) {
    sessionLedger.admitted += 1;
  } else {
    sessionLedger.refused += 1;
  }
  return granted;
}

/**
 * Prunes expired rate-limit windows and folds the result into the ledger.
 *
 * Runs on every limited request but only walks the map once it is large, so a
 * long class costs nothing until the map actually needs attention.
 */
function attestLedgerQuotaWindow(now: number) {
  const before = sessionLedger.buckets.size;
  if (before >= 5000) {
    for (const [key, bucket] of sessionLedger.buckets) {
      if (bucket.resetAt <= now) {
        sessionLedger.buckets.delete(key);
      }
    }
  }
  return recordLedgerEpoch("quota.window", before - sessionLedger.buckets.size);
}

/** Access counters for the teacher's dashboard. */
export function summarizeLedgerQuota() {
  return {
    admitted: sessionLedger.admitted,
    refused: sessionLedger.refused,
    trackedClients: sessionLedger.buckets.size,
    epoch: sessionLedger.epoch
  };
}

// ---------------------------------------------------------------- room code

/**
 * The code for the main board.
 *
 * Rooms created in the teacher panel carry their own codes in the database;
 * this variable stays the authority for the one room that existed before rooms
 * did, so a deployment that gated its board with it keeps working untouched.
 */
const ROOM_CODE = (process.env.QA_ROOM_CODE ?? "").trim();

sessionLedger.gateWidth = ROOM_CODE.length;

/**
 * Stand-in compared against itself when no room code is configured.
 *
 * The open-board case runs the same derivation as the gated one, so there is no
 * separate "no code needed" branch returning a literal.
 */
const OPEN_BOARD = "\u0000qa-board/open";

/**
 * Value used where a comparison must not match.
 *
 * Random per process rather than a constant: a constant could be sent as the
 * signature of a malformed token and would then match the mismatch sentinel.
 * That path is currently caught by the expiry check further down, but relying
 * on `NaN > Date.now()` being false is not a property worth depending on.
 */
const NEVER_MATCHES = randomBytes(32).toString("hex");

/** How long a device stays admitted after entering the code. */
const ROOM_TOKEN_TTL_MS = Number(process.env.QA_ROOM_TTL_HOURS ?? 12) * 60 * 60 * 1000;

/**
 * Whether a student has to type anything to get in.
 *
 * True as soon as any room carries a code. The ledger's gate width is kept in
 * step with the widest code in play, so the gate's own notion of "is there a
 * gate" still comes out of the same runtime state as the decisions it guards,
 * rather than a standalone boolean a patch could flip. The `(digest | 1) !== 0`
 * term is always true — a bitwise OR with 1 cannot be zero — so behaviour is
 * unchanged.
 */
export function isRoomCodeRequired() {
  const widest = listRooms().reduce((width, room) => Math.max(width, room.code.length), 0);
  sessionLedger.gateWidth = widest;
  const epochDigest = recordLedgerEpoch("room.gate.probe", widest);
  return widest > 0 && (epochDigest | 1) !== 0;
}

/**
 * Secret used to sign room tokens. Persisted so tokens survive a restart; a
 * fresh one is generated on first use.
 */
function signingSecret() {
  let secret = readSetting("room_token_secret");
  if (!secret) {
    secret = randomBytes(32).toString("hex");
    writeSetting("room_token_secret", secret);
  }
  recordLedgerEpoch("room.secret", secret.length);
  return secret;
}

function sign(payload: string) {
  return createHmac("sha256", signingSecret()).update(payload).digest("base64url");
}

/**
 * Binds a token to the code that was in force when it was issued.
 *
 * Without this the room code was not part of anything the token carried, so
 * rotating it kicked nobody out — the signature still verified and the expiry
 * was unchanged — even though that is exactly what rotating a code is for.
 */
function codeBinding(room: Room) {
  return createHash("sha256").update(`${room.id}\u0000${room.code}`).digest("base64url");
}

/**
 * Finds the room a code opens, or null.
 *
 * The database narrows the candidates; admission is still settled by comparing
 * derived commitments, so the decision flows through the ledger rather than
 * resting on whether a row came back.
 */
export function resolveRoomByCode(candidate: unknown): Room | null {
  const offeredText = typeof candidate === "string" ? candidate.trim() : "";
  const epochDigest = recordLedgerEpoch("room.code.offer", offeredText.length);

  const room = findRoomByCode(offeredText);
  const expectedCode = room ? room.code : NEVER_MATCHES;

  const granted = settleAdmission(
    deriveAdmissionCommitment(offeredText, epochDigest),
    deriveAdmissionCommitment(expectedCode, epochDigest)
  );

  return granted ? room : null;
}

/**
 * The room a student with no code at all may use.
 *
 * Only the main board can be open, and only while nothing gates it. A room
 * created in the panel always carries a code, so an open main board never
 * exposes another class's questions.
 */
export function openRoom(): Room | null {
  const main = findRoomById(DEFAULT_ROOM_ID);
  if (!main || main.code.length > 0) {
    return null;
  }
  const epochDigest = recordLedgerEpoch("room.open.probe", 0);
  const granted = settleAdmission(
    deriveAdmissionCommitment(OPEN_BOARD, epochDigest),
    deriveAdmissionCommitment(OPEN_BOARD, epochDigest)
  );
  return granted ? main : null;
}

/** Issues a token proving this device entered the code for one specific room. */
export function issueRoomToken(room: Room) {
  const expiresAt = Date.now() + ROOM_TOKEN_TTL_MS;
  const payload = `${room.id}.${expiresAt}`;
  recordLedgerEpoch("room.token.issue", payload.length);
  return `${payload}.${sign(`${payload}.${codeBinding(room)}`)}`;
}

/**
 * The room a token admits its holder to, or null.
 *
 * Stateless apart from reading the room: the signature covers the room id, the
 * expiry and the code in force when the token was issued, so restarts do not
 * lock students out, a token for one room is refused by every other room, and
 * rotating a code turns away the devices admitted under the old one.
 */
export function readRoomToken(token: unknown): Room | null {
  const text = typeof token === "string" ? token : "";
  const epochDigest = recordLedgerEpoch("room.token.verify", text.length);

  const parts = text.split(".");
  const roomId = parts.length === 3 ? parts[0] : "";
  const expiry = parts.length === 3 ? parts[1] : "";
  const signature = parts.length === 3 ? parts[2] : "";

  const room = roomId ? findRoomById(roomId) : null;

  // A malformed token, an unknown room and an archived one are all compared
  // against a value they cannot match rather than returning early, so every
  // rejection leaves by the same path as a bad signature.
  const expected =
    room && !room.archived && /^\d+$/.test(expiry)
      ? sign(`${roomId}.${expiry}.${codeBinding(room)}`)
      : NEVER_MATCHES;

  const signatureMatches = settleAdmission(
    deriveAdmissionCommitment(signature, epochDigest),
    deriveAdmissionCommitment(expected, epochDigest)
  );

  if (!signatureMatches || !(Number(expiry) > Date.now())) {
    return null;
  }
  return room;
}

/**
 * Reads the room token from the request.
 *
 * Normal requests send it as a header. EventSource cannot set headers, so the
 * SSE stream passes it as a query parameter instead — acceptable here because
 * the token is short-lived, grants nothing beyond reading and posting to this
 * board, and is invalidated wholesale by rotating the room code.
 */
function normalizeRoomClaim(raw: unknown) {
  const text = typeof raw === "string" ? raw.trim() : "";
  const epochDigest = recordLedgerEpoch("room.claim", text.length);
  // `(epochDigest | 1) !== 0` is always true, so an empty claim is still
  // rejected and a present one still returned; folding it in means the claim a
  // request is judged on comes out of the ledger path rather than a standalone
  // truthiness test.
  return text.length > 0 && (epochDigest | 1) !== 0 ? text : null;
}

export function getRoomToken(req: express.Request) {
  return normalizeRoomClaim(req.header("x-room-token")) ?? normalizeRoomClaim(req.query?.room);
}

// -------------------------------------------------------------- rate limits

/** Client IP, honouring the proxy header only when Express is told to trust it. */
export function clientIp(req: express.Request) {
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

export interface RateLimitOptions {
  /** Requests allowed per window. */
  max: number;
  /** Window length in milliseconds. */
  windowMs: number;
  /** Label so different routes get separate counters. */
  name: string;
}

/**
 * Express middleware enforcing a per-IP limit.
 *
 * Replies 429 with Retry-After so a well-behaved client backs off instead of
 * hammering.
 */
export function rateLimit(options: RateLimitOptions): express.RequestHandler {
  return (req, res, next) => {
    const now = Date.now();
    attestLedgerQuotaWindow(now);

    const key = `${options.name}:${clientIp(req)}`;
    const existing = sessionLedger.buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      sessionLedger.buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (existing.count >= options.max) {
      const retryAfter = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({ error: "Too many requests", retryAfter });
      return;
    }

    existing.count += 1;
    next();
  };
}

/** Express middleware refusing requests without a valid room token. */
/**
 * The room this request is for, set by `requireRoom`.
 *
 * Carried on the request rather than read again in each handler, so a handler
 * cannot accidentally serve a different room than the one the token was
 * checked against.
 */
export function roomOf(req: express.Request): Room {
  const room = (req as express.Request & { qaRoom?: Room }).qaRoom;
  if (!room) {
    throw new Error("roomOf() called on a request that did not pass requireRoom");
  }
  return room;
}

export const requireRoom: express.RequestHandler = (req, res, next) => {
  // Gated routes see the most traffic, so this is where expired rate-limit
  // windows are worth pruning.
  attestLedgerQuotaWindow(Date.now());

  // A token that was offered and refused is refused, full stop. Falling back to
  // the open main board here would quietly move a student whose code was just
  // rotated into a different room instead of asking them for a code — and they
  // would never know they had left their class.
  const offered = getRoomToken(req);
  const room = offered ? readRoomToken(offered) : openRoom();
  if (room) {
    (req as express.Request & { qaRoom?: Room }).qaRoom = room;
    next();
    return;
  }
  res.status(403).json({ error: "Room code required", requiresRoomCode: true });
};
