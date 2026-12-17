import { Question } from "./db";

export interface TopicInsight {
  /** The topic exactly as students typed it. */
  topicNumber: string;
  total: number;
  answered: number;
  pending: number;
  /** Votes cast on this topic's questions, summed. */
  votes: number;
  /** How many different students asked about it. */
  students: number;
  firstAt: string;
  lastAt: string;
}

export interface Insights {
  topics: TopicInsight[];
  totals: {
    questions: number;
    answered: number;
    pending: number;
    votes: number;
    topics: number;
    students: number;
  };
}

/**
 * Compares two topic labels the way a person reads them.
 *
 * Topics are free text because students write "1.22.1", and sorting those as
 * strings puts 1.22.1 before 1.5, which is wrong in the only ordering a
 * teacher has in mind -- the one the handout is numbered in. So each run of
 * digits is compared as a number and everything else as text.
 */
export function compareTopics(a: string, b: string): number {
  const split = (value: string) => value.match(/\d+|\D+/g) ?? [];
  const left = split(a);
  const right = split(b);

  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const l = left[i];
    const r = right[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;

    const ln = Number(l);
    const rn = Number(r);
    if (Number.isFinite(ln) && Number.isFinite(rn) && l.trim() !== "" && r.trim() !== "") {
      if (ln !== rn) return ln - rn;
    } else if (l !== r) {
      return l < r ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Where the lesson actually went.
 *
 * One function, used by the panel on screen and by the PDF, because a report
 * that disagrees with the screen is worse than no report: the teacher has to
 * work out which one lied before they can use either. Nothing here is stored
 * -- these are counts over the questions handed in, so they cannot drift out
 * of date or need a migration.
 *
 * Ordered by how much a topic cost the class: most questions first, then the
 * ones still unanswered, then the topic's own order.
 */
export function buildInsights(questions: Question[], voteCounts: Record<string, number>): Insights {
  const byTopic = new Map<string, { insight: TopicInsight; students: Set<string> }>();
  const allStudents = new Set<string>();
  let votes = 0;
  let answered = 0;

  for (const question of questions) {
    const topic = question.topicNumber || "—";
    const questionVotes = voteCounts[question.id] ?? 0;
    votes += questionVotes;
    if (question.answer) answered += 1;
    allStudents.add(question.studentName);

    let entry = byTopic.get(topic);
    if (!entry) {
      entry = {
        insight: {
          topicNumber: topic,
          total: 0,
          answered: 0,
          pending: 0,
          votes: 0,
          students: 0,
          firstAt: question.createdAt,
          lastAt: question.createdAt
        },
        students: new Set<string>()
      };
      byTopic.set(topic, entry);
    }

    entry.insight.total += 1;
    entry.insight.votes += questionVotes;
    if (question.answer) {
      entry.insight.answered += 1;
    } else {
      entry.insight.pending += 1;
    }
    entry.students.add(question.studentName);
    if (question.createdAt < entry.insight.firstAt) entry.insight.firstAt = question.createdAt;
    if (question.createdAt > entry.insight.lastAt) entry.insight.lastAt = question.createdAt;
  }

  const topics = [...byTopic.values()]
    .map(({ insight, students }) => ({ ...insight, students: students.size }))
    .sort(
      (a, b) =>
        b.total - a.total ||
        b.pending - a.pending ||
        compareTopics(a.topicNumber, b.topicNumber)
    );

  return {
    topics,
    totals: {
      questions: questions.length,
      answered,
      pending: questions.length - answered,
      votes,
      topics: topics.length,
      students: allStudents.size
    }
  };
}
