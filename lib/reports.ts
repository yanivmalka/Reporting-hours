import { toAcademic, type AcademicBreakdown } from './academic';
import { readJSON, writeJSON } from './storage';
import { parseTime } from './time';
import { actingAs, authUser } from './sync';
import { appendLog, deviceName, reportLogEntries } from './activityLog';
import { KEYS } from './keys';

/**
 * מודל הדיווח על יום עבודה (סעיף 4 ב־WISHLIST) והפעולות לשמירתו.
 * נשמרים הנתונים הגולמיים בלבד — טווח השעות, ההפסקות, וכמה דקות עודפות
 * הועברו למונה "דקות עבודה מצטברות" — וזמן העבודה נטו והשעות האקדמיות
 * מחושבים מהם בכל פעם. האחסון מקומי בלבד, תחת מפתח יחיד שמכיל את כל הרשימה.
 */

/** הפסקה בודדת ביום עבודה — משך בדקות. */
export type BreakEntry = {
  id: string;
  minutes: number;
};

/** סוגי מפגש נוסף לקורס. */
export type ExtraSessionKind = 'makeup' | 'submission' | 'midterm' | 'other';

export const EXTRA_SESSION_LABELS: Record<ExtraSessionKind, string> = {
  makeup: 'שיעור השלמה',
  submission: 'הגשה',
  midterm: 'הגשת ביניים',
  other: 'אחר',
};

export type WorkReport = {
  id: string;
  /** מזהה מקום העבודה שאליו שייך הדיווח */
  workplaceId: string;
  /** תאריך יום העבודה, מחרוזת ISO "YYYY-MM-DD" */
  date: string;
  /** שעת התחלה "HH:MM" */
  start: string;
  /** שעת סיום "HH:MM" */
  end: string;
  breaks: BreakEntry[];
  /**
   * דקות עודפות מן הדיווח שהועברו למונה "דקות עבודה מצטברות" במקום
   * להיכלל בשעות האקדמיות של הדיווח (0–44). 0 כשהמשתמש בחר לכלול את
   * הדקות העודפות בדיווח עצמו.
   */
  carriedMinutes: number;
  /** הערה חופשית — נושא ההרצאה / הגשה / קבוצה (רשות) */
  note?: string;
  /**
   * הקורס שהדיווח שייך אליו (כשדווח דרך בחירת קורס). דיווחים ישנים בלי
   * השדה משויכים לפי שם הקורס או חפיפה בשעות (lib/courses.ts).
   */
  courseId?: string;
  /**
   * מפגש נוסף לקורס, מחוץ למועד הקבוע (שיעור השלמה, הגשה…). נשמר רק יחד עם
   * `courseId`. נספר בקורס ובדוח השכר, ואינו "מכסה" מפגש מתוכנן.
   */
  extraKind?: ExtraSessionKind;
  /** דיווח שהתקבל בתשובה למייל (lib/mailReport.ts): הטקסט שנכתב ומתי התקבל */
  viaEmail?: { text: string; receivedAt: number };
  /** דיווח שנוצר כנתוני הדגמה (lib/demo.ts) — נמחק ב"איפוס נתוני הדגמה" */
  demo?: boolean;
  /** חותמת יצירה (מילישניות) — לסידור דיווחים באותו תאריך */
  createdAt: number;
  /** עדכון אחרון בעריכה (מילישניות) — מוצג באריח ("עודכן …"); חסר — לא נערך מאז היצירה */
  updatedAt?: number;
  /**
   * מי דיווח או ערך לאחרונה, כשזה מורשה שעובד על נתוני הבעלים (docs/sharing-spec.md).
   * חסר — הבעלים עצמם.
   */
  by?: { name: string; email: string };
  /**
   * דיווח שנוסף לתקופה שהדוח שלה כבר נשלח (docs/late-report-spec.md):
   * `manual` — המוסד עודכן בנפרד / נוסף לטופס הידני, והדיווח נשאר בתקופה שלו;
   * `resent` — הדוח בוטל ונשלח מחדש עם הדיווח;
   * `carried` — הדיווח עבר לדוח הבא: `to` הוא תאריך תחילת התקופה שאליה שויך.
   */
  lateAdd?: LateAdd;
};

export type LateAdd = { at: number; how: 'manual' | 'resent' | 'carried'; to?: string };

/** התאריך שלפיו הדיווח משויך לתקופת שכר — תאריך העבודה, או תחילת התקופה שאליה הועבר. */
export function payrollDateOf(r: Pick<WorkReport, 'date' | 'lateAdd'>): string {
  return r.lateAdd?.how === 'carried' && r.lateAdd.to ? r.lateAdd.to : r.date;
}

/**
 * תווית קצרה לדיווח מאוחר: "הועבר לדוח דצמבר" / "נוסף ידנית לדוח שהוגש" / "נשלח מחדש בדוח".
 * `periodName` — שם החודש של תקופת השיוך (periodTitle).
 */
export function lateAddLabel(l: LateAdd, periodName: string): string {
  if (l.how === 'carried') return `הועבר לדוח ${periodName}`;
  if (l.how === 'resent') return `נוסף אחרי השליחה · הדוח נשלח מחדש`;
  return `נוסף אחרי השליחה · עודכן במוסד ידנית`;
}

/** האם הדיווח שייך לתקופת השכר (לפי {@link payrollDateOf}). */
export function inPayPeriod(r: Pick<WorkReport, 'date' | 'lateAdd'>, p: { start: string; end: string }): boolean {
  const d = payrollDateOf(r);
  return d >= p.start && d <= p.end;
}

/** נתוני טופס לפני שמירה — בלי שדות שנוצרים אוטומטית. */
export type WorkReportDraft = Omit<WorkReport, 'id' | 'createdAt' | 'updatedAt' | 'demo' | 'by'>;

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * מתי הדיווח נשמר, לתצוגה באריח — כדי שיהיה ברור שהשמירה נקלטה:
 * "עודכן 24.11 · 08:12" אחרי עריכה, "התקבל מהמייל …" או "נשמר …".
 * שנה מוצגת רק כשאינה השנה הנוכחית.
 */
export function savedLabel(
  r: Pick<WorkReport, 'createdAt' | 'updatedAt' | 'viaEmail'>,
  now: Date = new Date(),
): string {
  const when = (ms: number) => {
    const d = new Date(ms);
    const year = d.getFullYear() !== now.getFullYear() ? `.${d.getFullYear()}` : '';
    return `${d.getDate()}.${d.getMonth() + 1}${year} · ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  };
  if (r.updatedAt) return `עודכן ${when(r.updatedAt)}`;
  if (r.viaEmail?.receivedAt) return `התקבל מהמייל ${when(r.viaEmail.receivedAt)}`;
  return `נשמר ${when(r.createdAt)}`;
}

const STORAGE_KEY = KEYS.reports;

export async function loadReports(): Promise<WorkReport[]> {
  const list = await readJSON<WorkReport[]>(STORAGE_KEY, []);
  // דיווחים שנשמרו לפני שלב 3 חסרים את השדה — משלימים אותו כ־0.
  return list.map((report) => ({
    ...report,
    carriedMinutes: report.carriedMinutes ?? 0,
  }));
}

/**
 * שמירת רשימת הדיווחים. כל שינוי נרשם ביומן הפעולות (lib/activityLog.ts).
 * `log.action` — כתיבה שהיא שחזור / ביטול מתוך היומן (`undoOf` — הרשומה המבוטלת).
 */
export async function saveReports(
  list: WorkReport[],
  log: { action?: 'restore' | 'undo'; undoOf?: string } = {},
): Promise<void> {
  // דיווח שנוסף או השתנה מקבל את שם המדווח (מורשה), או מאבד אותו כשהבעלים עורכים.
  const actor = actingAs();
  const prevList = await readJSON<WorkReport[]>(STORAGE_KEY, []);
  const prev = new Map(prevList.map((r) => [r.id, r]));
  const stamped = list.map((r) => {
    const old = prev.get(r.id);
    const { by: _by, ...rest } = r;
    if (old) {
      const { by: _oldBy, ...oldRest } = old;
      if (JSON.stringify(oldRest) === JSON.stringify({ ...rest, carriedMinutes: rest.carriedMinutes ?? 0 }) ||
          JSON.stringify(oldRest) === JSON.stringify(rest)) return r;
    }
    return actor ? { ...rest, by: actor } : rest;
  });
  await writeJSON(STORAGE_KEY, stamped);
  try {
    const me = authUser();
    const who = actor ?? (me ? { name: me.name || me.email || '', email: me.email || '' } : undefined);
    const entries = reportLogEntries(prevList, stamped, { at: Date.now(), who, device: await deviceName(), ...log });
    await appendLog(entries);
  } catch (e) {
    console.warn('[log] report log failed', e);
  }
}

function makeId(): string {
  return `wr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function makeBreakId(): string {
  return `br_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** מוסיף דיווח חדש, שומר את הרשימה המעודכנת ומחזיר אותה. */
export async function addReport(draft: WorkReportDraft): Promise<WorkReport[]> {
  const list = await loadReports();
  const next = [...list, { ...draft, id: makeId(), createdAt: Date.now() }];
  await saveReports(next);
  return next;
}

export async function deleteReport(id: string): Promise<WorkReport[]> {
  const list = await loadReports();
  const next = list.filter((r) => r.id !== id);
  await saveReports(next);
  return next;
}

/** סך דקות ההפסקות בדיווח. */
export function totalBreakMinutes(breaks: BreakEntry[]): number {
  return breaks.reduce((sum, b) => sum + (Number.isFinite(b.minutes) ? b.minutes : 0), 0);
}

/**
 * זמן עבודה נטו בדקות = (שעת סיום − שעת התחלה) − סך ההפסקות.
 * מחזיר null אם השעות חסרות / לא תקינות או שהסיום אינו אחרי ההתחלה.
 */
export function netMinutes(input: Pick<WorkReport, 'start' | 'end' | 'breaks'>): number | null {
  const start = parseTime(input.start);
  const end = parseTime(input.end);
  if (start == null || end == null || end <= start) return null;
  return Math.max(0, end - start - totalBreakMinutes(input.breaks));
}

/**
 * פירוק הדיווח לשעות אקדמיות. הדקות שהועברו למונה המצטבר
 * (`carriedMinutes`) מנוכות מזמן העבודה נטו לפני ההמרה, כדי שלא ייספרו
 * פעמיים. מחזיר null כשזמן העבודה נטו אינו ניתן לחישוב.
 */
export function academicOf(
  report: Pick<WorkReport, 'start' | 'end' | 'breaks' | 'carriedMinutes'>,
): AcademicBreakdown | null {
  const net = netMinutes(report);
  if (net == null) return null;
  return toAcademic(Math.max(0, net - (report.carriedMinutes ?? 0)));
}

/** הדיווח השמור כבר לא זהה לגרסה שנפתחה לעריכה — העדכון לא בוצע. */
export class ReportChangedError extends Error {
  constructor() {
    super('report changed since it was loaded');
    this.name = 'ReportChangedError';
  }
}

/**
 * עדכון דיווח קיים. מחזיר את הרשימה המעודכנת.
 * `expected` — הגרסה שנפתחה לעריכה: אם הדיווח השמור כבר שונה ממנה (תאריך, מקום, שעות),
 * או שאינו קיים — לא דורסים, וזורקים `ReportChangedError`.
 */
export async function updateReport(
  id: string,
  draft: WorkReportDraft,
  expected?: Pick<WorkReport, 'date' | 'workplaceId' | 'start' | 'end'>,
): Promise<WorkReport[]> {
  const list = await loadReports();
  if (expected) {
    const stored = list.find((r) => r.id === id);
    if (
      !stored ||
      stored.date !== expected.date ||
      stored.workplaceId !== expected.workplaceId ||
      stored.start !== expected.start ||
      stored.end !== expected.end
    ) {
      throw new ReportChangedError();
    }
  }
  const next = list.map((r) => {
    if (r.id !== id) return r;
    const { note: _n, courseId: _c, extraKind: _k, ...rest } = r;
    // note, courseId ו־extraKind נמחקים כשהוסרו בטופס — לכן בונים מחדש בלי הישנים.
    return { ...rest, ...draft, id: r.id, createdAt: r.createdAt, updatedAt: Date.now() };
  });
  await saveReports(next);
  return next;
}
