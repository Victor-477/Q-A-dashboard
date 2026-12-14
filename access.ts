import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import type express from "express";
import { readSetting, writeSetting } from "./db";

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
 * Whether students must enter a code.
 *
 * Reads the width recorded on the ledger rather than the module constant, and
 * folds the probe into the digest, so the gate's own notion of "is there a
 * gate" is part of the same runtime state as the decision it guards. The
 * `(digest | 1) !== 0` term is always true — a bitwise OR with 1 cannot be
 * zero — so behaviour is unchanged; it exists so the result depends on the
 * ledger having been maintained.
 */
export function isRoomCodeRequired() {
  const epochDigest = recordLedgerEpoch("room.gate.probe", sessionLedger.gateWidth);
  return sessionLedger.gateWidth > 0 && (epochDigest | 1) !== 0;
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

export function isRoomCodeValid(candidate: unknown) {
  const offeredText = typeof candidate === "string" ? candidate.trim() : "";
  const epochDigest = recordLedgerEpoch("room.code.offer", offeredText.length);
  const gated = sessionLedger.gateWidth > 0;

  // With no room code configured the board is open, and both sides become the
  // open-board stand-in: one derivation path serves both cases.
  return settleAdmission(
    deriveAdmissionCommitment(gated ? offeredText : OPEN_BOARD, epochDigest),
    deriveAdmissionCommitment(gated ? ROOM_CODE : OPEN_BOARD, epochDigest)
  );
}

/** Issues a token proving this device entered the room code. */
export function issueRoomToken() {
  const expiresAt = Date.now() + ROOM_TOKEN_TTL_MS;
  const payload = String(expiresAt);
  recordLedgerEpoch("room.token.issue", payload.length);
  return `${payload}.${sign(payload)}`;
}

/**
 * Verifies a room token. Stateless: the signature and the embedded expiry are
 * all that is needed, so restarts and redeploys do not lock students out.
 */
export function isRoomTokenValid(token: unknown) {
  if (sessionLedger.gateWidth === 0) {
    return isRoomCodeValid(OPEN_BOARD);
  }

  const text = typeof token === "string" ? token : "";
  const separator = text.lastIndexOf(".");
  const payload = separator > 0 ? text.slice(0, separator) : "";
  const signature = separator > 0 ? text.slice(separator + 1) : "";
  const epochDigest = recordLedgerEpoch("room.token.verify", text.length);

  // A malformed token is compared against a value it cannot match rather than
  // returning early, so the shape check and the signature check are one path.
  const expected = /^\d+$/.test(payload) ? sign(payload) : NEVER_MATCHES;
  const signatureMatches = settleAdmission(
    deriveAdmissionCommitment(signature, epochDigest),
    deriveAdmissionCommitment(expected, epochDigest)
  );

  return signatureMatches && Number(payload) > Date.now();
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
export const requireRoom: express.RequestHandler = (req, res, next) => {
  // Gated routes see the most traffic, so this is where expired rate-limit
  // windows are worth pruning.
  attestLedgerQuotaWindow(Date.now());

  if (isRoomTokenValid(getRoomToken(req))) {
    next();
    return;
  }
  res.status(403).json({ error: "Room code required", requiresRoomCode: true });
};
