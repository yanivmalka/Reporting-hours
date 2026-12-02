/**
 * הנתונים של מסך הבית — טהור, בלי React ובלי אחסון:
 *   - ברכה לפי שעת היום ושם פרטי;
 *   - לו״ז משלשום עד מחרתיים מתוך הקורסים הפעילים של כל מקום עבודה, עם סטטוס דיווח;
 *   - התראות ותזכורות (מונית, דיווחים חסרים, תשלום קרוב, דקות מצטברות,
 *     דוחות שכר ותיאום מס).
 */
import type { Href } from 'expo-router';
import { accumulatedTotal, redeemableHours, entryOf, type AccumulatedState } from './accumulated';
import { courseReport, courseReported, coursesOn, sessionCancel, timeRange, workplacesWithActiveCourse, type Course } from './courses';
import { currentPayPeriod, currentPeriods, daysUntil, isoDate } from './dashboard';
import type { PayBasis } from './payBasis';
import { expectedPayment, isLocked, overduePayments, payrollItems, pendingPayroll, statusKey, type StatusMap } from './payroll';
import { inPayPeriod, type WorkReport } from './reports';
import { currentPlan, NO_CANCEL, type Cancellation, type PlanIndex } from './sessions';
import { recommendations } from './recommend';
import { parseTime } from './time';
import { activeWorkplaces, isTaxi, missingTaxCoordination, type Workplace } from './workplaces';
import { beforeTracking } from './trackingStart';
import { NEAR_DAYS, type NearDayKey } from './nearDays';
import { isJointCancel, jointPartner } from './jointReason';
import { effectiveReminder, FLAG_ICON, FLAG_LABEL, stamp, type SessionNote } from './sessionNotes';
import type { OpeningDue } from './openingDues';

// ───────────────────────── ברכה ─────────────────────────

/** בוקר 05–11 · צהריים 12–16 · ערב 17–20 · לילה 21–04. */
export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return 'בוקר טוב';
  if (hour >= 12 && hour < 17) return 'צהריים טובים';
  if (hour >= 17 && hour < 21) return 'ערב טוב';
  return 'לילה טוב';
}

/** השם הפרטי מתוך שם מלא ("יניב מלכא" → "יניב"). */
export function firstName(fullName: string | null | undefined): string {
  return (fullName ?? '').trim().split(/\s+/)[0] ?? '';
}

const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const MONTHS = [
  'בינואר', 'בפברואר', 'במרץ', 'באפריל', 'במאי', 'ביוני',
  'ביולי', 'באוגוסט', 'בספטמבר', 'באוקטובר', 'בנובמבר', 'בדצמבר',
];

/** "יום שני, 2 בנובמבר" */
export function longDayLabel(d: Date): string {
  return `יום ${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

const minutesOfDay = (d: Date) => d.getHours() * 60 + d.getMinutes();

// ───────────────────────── לו״ז ─────────────────────────

/**
 * reported — דווח · pending — הסתיים ולא דווח (היום או בימים שעברו) ·
 * now — מתקיים עכשיו · later — בהמשך היום · upcoming — ביום עתידי ·
 * canceled — בוטל (חג / שבתון, או סומן ידנית "לא התקיים").
 * joint — דווח יחד עם קורס סמוך (התקיים; השעות בדיווח של הקורס השני).
 */
export type SessionStatus = 'reported' | 'pending' | 'now' | 'later' | 'upcoming' | 'canceled' | 'joint';

export type AgendaItem = {
  course: Course;
  workplace: Workplace;
  date: string;
  status: SessionStatus;
  /** הדיווח שמכסה את המפגש (כשדווח) — לפתיחת תצוגת הדיווח */
  reportId?: string;
  /** "09:00–12:15" בבידוד LTR */
  time: string;
  /** כשהמפגש בוטל — הסיבה והאם אוטומטי (חג) */
  cancel?: Cancellation;
};

export type AgendaDayKey = NearDayKey;

export type AgendaDay = {
  key: AgendaDayKey;
  /** הסטה בימים מהיום (‎-2…2) */
  offset: number;
  label: string;
  date: string;
  dayLabel: string;
  items: AgendaItem[];
};

const AGENDA_DAYS = NEAR_DAYS;

/** מיקום "היום" ברשימת ימי הלו״ז. */
/**
 * המפגש הבא אחרי `after` ("YYYY-MM-DD") במקומות העבודה הפעילים — מפגש שמתקיים
 * (לא בוטל, לא בחג או בחופשה). עד שנה קדימה; null אם אין.
 */
export function nextSessionAfter(
  courses: readonly Course[],
  workplaces: readonly Workplace[],
  after: string,
  plan: PlanIndex = currentPlan(),
): { date: string; course: Course } | null {
  const ids = new Set(activeWorkplaces(workplaces).map((w) => w.id));
  const mine = courses.filter((c) => ids.has(c.workplaceId));
  if (mine.length === 0) return null;
  const [y, m, d] = after.split('-').map(Number);
  const start = new Date(y, m - 1, d);
  for (let i = 1; i <= 366; i++) {
    const date = isoDate(addDays(start, i));
    const found = coursesOn(mine, date, undefined, plan.cancel, plan.moves);
    if (found.length) return { date, course: found[0] };
  }
  return null;
}

export const AGENDA_TODAY_INDEX = AGENDA_DAYS.findIndex((d) => d.key === 'today');

/**
 * הקורסים משלשום עד מחרתיים במקומות העבודה הפעילים, עם סטטוס לכל מפגש.
 * הימים לפי סדר כרונולוגי.
 */
export function agenda(
  courses: readonly Course[],
  workplaces: readonly Workplace[],
  reports: readonly WorkReport[],
  now: Date = new Date(),
  plan: PlanIndex = currentPlan(),
): AgendaDay[] {
  // מקומות עבודה בארכיון לא מופיעים בלו״ז.
  const byId = new Map(activeWorkplaces(workplaces).map((w) => [w.id, w]));
  const nowMin = minutesOfDay(now);
  return AGENDA_DAYS.map(({ key, offset, label }) => {
    const d = addDays(now, offset);
    const date = isoDate(d);
    const items: AgendaItem[] = [];
    for (const course of coursesOn(courses, date, undefined, NO_CANCEL, plan.moves)) {
      const workplace = byId.get(course.workplaceId);
      if (!workplace) continue;
      let status: SessionStatus = 'upcoming';
      let reportId: string | undefined;
      const report = courseReport(course, date, reports);
      const canceled = sessionCancel(course, date, plan.cancel) ?? undefined;
      // מפגש שבוטל אך בכל זאת דווח — מוצג כמדווח.
      const covering = report?.id;
      // מפגש שנמחק מהתכנון מוסתר מהלו״ז (מופיע רק בדף הקורס, ומשם מחזירים).
      if (canceled?.kind === 'removed' && !covering) continue;
      if (canceled && !covering && isJointCancel(canceled)) {
        // דווח יחד עם קורס סמוך — התקיים. מקשר לדיווח המשותף.
        status = 'joint';
        const partnerName = jointPartner(canceled.reason);
        const partner = courses.find((c) => c.workplaceId === course.workplaceId && c.id !== course.id && c.name === partnerName);
        reportId = partner ? courseReport(partner, date, reports)?.id : undefined;
      } else if (canceled && !covering) {
        status = 'canceled';
      } else if (offset <= 0) {
        reportId = report?.id;
        const s = parseTime(course.start) ?? 0;
        const e = parseTime(course.end) ?? 0;
        if (reportId) status = 'reported';
        else if (offset < 0 || nowMin >= e) status = 'pending';
        else if (nowMin >= s) status = 'now';
        else status = 'later';
      }
      items.push({
        course,
        workplace,
        date,
        status,
        reportId,
        // מפגש שדווח — השעות שדווחו בפועל, לא שעות הקורס.
        time: report && status === 'reported' ? timeRange(report.start, report.end) : timeRange(course.start, course.end),
        cancel: status === 'canceled' || status === 'joint' ? canceled : undefined,
      });
    }
    return { key, offset, label, date, dayLabel: longDayLabel(d), items };
  });
}

/** המפגשים שטרם דווחו בתאריך (בלי מבוטלים), במקומות העבודה הפעילים, לפי שעה. */
export function unreportedOn(
  courses: readonly Course[],
  workplaces: readonly Workplace[],
  reports: readonly WorkReport[],
  date: string,
  plan: PlanIndex = currentPlan(),
): Course[] {
  const ids = new Set(activeWorkplaces(workplaces).map((w) => w.id));
  // לפני תחילת העבודה עם המערכת — אין דיווחים חסרים.
  if (beforeTracking(date)) return [];
  return coursesOn(courses, date, undefined, plan.cancel, plan.moves)
    .filter((c) => ids.has(c.workplaceId) && !courseReported(c, date, reports))
    .sort((a, b) => a.start.localeCompare(b.start));
}

/** כמה ימים אחורה לחפש דיווח חסר ל"היום הרלוונטי הבא". */
const NEXT_LOOKBACK_DAYS = 60;

export type NextRelevant = {
  date: string;
  /** today — יש היום מפגש שטרם דווח · missing — דיווח חסר מהעבר · none — אין, נפתח על היום */
  kind: 'today' | 'missing' | 'none';
  /** המפגש הראשון שטרם דווח באותו יום */
  course?: Course;
  /** כמה מפגשים טרם דווחו באותו יום */
  count: number;
};

/**
 * היום הרלוונטי הבא לדיווח: קודם היום אם יש בו מפגש שטרם דווח; אחרת הדיווח
 * החסר הקרוב אחורה; אם אין — היום.
 */
export function nextRelevantDay(
  courses: readonly Course[],
  workplaces: readonly Workplace[],
  reports: readonly WorkReport[],
  now: Date = new Date(),
  before?: string,
): NextRelevant {
  const today = isoDate(now);
  if (!before || before > today) {
    const list = unreportedOn(courses, workplaces, reports, today);
    if (list.length) return { date: today, kind: 'today', course: list[0], count: list.length };
  }
  for (let i = 1; i <= NEXT_LOOKBACK_DAYS; i++) {
    const date = isoDate(addDays(now, -i));
    if (before && date >= before) continue;
    const list = unreportedOn(courses, workplaces, reports, date);
    if (list.length) return { date, kind: 'missing', course: list[0], count: list.length };
  }
  return { date: today, kind: 'none', count: 0 };
}

/**
 * היום ל"דיווח נוסף" אחרי שמירת דיווח בתאריך `after`: מתקדמים בסדר הזמן —
 * קודם מפגש נוסף שטרם דווח באותו יום, אחר כך הדיווח החסר הבא אחריו (עד
 * היום). רק כשאין חסר קדימה — חוזרים לכלל הרגיל (`nextRelevantDay`).
 * כך משלימים רצף דיווחים ישנים בלי לקפוץ בכל פעם לדיווח החסר הכי חדש.
 */
export function nextMissingAfter(
  courses: readonly Course[],
  workplaces: readonly Workplace[],
  reports: readonly WorkReport[],
  after: string,
  now: Date = new Date(),
): NextRelevant {
  const today = isoDate(now);
  if (/^\d{4}-\d{2}-\d{2}$/.test(after) && after <= today) {
    const [y, m, d] = after.split('-').map(Number);
    for (let i = 0; i <= NEXT_LOOKBACK_DAYS * 2; i++) {
      const date = isoDate(new Date(y, m - 1, d + i));
      if (date > today) break;
      const list = unreportedOn(courses, workplaces, reports, date);
      if (list.length) {
        return { date, kind: date === today ? 'today' : 'missing', course: list[0], count: list.length };
      }
    }
  }
  return nextRelevantDay(courses, workplaces, reports, now);
}

/**
 * הקורס שכדאי למלא מראש בכפתור הדיווח: מפגש של היום שהסתיים או מתקיים
 * עכשיו ולא דווח (המוקדם מביניהם). null כשאין.
 */
export function suggestedSession(today: AgendaDay): AgendaItem | null {
  return today.items.find((i) => i.status === 'pending' || i.status === 'now') ?? null;
}

// ───────────────────────── התראות ─────────────────────────

export type AlertTone = 'info' | 'warn' | 'danger';

export type HomeAlert = {
  /** מפתח יציב — כולל תאריך כשההתראה תלויה ביום, כדי שסגירה תחול רק עליה */
  key: string;
  /** שם אייקון ב־MaterialCommunityIcons */
  icon: string;
  tone: AlertTone;
  title: string;
  body: string;
  /** שורה נוספת מתחת לגוף (למשל שמות המוסדות) — בשורה אחת שמתקצרת, ולצדה (משמאל) הפעולה */
  detail?: string;
  action?: { label: string; href?: Href; tel?: string };
  /**
   * התראה שנשארת עד שהמצב משתנה (למשל תשלום שטרם סומן כהתקבל): בלי ✕ ולא
   * מוסתרת גם אם נסגרה בעבר.
   */
  sticky?: boolean;
};

export type AlertInput = {
  workplaces: readonly Workplace[];
  courses: readonly Course[];
  reports: readonly WorkReport[];
  accumulated: AccumulatedState;
  payroll: StatusMap;
  basis: PayBasis;
  /** המלצות סידור שנדחו (lib/recommend.ts) */
  recommendDismissed?: readonly string[];
  /** פרטי מפגשים (lib/sessionNotes.ts) — לתזכורות */
  notes?: readonly SessionNote[];
  /** סכומים לתשלום מלפני נקודת הפתיחה (lib/openingDues.ts) — לתשלומים שטרם סומנו */
  openingDues?: readonly OpeningDue[];
  now?: Date;
  /** תמונת מצב של הביטולים וההעברות — ברירת מחדל: הנוכחית, נלקחת פעם אחת לכל החישוב */
  plan?: PlanIndex;
};

/** כמה ימים אחורה לחפש מפגשים שלא דווחו. */
const MISSING_LOOKBACK_DAYS = 7;

const shortDate = (iso: string) => {
  const [, m, d] = iso.split('-').map(Number);
  return `${d}.${m}`;
};

const names = (list: string[]) => {
  const u = [...new Set(list)];
  return u.slice(0, 3).join(' · ') + (u.length > 3 ? ` ועוד ${u.length - 3}` : '');
};

/** תזכורות מונית: לפי ההעדפה של כל מקום עבודה שמגיעים אליו במונית. */
function taxiAlerts(workplaces: readonly Workplace[], courses: readonly Course[], now: Date, plan: PlanIndex): HomeAlert[] {
  const out: HomeAlert[] = [];
  const nowMin = minutesOfDay(now);
  const today = isoDate(now);
  const tomorrow = isoDate(addDays(now, 1));
  for (const w of workplaces) {
    if (!isTaxi(w.arrivalMode) || !w.taxi) continue;
    const reminder = w.taxi.reminder;
    const tel = w.taxi.phone || undefined;
    // איש קשר שנבחר — מוצג כאיש קשר שאפשר לחייג אליו.
    const contact = w.taxi.contactName ? `${w.taxi.contactName} · ${w.taxi.phone}` : undefined;
    const action = tel ? { label: w.taxi.contactName ? `חיוג ל${w.taxi.contactName}` : 'חיוג להזמנה', tel } : undefined;
    const kind = w.arrivalMode === 'taxi_voucher' ? 'מונית פתק' : 'מונית';
    if (reminder.kind === 'hoursBefore') {
      const first = coursesOn(courses, today, w.id, plan.cancel, plan.moves)[0];
      const start = first ? parseTime(first.start) : null;
      if (first && start != null && nowMin < start && nowMin >= start - reminder.hours * 60) {
        out.push({
          key: `taxi|${w.id}|${today}`,
          icon: 'taxi',
          tone: 'warn',
          title: `להזמין ${kind} ל${w.name}`,
          body: `${first.name} מתחיל ב־${first.start}.${w.address ? `\nיעד: ${w.address}` : ''}`,
          detail: contact,
          action,
        });
      }
    } else if (reminder.kind === 'nightBefore') {
      const first = coursesOn(courses, tomorrow, w.id, plan.cancel, plan.moves)[0];
      const at = parseTime(reminder.time);
      if (first && at != null && nowMin >= at) {
        out.push({
          key: `taxi|${w.id}|${tomorrow}`,
          icon: 'taxi',
          tone: 'warn',
          title: `להזמין ${kind} למחר — ${w.name}`,
          body: `${first.name} מחר ב־${first.start}.${w.address ? `\nיעד: ${w.address}` : ''}`,
          detail: contact,
          action,
        });
      }
    }
  }
  return out;
}

/**
 * תזכורות מפגש (lib/sessionNotes.ts): מהמועד שנקבע ועד סוף המפגש. מפגש שבוטל,
 * הועבר או דווח — בלי תזכורת.
 */
export function reminderAlerts(
  notes: readonly SessionNote[],
  workplaces: readonly Workplace[],
  courses: readonly Course[],
  reports: readonly WorkReport[],
  now: Date,
  plan: PlanIndex = currentPlan(),
): HomeAlert[] {
  const out: HomeAlert[] = [];
  const at = stamp(now);
  for (const n of notes) {
    const when = effectiveReminder(n);
    if (!when || when > at) continue;
    const course = courses.find((c) => c.id === n.courseId);
    const workplace = course && workplaces.find((w) => w.id === course.workplaceId);
    if (!course || !workplace) continue;
    if (`${n.date}T${course.end}` < at) continue; // המפגש כבר הסתיים
    if (sessionCancel(course, n.date, plan.cancel) || courseReport(course, n.date, reports)) continue;
    const lines = [n.note, n.content && `תוכן: ${n.content}`, n.arrival && `הגעה: ${n.arrival}`].filter(Boolean);
    const [y, m, d] = n.date.split('-').map(Number);
    const day = isoDate(now) === n.date ? 'היום' : longDayLabel(new Date(y, m - 1, d));
    out.push({
      key: `reminder|${n.courseId}|${n.date}|${when}`,
      icon: n.flag ? FLAG_ICON[n.flag] : 'bell-outline',
      tone: n.flag ? 'warn' : 'info',
      title: `${n.flag ? `${FLAG_LABEL[n.flag]}: ` : 'תזכורת: '}${course.name} · ${day} ${course.start}`,
      body: lines.length ? lines.join('\n') : workplace.name,
      action: { label: 'ליומן', href: { pathname: '/reports', params: { tab: 'plan', day: n.date } } },
    });
  }
  return out;
}

/** מפגשים מהימים האחרונים (לא כולל היום) שלא דווחו. */
function missingAlerts(
  workplaces: readonly Workplace[],
  courses: readonly Course[],
  reports: readonly WorkReport[],
  now: Date,
  plan: PlanIndex,
): HomeAlert[] {
  const ids = new Set(workplaces.map((w) => w.id));
  const missing: { course: Course; date: string }[] = [];
  for (let i = MISSING_LOOKBACK_DAYS; i >= 1; i--) {
    const date = isoDate(addDays(now, -i));
    if (beforeTracking(date)) continue;
    for (const course of coursesOn(courses, date, undefined, plan.cancel, plan.moves)) {
      if (ids.has(course.workplaceId) && !courseReported(course, date, reports)) missing.push({ course, date });
    }
  }
  if (missing.length === 0) return [];
  const wpName = (id: string) => workplaces.find((w) => w.id === id)?.name ?? '';
  const first = missing[0];
  return [
    {
      key: `missing|${missing.map((m) => `${m.course.id}@${m.date}`).join(',')}`,
      icon: 'clipboard-alert-outline',
      tone: 'danger',
      title: missing.length === 1 ? 'דיווח חסר' : `${missing.length} דיווחים חסרים מהשבוע האחרון`,
      body:
        missing.length === 1
          ? `${first.course.name} · ${wpName(first.course.workplaceId)} · ${shortDate(first.date)}`
          : `הראשון: ${first.course.name} · ${shortDate(first.date)}`,
      action: {
        label: 'דיווח עכשיו',
        href: { pathname: '/report', params: { course: first.course.id, date: first.date } },
      },
    },
  ];
}

export type UnmarkedPayment = {
  /** שם מקום העבודה */
  name: string;
  /** מועד התשלום הצפוי */
  expected: string;
  /** סכום מלפני נקודת הפתיחה (ולא דוח שכר) */
  opening: boolean;
};

/**
 * תשלומים שמועדם הצפוי עבר ועדיין לא סומנו כהתקבלו — דוחות שכר שנשלחו
 * (`overduePayments`) וסכומים מלפני נקודת הפתיחה. ממוינים לפי המועד (הוותיק ראשון).
 * ההתראה נשארת עד שמסמנים (בקשת המשתמש, 2.12.2026).
 */
export function unmarkedPayments(
  workplaces: readonly Workplace[],
  items: ReturnType<typeof payrollItems>,
  dues: readonly OpeningDue[],
  now: Date,
): UnmarkedPayment[] {
  const today = isoDate(now);
  const out: UnmarkedPayment[] = overduePayments(items, now).map((i) => ({
    name: i.workplace.name,
    expected: expectedPayment(i.workplace, i.period, i.status, now),
    opening: false,
  }));
  for (const d of dues) {
    if (d.paidAt || d.expected >= today) continue;
    const w = workplaces.find((x) => x.id === d.workplaceId);
    if (w) out.push({ name: w.name, expected: d.expected, opening: true });
  }
  return out.sort((a, b) => a.expected.localeCompare(b.expected));
}

/** כל ההתראות למסך הבית, מהדחוף לפחות דחוף. */
export function homeAlerts(input: AlertInput): HomeAlert[] {
  const now = input.now ?? new Date();
  const { workplaces, courses, reports } = input;
  const out: HomeAlert[] = [];
  const plan = input.plan ?? currentPlan();

  // תזכורות שוטפות (מונית, דיווח חסר, תיאום מס) — רק למקומות עבודה פעילים.
  // דוחות שכר ותשלומים — לכולם, גם למקום שהועבר לארכיון ועוד חייב תשלום.
  const active = activeWorkplaces(workplaces);
  out.push(...taxiAlerts(active, courses, now, plan));
  out.push(...reminderAlerts(input.notes ?? [], active, courses, reports, now, plan));
  out.push(...missingAlerts(active, courses, reports, now, plan));

  // דוחות שכר ותיאום מס (אותה לוגיקה שהייתה בבאנר התזכורות).
  const items = payrollItems(workplaces, reports, input.payroll);
  const unmarked = unmarkedPayments(workplaces, items, input.openingDues ?? [], now);
  if (unmarked.length) {
    const onlyOpening = unmarked.every((u) => u.opening);
    const first = unmarked[0];
    out.push({
      key: 'unmarked-payments',
      icon: 'cash-clock',
      tone: 'danger',
      title: unmarked.length === 1 ? 'תשלום שטרם סומן כהתקבל' : `${unmarked.length} תשלומים שטרם סומנו כהתקבלו`,
      body:
        unmarked.length === 1
          ? `${first.name} · היה צפוי ב־${shortDate(first.expected)}. אם התקבל — כדאי לסמן; אם לא — לברר.`
          : `היה צפוי לקבל אותם עד היום. אם התקבלו — כדאי לסמן; אם לא — לברר.`,
      detail: unmarked.length === 1 ? undefined : names(unmarked.map((u) => u.name)),
      action: { label: onlyOpening ? 'לסימון התשלום' : 'מעקב תשלומים', href: onlyOpening ? '/opening' : '/payments' },
      sticky: true,
    });
  }
  // היום האחרון לדיווח שכר מתקרב (עד 3 ימים) — דוח שלא יישלח עד סופו ישולם רק בחודש הבא.
  for (const w of workplaces) {
    const p = currentPayPeriod(w.payday, now);
    const left = daysUntil(p.end, now); // ימים עד סוף התקופה (0 = היום)
    if (left > 3) continue;
    if (isLocked(input.payroll[statusKey(w.id, p.start)])) continue;
    // תקופה שהסתיימה לפני תחילת העבודה עם המערכת — לא רלוונטית.
    if (beforeTracking(p.end)) continue;
    const any =
      reports.some((r) => r.workplaceId === w.id && inPayPeriod(r, p)) ||
      courses.some((c) => c.workplaceId === w.id && c.from <= p.end && c.to >= p.start);
    if (!any) continue;
    out.push({
      key: `deadline|${w.id}|${p.end}`,
      icon: 'calendar-alert',
      tone: left <= 1 ? 'danger' : 'warn',
      title: `${left === 0 ? 'היום' : left === 1 ? 'מחר' : `בעוד ${left} ימים`} — יום אחרון לדיווח שכר · ${w.name}`,
      body: `יש לשלוח את דוח השכר עד ${shortDate(p.end)}. דוח שיישלח אחר כך ישולם רק בחודש הבא.`,
      action: { label: 'לדוח השכר', href: { pathname: '/payroll-report', params: { wp: w.id, start: p.start } } },
    });
  }

  const pending = pendingPayroll(items);
  if (pending.length) {
    out.push({
      key: `pending|${pending.map((p) => p.workplace.id).join(',')}`,
      icon: 'email-fast-outline',
      tone: 'warn',
      title: pending.length === 1 ? 'דוח שכר לא נשלח בזמן' : `${pending.length} דוחות שכר לא נשלחו בזמן`,
      body: `${names(pending.map((p) => p.workplace.name))} — עבר היום האחרון לדיווח; התשלום יידחה בחודש. כדאי לשלוח בהקדם.`,
      action: { label: 'לדוחות השכר', href: '/payroll' },
    });
  }

  // תשלום צפוי היום / מחר (לפי "שוטף +" של התקופה הקודמת).
  for (const p of currentPeriods(workplaces, reports, input.basis, now, 'previous')) {
    if (p.daysToExpected !== 0 && p.daysToExpected !== 1) continue;
    if (p.totals.reports === 0 && p.workplace.paymentType === 'hourly') continue;
    out.push({
      key: `payday|${p.workplace.id}|${p.expectedPayment}`,
      icon: 'calendar-check-outline',
      tone: 'info',
      title: `${p.daysToExpected === 0 ? 'היום' : 'מחר'} צפוי תשלום — ${p.workplace.name}`,
      body: `עבור \u2066${shortDate(p.period.start)}–${shortDate(p.period.end)}\u2069.`,
      action: { label: 'מעקב תשלומים', href: '/payments' },
    });
  }

  // סכום מלפני נקודת הפתיחה שצפוי היום / מחר.
  const today = isoDate(now);
  const tomorrow = isoDate(addDays(now, 1));
  for (const d of input.openingDues ?? []) {
    if (d.paidAt || (d.expected !== today && d.expected !== tomorrow)) continue;
    const w = workplaces.find((x) => x.id === d.workplaceId);
    if (!w) continue;
    out.push({
      key: `payday-opening|${d.id}|${d.expected}`,
      icon: 'calendar-check-outline',
      tone: 'info',
      title: `${d.expected === today ? 'היום' : 'מחר'} צפוי תשלום — ${w.name}`,
      body: d.note ? `${d.note} (מלפני נקודת הפתיחה).` : 'סכום מלפני נקודת הפתיחה.',
      action: { label: 'לסימון התשלום', href: '/opening' },
    });
  }

  // דקות מצטברות שאפשר לפדות לשעות אקדמיות.
  if (redeemableHours(accumulatedTotal(input.accumulated)) > 0) {
    const ready = workplaces.filter((w) => redeemableHours(entryOf(input.accumulated, w.id)) > 0);
    const minutes = ready.reduce((s, w) => s + entryOf(input.accumulated, w.id).minutes, 0);
    if (ready.length) {
      out.push({
        key: `acc|${minutes}`,
        icon: 'timer-sand',
        tone: 'info',
        title: `${minutes} דקות במונה המצטבר`,
        body: 'אפשר לפדות שעות אקדמיות שלמות:',
        detail: names(ready.map((w) => w.name)),
        action: { label: 'לפדיון', href: '/settings' },
      });
    }
  }

  const year = String(now.getFullYear());
  // רק מקומות עם קורס פעיל — מקום בלי קורסים כרגע לא צריך תיאום מס.
  const withActive = workplacesWithActiveCourse(courses, isoDate(now));
  const noTax = missingTaxCoordination(active.filter((w) => withActive.has(w.id)), year);
  if (noTax.length) {
    out.push({
      key: `tax|${year}|${noTax.map((w) => w.id).join(',')}`,
      icon: 'file-percent-outline',
      tone: 'warn',
      title: `תיאום מס ${year}`,
      body: `${noTax.length === 1 ? 'מקום עבודה אחד לא נכלל' : `${noTax.length} מקומות עבודה לא נכללו`}: ${names(noTax.map((w) => w.name))}`,
      action: { label: 'לתיאום המס', href: '/tax' },
    });
  }


  // הצעות לסידור פריטים לא פעילים (ארכיון / מחיקה) — מובילות למסך "ארכיון ואשפה".
  const recs = recommendations(workplaces, courses, reports, input.payroll, input.recommendDismissed ?? [], now);
  if (recs.length) {
    out.push({
      key: `recommend|${recs.map((r) => r.key).join(',')}`,
      icon: 'archive-arrow-down-outline',
      tone: 'info',
      title: recs.length === 1 ? 'הצעה אחת לסידור פריטים לא פעילים' : `${recs.length} הצעות לסידור פריטים לא פעילים`,
      body: 'מקומות עבודה וקורסים שלא בשימוש — להעביר לארכיון או למחוק.',
      action: { label: 'לצפייה בהצעות', href: { pathname: '/archive', params: { tab: 'archive' } } },
    });
  }
  return out;
}
