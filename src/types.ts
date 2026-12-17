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
