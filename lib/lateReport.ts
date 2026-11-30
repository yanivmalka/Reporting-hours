/**
 * דיווח מאוחר — דיווח על יום בתקופה שהדוח שלה כבר נשלח לשכר (docs/late-report-spec.md).
 *
 * - `unreportedInPeriod` — מפגשים בתקופה שעוד לא דווחו (לאזהרה לפני שליחת דוח מוקדם).
 * - `lateChoices` — האפשרויות לדיווח בתקופה נעולה, הראשונה היא המומלצת:
 *   `resend` — ביטול הדוח ושליחה מחדש (רק עד היום האחרון לדיווח, ורק למי שרשאי לשנות דוחות);
 *   `carry` — העברה לדוח הבא שעוד לא נשלח;
 *   `manual` — המוסד כבר עודכן (או שהדוח מוגש בטופס ידני) — הדיווח נשאר בתקופה שלו.
 * - `carryTarget` — התקופה הראשונה אחרי התקופה הנעולה שהדוח שלה לא נשלח.
 */
import { courseReported, potentialSessions, type Course } from './courses';
import { currentPayPeriod, type PayPeriod } from './dashboard';
import { dateFromIso, isoDate } from './dates';
import { isLocked, statusKey, type PayrollStatus, type StatusMap } from './payroll';
import type { WorkReport } from './reports';
import { currentPlan, type PlanIndex } from './sessions';
import type { Workplace } from './workplaces';

/** היום שאחרי תאריך ISO. */
function nextDay(iso: string): Date {
  const d = dateFromIso(iso);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
}

export type LateChoice = 'resend' | 'carry' | 'manual';

/** מפגשים מתוכננים בתקופה (שלא בוטלו) שאין עליהם דיווח — תאריכים ממוינים, בלי כפילות. */
export function unreportedInPeriod(
  w: Pick<Workplace, 'id'>,
  courses: readonly Course[],
  period: Pick<PayPeriod, 'start' | 'end'>,
  reports: readonly WorkReport[],
  plan: PlanIndex = currentPlan(),
): string[] {
  const mine = reports.filter((r) => r.workplaceId === w.id && r.date >= period.start && r.date <= period.end);
  const dates = new Set<string>();
  for (const c of courses) {
    if (c.workplaceId !== w.id) continue;
    for (const s of potentialSessions(c, period.start, period.end, plan.cancel, plan.moves)) {
      if (s.canceled || courseReported(c, s.date, mine)) continue;
      dates.add(s.date);
    }
  }
  return [...dates].sort();
}

/** האפשרויות לדיווח בתקופה נעולה, לפי סדר ההמלצה. */
export function lateChoices(
  w: Pick<Workplace, 'manualPayrollForm'>,
  period: Pick<PayPeriod, 'end'>,
  status: PayrollStatus | undefined,
  today: Date,
  /** רשאי לבטל ולשלוח מחדש את הדוח (canEdit — `payroll` אינו במפתחות של מדווח) */
  canResend: boolean,
): LateChoice[] {
  if (status?.paidAt || w.manualPayrollForm) return w.manualPayrollForm ? ['manual', 'carry'] : ['carry', 'manual'];
  const beforeDeadline = isoDate(today) <= period.end;
  if (beforeDeadline && canResend) return ['resend', 'carry', 'manual'];
  return ['carry', 'manual'];
}

/** התקופה שאליה מועבר דיווח מאוחר: הראשונה אחרי `period` שהדוח שלה לא נשלח ולא שולם. */
export function carryTarget(
  w: Pick<Workplace, 'id' | 'payday'>,
  period: Pick<PayPeriod, 'end'>,
  statuses: StatusMap,
): PayPeriod {
  let p = currentPayPeriod(w.payday, nextDay(period.end));
  for (let i = 0; i < 24 && isLocked(statuses[statusKey(w.id, p.start)]); i++) {
    p = currentPayPeriod(w.payday, nextDay(p.end));
  }
  return p;
}
