/**
 * פירוט מועדי התשלום כמו בדף תנועות בחשבון עו"ש: שורה לכל תשלום לפי התאריך שלו
 * (התקבל — תאריך הקבלה; אחרת — המועד הצפוי), מהחדש לישן, עם יתרה מצטברת של התקופה
 * וסימון "היום" בין מה שכבר עבר לבין מה שלפניך.
 *
 * מה שעוד לא התקבל מופרד לשניים: "צפי" — תקופה שלא הסתיימה, הסכום לפי התכנון;
 * "ממתין לתשלום" — התקופה הסתיימה, הסכום כפי שדווח (בקשת המשתמש 2.12.2026).
 */
import type { ScheduledPayment } from './forecast';

/** התקבל · ממתין לתשלום (דווח) · צפי (לפי התכנון) · עבר המועד ולא סומן */
export type LedgerKind = 'received' | 'pending' | 'planned' | 'overdue';

export type LedgerRow = {
  payment: ScheduledPayment;
  /** התאריך שבו השורה מוצגת ("YYYY-MM-DD") */
  date: string;
  kind: LedgerKind;
  amount: number;
  /** הסכום המצטבר בתקופה עד השורה הזו (כולל) */
  running: number;
  /** השורה לפני היום / התקבלה — מתחת לסימון "היום" */
  past: boolean;
  /**
   * יש לאן לעבור בלחיצה: דוח שכר של תקופה שהסתיימה, או סכום מלפני נקודת הפתיחה. דוח של
   * תקופה שעוד לא הסתיימה רק היה מתריע על "דיווחים חסרים" — לא פותחים אותו מכאן.
   */
  linkable: boolean;
};

export const ledgerKind = (p: ScheduledPayment, today: string): LedgerKind =>
  p.paidAt ? 'received' : p.expected < today ? 'overdue' : p.estimate ? 'planned' : 'pending';

/**
 * @param amountOf הסכום שמוצג לתשלום (נטו / ברוטו לפי הבחירה; תשלום שהתקבל — מה שסומן)
 * @returns השורות מהחדש לישן, ו־`todayIndex` — המקום של סימון "היום" ברשימה (לפני השורה הזו).
 */
export function paymentLedger(
  payments: readonly ScheduledPayment[],
  today: string,
  amountOf: (p: ScheduledPayment) => number,
): { rows: LedgerRow[]; todayIndex: number } {
  const asc = payments
    .map((p) => {
      const kind = ledgerKind(p, today);
      const date = p.paidAt ?? p.expected;
      const past = kind === 'received' || kind === 'overdue';
      return { payment: p, date, kind, amount: amountOf(p), past, linkable: !!p.due || !p.estimate };
    })
    // עבר לפני עתיד; בתוך כל צד — לפי תאריך, ובאותו תאריך לפי שם המקום.
    .sort(
      (a, b) =>
        Number(b.past) - Number(a.past) ||
        a.date.localeCompare(b.date) ||
        a.payment.workplace.name.localeCompare(b.payment.workplace.name, 'he'),
    );
  let running = 0;
  const rows = asc.map((r) => ({ ...r, running: (running += r.amount) }));
  rows.reverse();
  const todayIndex = rows.findIndex((r) => r.past);
  return { rows, todayIndex: todayIndex < 0 ? rows.length : todayIndex };
}
