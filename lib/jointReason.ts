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

/**
 * האם סימון המפגש הוא "דווח יחד" — מפגש שהתקיים ושעותיו בדיווח של קורס סמוך.
 * בתצוגה הוא מקבל מצב משלו ("דווח יחד", בגוון של דיווח), לא "בוטל" (בקשת המשתמש, 2.12.2026).
 */
export const isJointCancel = (c: { kind: string; reason?: string } | null | undefined): boolean =>
  !!c && c.kind === 'canceled' && isJointReason(c.reason);

/** "עם <קורס>" — מתוך הסיבה "דווח יחד עם <קורס>", לשורת הפירוט. */
export const jointPartner = (reason: string | undefined | null): string =>
  isJointReason(reason) ? reason!.trim().slice(JOINT_PREFIX.trim().length).trim() : '';
