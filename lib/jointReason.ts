/**
 * הסיבה שנרשמת במפגש שצורף לדיווח של קורס אחר (קורסים צמודים, lib/jointCourses.ts).
 * בקובץ נפרד כדי שחישובי השכר והיומן יזהו אותה בלי לייבא את לוגיקת האשף.
 *
 * מפגש כזה מסומן `canceled`, אבל הוא **התקיים** — השעות שלו בדיווח של הקורס הראשון.
 * לכן הוא לא נספר כ"לא התקיים", לא נכלל ברשימת הביטולים בדוח השכר ולא מקבל תשלום ביטול.
 */
const JOINT_PREFIX = 'דווח יחד עם ';

export const jointReason = (firstName: string) => `${JOINT_PREFIX}${firstName}`;

/** האם סיבת ביטול היא "דווח יחד עם …". */
export const isJointReason = (reason: string | undefined | null): boolean =>
  !!reason && reason.trim().startsWith(JOINT_PREFIX.trim());
