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


/**
 * A notice the teacher pinned above the board -- a correction to the handout,
 * a topic to skip. No author field to show and no answer: it exists to be read
 * before anyone asks.
 */
export interface Announcement {
  id: string;
  /** The topic it is about, or "" for a notice about the whole lesson. */
  topicNumber: string;
  text: string;
  createdBy: string;
  createdAt: string;
}

/** A quick question to the room, with two to six answers to pick from. */
export interface Poll {
  id: string;
  question: string;
  options: string[];
  status: 'open' | 'closed';
  /** Whether the class may see the tally yet. */
  showResults: boolean;
  createdAt: string;
  closedAt?: string;
}

/** What a device draws for the room's poll. */
export interface PollState {
  poll: Poll | null;
  /** Votes per option, or null while the teacher is holding them back. */
  counts: number[] | null;
  /** How many have answered. Visible even when the tally is not. */
  total: number;
  /** The option this device picked, or null. */
  mine: number | null;
}

