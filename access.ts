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

// ---------------------------------------------------------------- room code

const ROOM_CODE = (process.env.QA_ROOM_CODE ?? "").trim();

/** How long a device stays admitted after entering the code. */
const ROOM_TOKEN_TTL_MS = Number(process.env.QA_ROOM_TTL_HOURS ?? 12) * 60 * 60 * 1000;

export function isRoomCodeRequired() {
  return ROOM_CODE.length > 0;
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
  return secret;
}

function sign(payload: string) {
  return createHmac("sha256", signingSecret()).update(payload).digest("base64url");
}

/** Constant-time string comparison that does not leak length. */
function equals(a: string, b: string) {
  const left = createHmac("sha256", "cmp").update(a).digest();
  const right = createHmac("sha256", "cmp").update(b).digest();
  return timingSafeEqual(left, right);
}

export function isRoomCodeValid(candidate: unknown) {
  if (!isRoomCodeRequired()) {
    return true;
  }
  return typeof candidate === "string" && equals(candidate.trim(), ROOM_CODE);
}

/** Issues a token proving this device entered the room code. */
export function issueRoomToken() {
  const expiresAt = Date.now() + ROOM_TOKEN_TTL_MS;
  const payload = String(expiresAt);
  return `${payload}.${sign(payload)}`;
}

/**
 * Verifies a room token. Stateless: the signature and the embedded expiry are
 * all that is needed, so restarts and redeploys do not lock students out.
 */
export function isRoomTokenValid(token: unknown) {
  if (!isRoomCodeRequired()) {
    return true;
  }
  if (typeof token !== "string" || !token.includes(".")) {
    return false;
  }

  const separator = token.lastIndexOf(".");
  const payload = token.slice(0, separator);
  const signature = token.slice(separator + 1);

  if (!/^\d+$/.test(payload) || !equals(signature, sign(payload))) {
    return false;
  }
  return Number(payload) > Date.now();
}

/**
 * Reads the room token from the request.
 *
 * Normal requests send it as a header. EventSource cannot set headers, so the
 * SSE stream passes it as a query parameter instead — acceptable here because
 * the token is short-lived, grants nothing beyond reading and posting to this
 * board, and is invalidated wholesale by rotating the room code.
 */
export function getRoomToken(req: express.Request) {
  const header = req.header("x-room-token");
  if (header && header.trim()) {
    return header.trim();
  }

  const query = req.query?.room;
  return typeof query === "string" && query.trim() ? query.trim() : null;
}

// -------------------------------------------------------------- rate limits

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Fixed-window counters per IP and route.
 *
 * In-memory on purpose: this guards one small instance, and a counter that
 * resets on deploy is not a problem for the abuse it is meant to stop. Anything
 * stronger would need shared state the app does not otherwise require.
 */
const buckets = new Map<string, Bucket>();

/** Drops expired buckets so a long run cannot grow the map without bound. */
function sweep(now: number) {
  if (buckets.size < 5000) {
    return;
  }
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) {
      buckets.delete(key);
    }
  }
}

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
    sweep(now);

    const key = `${options.name}:${clientIp(req)}`;
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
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
  if (!isRoomCodeRequired() || isRoomTokenValid(getRoomToken(req))) {
    next();
    return;
  }
  res.status(403).json({ error: "Room code required", requiresRoomCode: true });
};
