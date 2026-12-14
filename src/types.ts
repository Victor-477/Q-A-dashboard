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
