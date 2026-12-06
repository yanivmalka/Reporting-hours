/**
 * ביטול מפגשים של קורסים.
 *
 * מפגש (קורס + תאריך) יכול להיות מבוטל בשתי דרכים:
 *   - ידנית — "השיעור לא התקיים", עם סיבה אופציונלית;
 *   - אוטומטית — כשהתאריך חל ביום מיוחד (lib/holidays.ts) מסוג שמסומן
 *     בהגדרות: חגים וימי שבתון (ברירת מחדל), ערבי חג, חול המועד, תשעה באב.
 *     הביטול האוטומטי לא נשמר כרשומה אלא מחושב מחדש בכל טעינה, מתוך הקורסים
 *     וההגדרות. לכן הוא חל מיד גם על קורסים קיימים וגם על קורסים חדשים,
 *     ומתעדכן מעצמו כשמשנים הגדרה או מאריכים קורס.
 * אפשר לבטל ביטול אוטומטי של מפגש מסוים ("המפגש התקיים") — נשמר כסימון 'held'.
 *
 * מצבי מפגש (סימון לכל קורס + תאריך):
 *   - 'canceled' — "השיעור לא התקיים": נשאר בפוטנציאל (מה שציפית) ויורד מהצפי;
 *   - 'removed'  — "נמחק מהתכנון": לא בפוטנציאל ולא בצפי, מוסתר מהלו״ז;
 *   - 'moved'    — הועבר לתאריך אחר (`movedTo`); המפגש מופיע בתאריך החדש
 *                  ("הועבר מ…"), והפוטנציאל עובר איתו;
 *   - 'held'     — התקיים / יתקיים למרות חג או חופשה.
 * ביטול אוטומטי בחג לא נכלל בפוטנציאל מלכתחילה (המפגש לא תוכנן).
 * חופשה מלוח החופשות (lib/vacations.ts) — מצב "ביטול": כמו חג, לא בפוטנציאל
 * ולא בצפי; מצב "הזזה": המפגש עובר לשבוע הפנוי הבא אחרי סוף הקורס ומוצג
 * כ"הועבר". מחושבת בכל טעינה, ולא חלה על מפגש שכבר דווח, על מפגש נוסף או
 * מועבר, ועל מפגש שסומן "התקיים".
 *
 * כל מפגש שלא מתקיים (בוטל, הוסר, הועבר, חג) לא נחשב "דיווח חסר" ולא מקפיץ
 * תזכורות. בלו״ז הוא מוצג כ"בוטל" עם הסיבה.
 */
import { useCallback, useEffect, useState } from 'react';
import { restDays, type RestDayKind } from './holidays';
import { readJSON, writeJSON } from './storage';
import { parseTime } from './time';
import {
  planShifts,
  readVacations,
  setVacationsCache,
  vacationOn,
  vacationReason,
  VACATIONS_KEY,
  type ShiftCourse,
  type ShiftPlan,
  type Vacation,
} from './vacations';
import { KEYS } from './keys';
import { ensureMigrated } from './migrations';
import { moveNote } from './sessionNotes';
import { isJointReason } from './jointReason';

export type SessionMark = {
  courseId: string;
  date: string;
  status: 'canceled' | 'held' | 'removed' | 'moved';
  reason?: string;
  /** מזהה הסיבה מהרשימה הגלובלית (lib/cancelReasons.ts), כשנבחרה ממנה */
  reasonId?: string;
  /** במפגש שהועבר ('moved') — התאריך החדש */
  movedTo?: string;
  /** מתי סומן (מילישניות) */
  at: number;
};

export type Cancellation = {
  /** סיבת הביטול לתצוגה ("ראש השנה", "המרצה חולה"…) — ריק כשלא צוינה */
  reason: string;
  /** מזהה הסיבה מהרשימה הגלובלית, אם נשמר */
  reasonId?: string;
  /** בוטל אוטומטית בגלל חג / שבתון */
  auto: boolean;
  /**
   * סוג: 'canceled' — בוטל ונשאר בפוטנציאל · 'removed' — הוסר מהפוטנציאל ·
   * 'auto' — חג (לא בפוטנציאל) · 'vacation' — חופשה מלוח החופשות (לא בפוטנציאל) ·
   * 'moved' — הועבר לתאריך אחר.
   */
  kind: 'canceled' | 'removed' | 'auto' | 'vacation' | 'moved';
  /** ב־'moved' — התאריך החדש */
  movedTo?: string;
  /** ב־'vacation' — מזהה החופשה */
  vacationId?: string;
};

/**
 * האם מפגש של קורס בתאריך לא מתקיים, ולמה. `explicit` — מפגש שנוסף או
 * הועבר במפורש לתאריך: ביטול אוטומטי בחג לא חל עליו.
 */
export type CancelIndex = (courseId: string, date: string, explicit?: boolean) => Cancellation | null;

/** בלי ביטולים — ברירת המחדל לחישובים שלא קיבלו אינדקס. */
export const NO_CANCEL: CancelIndex = () => null;

/** מפגש שהועבר אל תאריך: התאריך החדש ומאיזה תאריך הועבר. */
export type MovedIn = { date: string; from: string };

/** המפגשים שהועברו אל קורס (לפי מזהה קורס). */
export type MovesIndex = (courseId: string) => readonly MovedIn[];

export const NO_MOVES: MovesIndex = () => [];

/** האם ביטול משאיר את המפגש בפוטנציאל (בוטל ידנית, בלי הסרה). */
export function keptInPotential(c: Cancellation | null): boolean {
  return c?.kind === 'canceled';
}

/** "d/m" לתצוגה קצרה. */
function shortDate(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${d}/${m}`;
}

const MARKS_KEY = KEYS.sessions;
const HOLIDAYS_KEY = KEYS.holidayCancel;

/** אילו סוגי ימים מיוחדים מבטלים מפגשים אוטומטית. */
export type HolidaySettings = Record<RestDayKind, boolean>;

/**
 * ברירת המחדל: חגים וימי שבתון — כן (אין לימודים כמעט בשום מוסד);
 * ערבי חג, חול המועד ותשעה באב — לא (יש מוסדות שמלמדים בהם).
 * חופשת חנוכה — כן (בקשת המשתמש 6.12.2026); מוסד שמלמד בחנוכה — מבטלים את הסימון.
 */
export const DEFAULT_HOLIDAY_SETTINGS: HolidaySettings = {
  yomTov: true,
  eve: false,
  cholHamoed: false,
  tishaBav: false,
  chanukah: true,
};

const keyOf = (courseId: string, date: string) => `${courseId}@${date}`;

/** שמירת כל סימוני המפגשים (לשימוש בהעברה לאשפה ובשחזור — lib/trash.ts). */
export async function saveSessionMarks(list: SessionMark[]): Promise<void> {
  await writeJSON(MARKS_KEY, list);
  await loadCancelIndex();
}

export function loadSessionMarks(): Promise<SessionMark[]> {
  return readJSON<SessionMark[]>(MARKS_KEY, []);
}

export async function loadHolidaySettings(): Promise<HolidaySettings> {
  // הסבה מגרסה 1 (בוליאני יחיד) — lib/migrations.ts
  await ensureMigrated();
  const v = await readJSON<Partial<HolidaySettings> | null>(HOLIDAYS_KEY, null);
  return v && typeof v === 'object' ? { ...DEFAULT_HOLIDAY_SETTINGS, ...v } : DEFAULT_HOLIDAY_SETTINGS;
}

export async function saveHolidaySettings(settings: HolidaySettings): Promise<void> {
  await writeJSON(HOLIDAYS_KEY, settings);
  await loadCancelIndex();
}

/** הסיבה לביטול אוטומטי של תאריך לפי ההגדרות (שם היום המיוחד), או null. */
export function autoCancelReason(date: string, settings: HolidaySettings): string | null {
  return restDays(date).find((r) => settings[r.kind])?.name ?? null;
}

/** מה שצריך כדי להחיל חופשות באינדקס: החופשות, מקום העבודה של כל קורס, ומה דווח. */
export type VacationContext = {
  vacations: readonly Vacation[];
  workplaceOf: (courseId: string) => string | undefined;
  /** האם מפגש של קורס בתאריך כבר דווח — חופשה לא חלה עליו */
  reported: (courseId: string, date: string) => boolean;
  /** ההזזות המחושבות של חופשות במצב "הזזה" */
  shifts?: ShiftPlan;
};

/** בניית אינדקס ביטולים מהסימונים, מההגדרה ומלוח החופשות. */
export function cancelIndex(
  marks: readonly SessionMark[],
  settings: HolidaySettings,
  vac?: VacationContext,
): CancelIndex {
  const byKey = new Map(marks.map((m) => [keyOf(m.courseId, m.date), m]));
  return (courseId, date, explicit) => {
    const mark = byKey.get(keyOf(courseId, date));
    if (mark?.status === 'canceled')
      return { reason: mark.reason?.trim() ?? '', reasonId: mark.reasonId, auto: false, kind: 'canceled' };
    if (mark?.status === 'removed')
      return { reason: mark.reason?.trim() ?? '', reasonId: mark.reasonId, auto: false, kind: 'removed' };
    if (mark?.status === 'moved' && mark.movedTo) {
      // העברה עם סיבה — ביטול עם "דחיית השיעורים" (pushSession).
      const why = mark.reason?.trim();
      return {
        reason: `הועבר ל־${shortDate(mark.movedTo)}${why ? ` · ${why}` : ''}`,
        reasonId: mark.reasonId,
        auto: false,
        kind: 'moved',
        movedTo: mark.movedTo,
      };
    }
    if (mark?.status === 'held' || explicit) return null;
    if (vac && !vac.reported(courseId, date)) {
      const v = vacationOn(vac.vacations, courseId, vac.workplaceOf(courseId), date);
      if (v?.mode === 'shift') {
        const to = vac.shifts?.movedTo.get(keyOf(courseId, date));
        if (to) {
          return {
            reason: `הועבר ל־${shortDate(to.date)} · ${vacationReason(v)}`,
            auto: true,
            kind: 'moved',
            movedTo: to.date,
            vacationId: v.id,
          };
        }
        // לא תוכנן מועד (למשל חג באותו יום) — חג קודם, אחרת כמו ביטול.
        const holiday = autoCancelReason(date, settings);
        if (holiday) return { reason: holiday, auto: true, kind: 'auto' };
        return { reason: vacationReason(v), auto: true, kind: 'vacation', vacationId: v.id };
      }
      if (v) return { reason: vacationReason(v), auto: true, kind: 'vacation', vacationId: v.id };
    }
    const holiday = autoCancelReason(date, settings);
    return holiday ? { reason: holiday, auto: true, kind: 'auto' } : null;
  };
}

/** בניית אינדקס ההעברות מהסימונים. */
export function movesIndex(marks: readonly SessionMark[], shifts?: ShiftPlan): MovesIndex {
  const byCourse = new Map<string, MovedIn[]>();
  for (const m of marks) {
    if (m.status !== 'moved' || !m.movedTo) continue;
    const list = byCourse.get(m.courseId) ?? [];
    list.push({ date: m.movedTo, from: m.date });
    byCourse.set(m.courseId, list);
  }
  // הזזות מחופשות במצב "הזזה" — כמו העברה ידנית.
  for (const [courseId, moved] of shifts?.movedIn ?? []) {
    byCourse.set(courseId, [...(byCourse.get(courseId) ?? []), ...moved]);
  }
  return (courseId) => byCourse.get(courseId) ?? [];
}

/**
 * האינדקס הנוכחי — מתעדכן בכל טעינת קורסים (loadCourses) ובכל שינוי סימון.
 * כך כל החישובים (פוטנציאל, תחזית, דיווחים חסרים, תזכורות) מדלגים על
 * מפגשים מבוטלים בלי להעביר את האינדקס דרך כל שכבה.
 */
let current: CancelIndex = NO_CANCEL;
let currentMovesIdx: MovesIndex = NO_MOVES;

export function currentCancel(): CancelIndex {
  return current;
}

/** אינדקס ההעברות הנוכחי — מתעדכן יחד עם אינדקס הביטולים. */
export function currentMoves(): MovesIndex {
  return currentMovesIdx;
}

/**
 * תמונת מצב של התכנון: אינדקס הביטולים ואינדקס ההעברות יחד, מאותה טעינה.
 * חישוב שמקבל `PlanIndex` מעביר את שניהם הלאה ולא קורא את המצב הגלובלי באמצע —
 * כך ביטול והעברה תמיד תואמים זה לזה.
 */
export type PlanIndex = { cancel: CancelIndex; moves: MovesIndex };

/** בלי ביטולים ובלי העברות — לבדיקות ולחישוב "לפי המועד הקבוע בלבד". */
export const NO_PLAN: PlanIndex = { cancel: NO_CANCEL, moves: NO_MOVES };

/** תמונת המצב הנוכחית (מהטעינה האחרונה של הקורסים / הסימונים). */
export function currentPlan(): PlanIndex {
  return { cancel: current, moves: currentMovesIdx };
}

type ReportLite = {
  workplaceId: string;
  date: string;
  start: string;
  end: string;
  note?: string;
  courseId?: string;
  extraKind?: string;
};

/**
 * האם דיווח מכסה מפגש של קורס (באותו מקום ותאריך) — אותו כלל כמו `covers`
 * ב־lib/courses: לפי `courseId`, ובדיווח ישן — לפי שם הקורס או חפיפה בשעות.
 * מפגש נוסף לא מכסה את המפגש הקבוע.
 */
function reportCovers(c: { id: string; name: string; start: string; end: string }, r: ReportLite): boolean {
  if (r.extraKind) return false;
  if (r.courseId) return r.courseId === c.id;
  if (r.note === c.name) return true;
  const cs = parseTime(c.start) ?? 0;
  const ce = parseTime(c.end) ?? 0;
  const rs = parseTime(r.start) ?? 0;
  const re = parseTime(r.end) ?? 0;
  return rs < ce && re > cs;
}

// המפתחות נקראים ישירות מהאחסון (ולא דרך lib/courses / lib/reports) כדי שלא
// ייווצר מעגל ייבוא — lib/courses קורא ל־loadCancelIndex.
const COURSES_KEY = KEYS.courses;
const REPORTS_KEY = KEYS.reports;

async function loadVacationContext(
  marks: readonly SessionMark[],
  settings: HolidaySettings,
): Promise<VacationContext> {
  const [vacations, courses, reports] = await Promise.all([
    readVacations(false),
    readJSON<(ShiftCourse & { name: string; start: string; end: string })[]>(COURSES_KEY, []),
    readJSON<ReportLite[]>(REPORTS_KEY, []),
  ]);
  const byId = new Map(courses.map((c) => [c.id, c]));
  const wp = new Map(courses.map((c) => [c.id, c.workplaceId]));
  // דיווחים לפי מקום עבודה + תאריך — לבדיקת "כבר דווח" באותו כלל כמו covers ב־lib/courses.
  const reportsAt = new Map<string, ReportLite[]>();
  for (const r of reports) {
    const k = `${r.workplaceId}@${r.date}`;
    reportsAt.set(k, [...(reportsAt.get(k) ?? []), r]);
  }
  const reported = (courseId: string, date: string) => {
    const c = byId.get(courseId);
    if (!c) return false;
    return (reportsAt.get(`${c.workplaceId}@${date}`) ?? []).some((r) => reportCovers(c, r));
  };
  const marked = new Set(marks.map((m) => keyOf(m.courseId, m.date)));
  const manualMoves = movesIndex(marks);
  const shifts = planShifts({
    courses,
    vacations,
    isHoliday: (date) => autoCancelReason(date, settings) != null,
    marked: (courseId, date) => marked.has(keyOf(courseId, date)),
    reported,
    movedIn: (courseId) => manualMoves(courseId).map((m) => m.date),
  });
  return { vacations, workplaceOf: (id) => wp.get(id), reported, shifts };
}

/** בונה מחדש את שני האינדקסים ומחזיר תמונת מצב שלהם. */
export async function loadPlanIndex(): Promise<PlanIndex> {
  await loadCancelIndex();
  return currentPlan();
}

export async function loadCancelIndex(): Promise<CancelIndex> {
  const [marks, holidays] = await Promise.all([loadSessionMarks(), loadHolidaySettings()]);
  const vac = await loadVacationContext(marks, holidays);
  current = cancelIndex(marks, holidays, vac);
  currentMovesIdx = movesIndex(marks, vac.shifts);
  // רק אחרי שהאינדקס נבנה — כך מסך שמאזין לחופשות מחשב מחדש מול האינדקס החדש.
  setVacationsCache([...vac.vacations]);
  return current;
}

/** שמירת לוח החופשות, ובנייה מחדש של אינדקס הביטולים. */
export async function saveVacations(list: Vacation[]): Promise<void> {
  await writeJSON(VACATIONS_KEY, list);
  await loadCancelIndex();
}

/**
 * סימון מפגש: 'canceled' (עם סיבה), 'removed' (הוסר מהפוטנציאל), 'moved'
 * (עם `movedTo`), 'held' (התקיים למרות חג), או null — מחיקת הסימון וחזרה
 * לברירת המחדל.
 */
export async function setSessionMark(
  courseId: string,
  date: string,
  status: SessionMark['status'] | null,
  reason?: string,
  movedTo?: string,
  reasonId?: string,
): Promise<void> {
  const list = (await loadSessionMarks()).filter((m) => keyOf(m.courseId, m.date) !== keyOf(courseId, date));
  if (status) {
    list.push({
      courseId,
      date,
      status,
      reason: reason?.trim() || undefined,
      reasonId: reason?.trim() ? reasonId : undefined,
      movedTo: status === 'moved' ? movedTo : undefined,
      at: Date.now(),
    });
  }
  await writeJSON(MARKS_KEY, list);
  await loadCancelIndex();
}

/**
 * "מחיקת המפגש מהתכנון": המפגש לא נספר בפוטנציאל ובצפי, ומוסתר מהלו״ז.
 * אפשרי גם על מפגש שלא בוטל קודם. הסיבה (אם הייתה) נשמרת.
 */
export function removeFromPlan(courseId: string, date: string, reason?: string, reasonId?: string): Promise<void> {
  return setSessionMark(courseId, date, 'removed', reason, undefined, reasonId);
}

/**
 * "החזרה לתכנון" של מפגש שנמחק מהתכנון: אם היה לו סיבת ביטול — חוזר להיות
 * "בוטל" (בפוטנציאל, לא בצפי); אחרת חוזר להיות מפגש רגיל.
 */
export function returnToPlan(courseId: string, date: string, reason?: string, reasonId?: string): Promise<void> {
  return setSessionMark(courseId, date, reason?.trim() ? 'canceled' : null, reason, undefined, reasonId);
}

/** העברת מפגש לתאריך אחר — נשמר "הועבר ל…" במקור ו"הועבר מ…" ביעד. */
export async function moveSession(courseId: string, date: string, to: string): Promise<void> {
  await setSessionMark(courseId, date, 'moved', undefined, to);
  await moveNote(courseId, date, to);
}

/**
 * המועד הקבוע הפנוי הבא אחרי סוף הקורס — אותו כלל כמו חופשה במצב "הזזה"
 * (`planShifts`): בדילוג על חגים, על כל חופשה שחלה על הקורס ועל תאריכים
 * שכבר יש בהם מפגש נוסף או מועבר (ידנית או מחופשה). null — הקורס לא נמצא.
 */
export async function nextFreeSlot(courseId: string): Promise<string | null> {
  const [marks, settings, courses] = await Promise.all([
    loadSessionMarks(),
    loadHolidaySettings(),
    readJSON<ShiftCourse[]>(COURSES_KEY, []),
  ]);
  const c = courses.find((x) => x.id === courseId);
  if (!c) return null;
  const vac = await loadVacationContext(marks, settings);
  const taken = new Set([...(c.extraDates ?? []), ...movesIndex(marks, vac.shifts)(courseId).map((m) => m.date)]);
  const pad = (n: number) => String(n).padStart(2, '0');
  const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const [y, m, day] = c.to.split('-').map(Number);
  const d = new Date(y, m - 1, day + 1, 12);
  d.setDate(d.getDate() + ((c.weekday - d.getDay() + 7) % 7));
  for (let guard = 0; guard < 520; guard++, d.setDate(d.getDate() + 7)) {
    const date = isoOf(d);
    if (taken.has(date) || autoCancelReason(date, settings) != null) continue;
    if (vacationOn(vac.vacations, c.id, c.workplaceId, date)) continue;
    return date;
  }
  return null;
}

/**
 * ביטול מפגש עם "דחיית השיעורים": המפגש לא מתקיים, כל השיעורים שאחריו נדחים
 * בשבוע, והקורס מתארך במפגש אחד — במועד הפנוי הבא אחרי סופו (`nextFreeSlot`,
 * ביחס לחגים ולחופשות). נשמר כהעברה ('moved') עם סיבת הביטול, כך שהפוטנציאל
 * עובר עם המפגש. מחזיר את התאריך החדש, או null כשלא נמצא מועד.
 */
export async function pushSession(
  courseId: string,
  date: string,
  reason?: string,
  reasonId?: string,
): Promise<string | null> {
  const to = await nextFreeSlot(courseId);
  if (!to) return null;
  await setSessionMark(courseId, date, 'moved', reason, to, reasonId);
  return to;
}

/**
 * "עדכן פוטנציאל": כל המפגשים שבוטלו (בלי הסרה) של הקורסים — מוסרים מהפוטנציאל.
 * מפגש "דווח יחד" התקיים — נשאר.
 */
export async function removeCanceledFromPotential(courseIds: readonly string[]): Promise<number> {
  const ids = new Set(courseIds);
  let n = 0;
  const list = (await loadSessionMarks()).map((m) => {
    if (m.status !== 'canceled' || !ids.has(m.courseId) || isJointReason(m.reason)) return m;
    n++;
    return { ...m, status: 'removed' as const, at: Date.now() };
  });
  if (n > 0) {
    await writeJSON(MARKS_KEY, list);
    await loadCancelIndex();
  }
  return n;
}

/**
 * החזרת מפגש שבוטל ("המפגש התקיים", ובמפגש עתידי — "המפגש יתקיים").
 *
 * - בוטל ידנית ביום רגיל — הסימון נמחק, והמפגש חוזר להיות רגיל לגמרי.
 * - חל ביום מיוחד (גם אם כרגע הסוג שלו לא מסומן בהגדרות) — נשמר סימון
 *   'held' קבוע: המפגש נחשב כמתקיים — נספר בפוטנציאל, ואם לא דווח יופיע
 *   כדיווח חסר — וזה נשאר כך גם אם בעתיד מסמנים בהגדרות את סוג היום הזה.
 *   הסימון חל רק על המפגש הזה, לא על שאר המפגשים באותו יום או באותו חג.
 * כדי לבטל שוב — "סימון כבוטל" רגיל, שמחליף את הסימון.
 */
export async function restoreSession(courseId: string, date: string): Promise<void> {
  await setSessionMark(courseId, date, restDays(date).length ? 'held' : null);
  // בלי סימון המפגש עדיין מבוטל (למשל חופשה מלוח החופשות) — 'held' גובר עליה.
  if (!restDays(date).length && currentCancel()(courseId, date)) await setSessionMark(courseId, date, 'held');
}

/** הגדרות הביטול האוטומטי כ־hook — למסך ההגדרות. */
export function useHolidaySettings(): [HolidaySettings, (kind: RestDayKind, on: boolean) => void] {
  const [settings, setSettings] = useState<HolidaySettings>(DEFAULT_HOLIDAY_SETTINGS);
  useEffect(() => {
    let active = true;
    loadHolidaySettings().then((v) => active && setSettings(v));
    return () => {
      active = false;
    };
  }, []);
  const set = useCallback((kind: RestDayKind, on: boolean) => {
    setSettings((prev) => {
      const next = { ...prev, [kind]: on };
      void saveHolidaySettings(next);
      return next;
    });
  }, []);
  return [settings, set];
}
