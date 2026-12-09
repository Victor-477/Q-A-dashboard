/**
 * Room code membership on the client.
 *
 * When the server is published on the internet it can require a short code
 * before a device may read or post to the board. The code is exchanged once for
 * a signed, expiring token which is then attached to every request.
 */

const ROOM_TOKEN_KEY = 'qa-board.roomToken';

export function getRoomToken(): string | null {
  try {
    return window.localStorage.getItem(ROOM_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setRoomToken(token: string) {
  try {
    window.localStorage.setItem(ROOM_TOKEN_KEY, token);
  } catch {
    /* private mode: the session still works, it just re-asks on reload */
  }
}

export function clearRoomToken() {
  try {
    window.localStorage.removeItem(ROOM_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

/** Adds the room token to a set of request headers, when there is one. */
export function withRoomHeaders(headers: Record<string, string> = {}): Record<string, string> {
  const token = getRoomToken();
  return token ? { ...headers, 'X-Room-Token': token } : headers;
}

/**
 * EventSource cannot send custom headers, so the stream carries the token in
 * the query string instead.
 */
export function eventsUrl(): string {
  const token = getRoomToken();
  return token ? `/api/events?room=${encodeURIComponent(token)}` : '/api/events';
}

/** Exchanges a room code for a token. Returns false when the code is wrong. */
export async function joinRoom(code: string): Promise<boolean> {
  const res = await fetch('/api/room/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code })
  });

  if (!res.ok) {
    return false;
  }

  const data = await res.json();
  if (typeof data.token === 'string' && data.token) {
    setRoomToken(data.token);
  }
  return true;
}
