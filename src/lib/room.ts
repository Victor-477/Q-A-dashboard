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

const VOTER_ID_KEY = 'qa-board.voterId';

/**
 * This device's id for voting, made up once and kept.
 *
 * A board has no accounts, so "one vote per student" can only mean one vote
 * per device. The server never issues this: an issued id would be another
 * thing to expire and get wrong, and this one only has to be stable and
 * unlike anybody else's. The server stores it hashed with the room id, so it
 * identifies nothing on its own.
 *
 * A device that cannot keep storage gets a fresh id per page load, which
 * costs a duplicate vote rather than an error on screen.
 */
export function getVoterId(): string {
  try {
    const stored = window.localStorage.getItem(VOTER_ID_KEY);
    if (stored && stored.length >= 8) {
      return stored;
    }
    const made = crypto.randomUUID();
    window.localStorage.setItem(VOTER_ID_KEY, made);
    return made;
  } catch {
    return crypto.randomUUID();
  }
}

/** Adds the room token to a set of request headers, when there is one. */
export function withRoomHeaders(headers: Record<string, string> = {}): Record<string, string> {
  const token = getRoomToken();
  return token ? { ...headers, 'X-Room-Token': token } : headers;
}

/** Room token plus the voting identity, for the two vote endpoints. */
export function withVoterHeaders(headers: Record<string, string> = {}): Record<string, string> {
  return withRoomHeaders({ ...headers, 'X-Voter-Id': getVoterId() });
}

/**
 * EventSource cannot send custom headers, so the stream carries the token in
 * the query string instead.
 */
export function eventsUrl(): string {
  const token = getRoomToken();
  // The voter id goes along so the stream's opening snapshot can mark this
  // device's own votes. It is opaque and not a secret; the room token in the
  // same query string is the one that decides anything.
  const voter = `voter=${encodeURIComponent(getVoterId())}`;
  return token ? `/api/events?room=${encodeURIComponent(token)}&${voter}` : `/api/events?${voter}`;
}

/** A classroom as the teacher's own endpoints report it. */
export interface RoomSummary {
  id: string;
  name: string;
  code: string;
  createdAt: string;
  pending: number;
  total: number;
}

/** The room this device is currently admitted to, as the server named it. */
export interface JoinedRoom {
  id: string;
  name: string;
}

const ROOM_NAME_KEY = 'qa-board.roomName';

/** Remembers which room the stored token belongs to, for the teacher's header. */
export function getJoinedRoom(): JoinedRoom | null {
  try {
    const raw = window.localStorage.getItem(ROOM_NAME_KEY);
    return raw ? (JSON.parse(raw) as JoinedRoom) : null;
  } catch {
    return null;
  }
}

function rememberJoinedRoom(room: JoinedRoom | null) {
  try {
    if (room) {
      window.localStorage.setItem(ROOM_NAME_KEY, JSON.stringify(room));
    } else {
      window.localStorage.removeItem(ROOM_NAME_KEY);
    }
  } catch {
    /* ignore */
  }
}

/**
 * Exchanges a room code for a token. Returns the room, or null when the code is
 * wrong.
 *
 * The teacher switches rooms through this same call: a room is entered by its
 * code and nothing else, so a teacher moving between classes goes through the
 * very gate the students do, and the token they end up holding is bound to the
 * one room they picked.
 */
export async function joinRoom(code: string): Promise<JoinedRoom | null> {
  const res = await fetch('/api/room/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code })
  });

  if (!res.ok) {
    return null;
  }

  const data = await res.json();
  if (typeof data.token === 'string' && data.token) {
    setRoomToken(data.token);
  } else {
    // An open main board hands out no token; the board is reachable without one.
    clearRoomToken();
  }

  const room: JoinedRoom = {
    id: typeof data.room?.id === 'string' ? data.room.id : 'default',
    name: typeof data.room?.name === 'string' ? data.room.name : ''
  };
  rememberJoinedRoom(room);
  return room;
}

function teacherHeaders(teacherToken: string): Record<string, string> {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` };
}

/** Every open room, for the teacher's room picker. */
export async function fetchRooms(teacherToken: string): Promise<RoomSummary[]> {
  const res = await fetch('/api/rooms', { headers: teacherHeaders(teacherToken) });
  if (!res.ok) {
    throw new Error(`Could not list the rooms (${res.status})`);
  }
  return (await res.json()) as RoomSummary[];
}

/**
 * Opens a new room. The server generates the code when none is given.
 *
 * Throws with the server's own message, so "that code is already in use"
 * reaches the teacher instead of a generic failure.
 */
export async function createRoom(teacherToken: string, name: string, code?: string): Promise<RoomSummary> {
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: teacherHeaders(teacherToken),
    body: JSON.stringify(code ? { name, code } : { name })
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error ?? `Could not create the room (${res.status})`);
  }
  return data as RoomSummary;
}
