import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { Animated, StyleSheet, View, type ScrollView } from 'react-native';
import { Text } from '../components/Text';
import { Pressable } from '../components/Pressable';
import { Button } from '../components/Button';
import { Panel, ShareRow, StatTile, TileGrid } from '../components/Charts';
import { ForecastChart, HEADROOM, realization } from '../components/ForecastChart';
import { PaymentLedger } from '../components/PaymentLedger';
import { isoDate } from '../lib/dates';
import { AmountModeToggle } from '../components/AmountModeToggle';
import { AMOUNT_MODE_LABEL, forecastForMode, useAmountMode } from '../lib/amountMode';
import { useFlash } from '../components/useFlash';
import { WorkplaceTile } from '../components/WorkplaceTile';
import { SessionDotsByMonth, SessionDotsLegend, sessionDots } from '../components/SessionDots';
import { EnterChevron } from '../components/Chevrons';
import { Screen } from '../components/Screen';
import { SegmentedControl } from '../components/SegmentedControl';
import { ACADEMIC_HOUR_MINUTES } from '../lib/academic';
import { accumulatedTotal, loadAccumulated, redeemableHours, type AccumulatedEntry } from '../lib/accumulated';
import { currentPeriods, dateRange, monthName, periodMonthKey, monthlyTrend, roundingStats, shortDate, sumTotals, weekdayProfile, workplaceShares } from '../lib/dashboard';
import { loadCourses, type Course } from '../lib/courses';
import { groupCoursesForDisplay, useGroupLevel } from '../lib/courseGrouping';
import { GroupLevelPicker } from '../components/GroupLevelPicker';
import { forecastMonths, monthsInView, workplaceOrder, paymentSchedule, semesterOf, shiftAnchor, STATUS_LABEL, type ChartResolution, type ForecastMode, type MonthRef, type PeriodStatus } from '../lib/forecast';
import { hebrewMonthNames, hebrewYearSpan } from '../lib/hebrewDate';
import { loadPayrollStatus, type StatusMap } from '../lib/payroll';
import { basisFor, usePayBasis } from '../lib/payBasis';
import { loadOpenings, openingLabel } from '../lib/openingBalance';
import { dueMonthKey, loadOpeningDues, useOpeningDues } from '../lib/openingDues';
import { todayISO } from '../lib/time';
import { loadReports, type WorkReport } from '../lib/reports';
import { formatShekels, money } from '../lib/travel';
import { loadWorkplaces, paymentTermsLabel, taxPercentOf, type Workplace } from '../lib/workplaces';
import { useTheme } from '../theme/ThemeContext';
import { useThemedStyles } from '../theme/useThemedStyles';
import { cardShadow, radius, spacing, type AppColors } from '../theme/colors';
import { workplaceColor } from '../theme/workplaceColors';
import { TEXT_RIGHT } from '../theme/align';
import { useScreenData } from '../components/useScreenData';
import { LoadingScreen } from '../components/LoadingScreen';
import { FinanceGate } from '../components/AppLock';
import { useAccess } from '../components/Access';

type PeriodChoice = 'current' | 'previous';

const TREND_MONTHS = 6;

/**
 * הלשונית "סיכום וניתוח" מוסתרת לעת עתה (בקשת המשתמש 30.11.2026 — אין בה צורך בשלב הזה).
 * הקוד נשאר; להחזרה — true. פתוח לטיפול: WISHLIST › שאלות פתוחות.
 */
const ANALYSIS_PAGE = false;

const MONTHS_LONG = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];


/** שעות עם ספרה אחת אחרי הנקודה (בלי ".0"). */
function hoursText(hours: number): string {
  const r = Math.round(hours * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

const academicHours = (minutes: number) => minutes / ACADEMIC_HOUR_MINUTES;
const regularHours = (minutes: number) => minutes / 60;


/** מסך כספי — נעול כשנעילת המידע הכספי מופעלת (lib/appLock.ts). */
export default function DashboardScreenGated() {
  return (
    <FinanceGate>
      <DashboardScreen />
    </FinanceGate>
  );
}

function DashboardScreen() {
  const router = useRouter();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const { basis } = usePayBasis();
  const grouping = useGroupLevel();
  const { canReport } = useAccess();
  const [data, setData] = useState<{
    reports: WorkReport[];
    workplaces: Workplace[];
    accumulated: AccumulatedEntry;
    redeemable: number;
    courses: Course[];
    statuses: StatusMap;
  } | null>(null);
  const [which, setWhich] = useState<PeriodChoice>('current');
  // גיליון תחתון — פירוט "סכום עד כה" לפי מקום עבודה
  // ── צפי תשלומים ──
  /** רזולוציית הגרף — ברירת מחדל: החודש הנוכחי, עמודה לכל מקום עבודה */
  const [res, setRes] = useState<ChartResolution>('month');
  /** חודש העוגן של התצוגה */
  const [anchor, setAnchor] = useState<MonthRef>(() => {
    const d = new Date();
    return { year: d.getFullYear(), month0: d.getMonth() };
  });
  /** חודש מסונן ("YYYY-MM") בתצוגת סמסטר / שנה; null = כל התצוגה */
  const [selMonth, setSelMonth] = useState<string | null>(null);
  const [mode, setMode] = useState<ForecastMode>('work');
  /** אריחי מקומות עבודה פתוחים */
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  /** כיוון הדפדוף האחרון — לאנימציה */
  const [navDir, setNavDir] = useState<1 | -1>(1);
  /** עמוד בלוח הבקרה: 0 — צפי ותשלומים · 1 — סיכום וניתוח (התקופה לפי שכר, פילוחים ומגמות) */
  const [page, setPage] = useState<0 | 1>(0);
  const scrollRef = useRef<ScrollView>(null);
  /** מיקום בורר "חודש עבודה / מועד תשלום" בתוכן — מעבר לו הבורר מוצמד בראש המסך */
  const modeTop = useRef<number | null>(null);
  const pageTop = useRef(0);
  const [modePinned, setModePinned] = useState(false);
  const [pageDir, setPageDir] = useState<1 | -1>(1);
  const pageFlash = useFlash(page, pageDir);
  const listFlash = useFlash(`${res}|${anchor.year}-${anchor.month0}|${selMonth}`, navDir);

  /** דפדוף — אינו סינון: מאפס רק את החודש המסונן (שכבר לא בתצוגה). */
  const shift = (d: 1 | -1) => {
    setNavDir(d);
    setSelMonth(null);
    setAnchor((a) => shiftAnchor(res, a, d));
  };
  const clearFilter = () => setSelMonth(null);
  const goToday = () => {
    const d = new Date();
    setNavDir(-1);
    setSelMonth(null);
    setRes('month');
    setAnchor({ year: d.getFullYear(), month0: d.getMonth() });
  };

  /** מעבר ל"יומן" על "דיווחים", עם סינון מוכן. */
  // n — מזהה ייחודי לכל מעבר, כדי שהסינון יוחל גם כשנכנסים שוב עם אותם ערכים.
  const openReports = (filter: { wp?: string; when?: string; from?: string; to?: string }) =>
    router.push({
      pathname: '/reports',
      params: {
        wp: filter.wp ?? '',
        when: filter.when ?? '',
        from: filter.from ?? '',
        to: filter.to ?? '',
        tab: 'reports',
        n: String(Date.now()),
      },
    });

  useScreenData(
    () => Promise.all([loadReports(), loadWorkplaces(), loadAccumulated(), loadCourses(), loadPayrollStatus(), loadOpenings(), loadOpeningDues()]),
    [],
    ([reports, workplaces, accumulated, courses, statuses]) => {
      setData({
        reports,
        workplaces,
        courses,
        statuses,
        accumulated: accumulatedTotal(accumulated),
        redeemable: Object.values(accumulated.byWorkplace).reduce((n, e) => n + redeemableHours(e), 0),
      });
    },
  );

  const view = useMemo(() => {
    if (!data) return null;
    const { reports, workplaces } = data;
    const today = new Date();
    const periods = currentPeriods(workplaces, reports, basis, today, which);
    const totals = sumTotals(periods.map((p) => p.totals));
    // ימי עבודה ייחודיים בכל התקופות יחד (יום עם שני סמינרים נספר פעם אחת).
    const dates = new Set<string>();
    for (const p of periods) {
      for (const r of reports) {
        if (r.workplaceId === p.workplace.id && r.date >= p.period.start && r.date <= p.period.end) {
          dates.add(r.date);
        }
      }
    }
    const trend = monthlyTrend(workplaces, reports, basis, TREND_MONTHS, today);
    const windowStart = `${trend[0].key}-01`;
    const recent = reports.filter((r) => r.date >= windowStart);
    return {
      periods: [...periods].sort((a, b) => a.expectedPayment.localeCompare(b.expectedPayment)),
      totals,
      uniqueDays: dates.size,
      trend,
      shares: workplaceShares(workplaces, recent, basis),
      weekdays: weekdayProfile(recent).filter((w) => w.days > 0),
      rounding: roundingStats(recent),
      firstMonth: trend[0].key,
    };
  }, [data, basis, which]);

  const amountMode = useAmountMode();
  const openingDues = useOpeningDues();
  const forecast = useMemo(
    () =>
      data
        ? forecastForMode(forecastMonths(
            monthsInView(res, anchor),
            data.workplaces,
            data.reports,
            data.courses,
            data.statuses,
            basis,
            mode,
            undefined,
            undefined,
            openingDues,
          ), amountMode)
        : null,
    [data, basis, res, anchor, mode, amountMode, openingDues],
  );

  // תשלומים — רק של התקופה שבתצוגה (חודש / סמסטר / שנה, או החודש שנבחר בגרף), לפי אותו
  // שיוך כמו הגרף: "לפי מועד תשלום" — חודש התשלום הצפוי; "לפי חודש עבודה" — חודש התקופה.
  // אחרי התקופה שבתצוגה — רמות רחבות יותר (סמסטר, שנה) ל"הצג עוד" בסוף הפירוט.
  const paymentLevels = useMemo(() => {
    if (!data) return null;
    const keyOf = (r: MonthRef) => `${r.year}-${String(r.month0 + 1).padStart(2, '0')}`;
    const build = (refs: MonthRef[], only: string | null, label: string) => {
      const keys = new Set(refs.map(keyOf).filter((k) => !only || k === only));
      const first = refs[0];
      const last = refs[refs.length - 1];
      const viewFrom = isoDate(new Date(first.year, first.month0, 1));
      const viewTo = isoDate(new Date(last.year, last.month0 + 1, 0));
      // לפי חודש עבודה התשלום מגיע אחרי סוף התקופה ("שוטף +") — מחפשים עד 4 חודשים קדימה.
      const searchTo = mode === 'pay' ? viewTo : isoDate(new Date(last.year, last.month0 + 5, 0));
      const list = paymentSchedule(data.workplaces, data.reports, data.courses, data.statuses, basis, viewFrom, searchTo)
        // סכום מלפני נקודת הפתיחה — "לפי חודש עבודה" בחודש העבודה שהוגדר לו (`dueMonthKey`).
        .filter((p) =>
          keys.has(p.due ? dueMonthKey(p.due, mode) : mode === 'pay' ? p.expected.slice(0, 7) : periodMonthKey(p.period)),
        );
      // הציר — מתחילת התקופה ועד סוף החודש של התשלום האחרון.
      const maxExpected = list.reduce((m, p) => (p.expected > m ? p.expected : m), viewTo);
      const [my, mm] = maxExpected.split('-').map(Number);
      const to = maxExpected > viewTo ? isoDate(new Date(my, mm, 0)) : viewTo;
      return { label, from: viewFrom, to, list };
    };
    // העוגן לרמות הרחבות — החודש שנבחר בגרף, אם נבחר.
    const base: MonthRef = selMonth
      ? { year: Number(selMonth.slice(0, 4)), month0: Number(selMonth.slice(5, 7)) - 1 }
      : anchor;
    const labelOf = (r: ChartResolution) => {
      if (r === 'month') return `${MONTHS_LONG[base.month0]} ${base.year}`;
      if (r === 'year') return `כל ${base.year}`;
      const s = semesterOf(base);
      return `${s.name} ${s.start.year}${s.start.month0 + s.count > 12 ? `–${String(s.start.year + 1).slice(2)}` : ''}`;
    };
    const order: ChartResolution[] = ['month', 'semester', 'year'];
    const levels = [build(monthsInView(res, anchor), selMonth, labelOf(selMonth ? 'month' : res))];
    for (const r of order.slice(order.indexOf(res) + (selMonth ? 0 : 1))) {
      if (r === 'month') continue;
      levels.push(build(monthsInView(r, base), null, labelOf(r)));
    }
    return levels;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, basis, selMonth, res, anchor, mode, openingDues]);

  if (!data || !view) {
    return <LoadingScreen />;
  }

  if (data.reports.length === 0 && data.courses.length === 0) {
    return (
      <Screen>
        <Text style={styles.title}>לוח בקרה</Text>
        <View style={styles.empty}>
          <Text style={styles.emptyText}>
            עדיין אין דיווחים להצגה. אפשר להתחיל לדווח, או לטעון נתוני הדגמה כדי לראות
            איך הדשבורד נראה.
          </Text>
          {canReport ? <Button label="דיווח יום עבודה" onPress={() => router.push('/report')} /> : null}
          <Button label="ניהול נתונים" variant="secondary" onPress={() => router.push('/data')} />
        </View>
      </Screen>
    );
  }

  const { totals, accumulated } = { totals: view.totals, accumulated: data.accumulated };

  // ── צפי: גוונים מאותה משפחה לכל מקום עבודה, וסיכום לחודש / לשנה המסוננים ──
  // צבע קבוע לכל מקום עבודה — אותו צבע שמופיע בלו״ז, בדיווחים ובדוחות.
  const series = data.workplaces.map((w) => ({ id: w.id, color: workplaceColor(colors, w), name: w.name }));
  const cells = forecast ?? [];
  const now = new Date();
  const nowRef: MonthRef = { year: now.getFullYear(), month0: now.getMonth() };
  const atNow = anchor.year === nowRef.year && anchor.month0 === nowRef.month0;
  // בלי נתונים בתצוגה: תקופה שלפני הדיווח הראשון — קישור קדימה לחודש הדיווח הראשון;
  // אחרת (אחרי הדיווח האחרון) — קישור אחורה לחודש הדיווח האחרון.
  const myDates = data.reports.map((r) => r.date);
  const toRef = (d: string): MonthRef => ({ year: Number(d.slice(0, 4)), month0: Number(d.slice(5, 7)) - 1 });
  const firstDate = myDates.reduce<string | null>((m, d) => (m == null || d < m ? d : m), null);
  const lastDate = myDates.reduce<string | null>((m, d) => (m == null || d > m ? d : m), null);
  const viewEnd = cells.length ? cells[cells.length - 1].key : null;
  const beforeFirst = firstDate != null && viewEnd != null && viewEnd < firstDate.slice(0, 7);
  const jump = (ref: MonthRef) => () => {
    setAnchor(ref);
    setRes('month');
  };
  const emptyLink: { label: string; onPress: () => void; direction: 'back' | 'forward' } =
    firstDate && lastDate
      ? beforeFirst
        ? {
            label: `לחודש הדיווח הראשון · ${MONTHS_LONG[toRef(firstDate).month0]} ${toRef(firstDate).year}`,
            onPress: jump(toRef(firstDate)),
            direction: 'forward',
          }
        : {
            label: `לחודש הדיווח האחרון · ${MONTHS_LONG[toRef(lastDate).month0]} ${toRef(lastDate).year}`,
            onPress: jump(toRef(lastDate)),
            direction: 'back',
          }
      : {
          label: 'לחודש הנוכחי',
          onPress: jump(nowRef),
          direction:
            anchor.year * 12 + anchor.month0 > nowRef.year * 12 + nowRef.month0 ? 'back' : 'forward',
        };
  const sem = semesterOf(anchor);
  const chartView =
    res === 'month'
      ? { title: `${MONTHS_LONG[anchor.month0]} ${anchor.year}`, sub: hebrewMonthNames(anchor.year, anchor.month0).join('–') }
      : res === 'year'
        ? { title: String(anchor.year), sub: hebrewYearSpan(anchor.year) }
        : {
            title: `${sem.name} ${sem.start.year}${sem.start.month0 + sem.count > 12 ? `–${String(sem.start.year + 1).slice(2)}` : ''}`,
            sub: cells.length
              ? `${MONTHS_LONG[cells[0].month0]} ${cells[0].year} – ${MONTHS_LONG[cells[cells.length - 1].month0]} ${cells[cells.length - 1].year}`
              : '',
          };
  // ── סינון: חודש (בסמסטר / שנה) ──
  const shown = series;
  const inView = selMonth ? cells.filter((m) => m.key === selMonth) : cells;
  const single = res === 'month' || selMonth != null;
  const listTitle = selMonth
    ? (() => {
        const m = cells.find((x) => x.key === selMonth);
        return m ? `${MONTHS_LONG[m.month0]} ${m.year}` : chartView.title;
      })()
    : res === 'year'
      ? `כל ${anchor.year}`
      : chartView.title;
  const rowsAll = data.workplaces.map((w, i) => {
    let reported = 0;
    let planned = 0;
    let forecastSum = 0;
    const gross = { reported: 0, planned: 0, forecast: 0 };
    const periods = inView.flatMap((m) => {
      const c = m.byWorkplace[w.id];
      reported += c?.reported ?? 0;
      planned += c?.planned ?? 0;
      forecastSum += c?.forecast ?? 0;
      gross.reported += c?.gross.reported ?? 0;
      gross.planned += c?.gross.planned ?? 0;
      gross.forecast += c?.gross.forecast ?? 0;
      return c?.periods ?? [];
    });
    const last = single ? periods[periods.length - 1] : undefined;
    const active = last && (last.reported > 0 || last.planned > 0) ? last : undefined;
    // אחוז המס בתצוגה — של התקופה האחרונה, או התנאים הנוכחיים כשאין תקופה.
    const tax = periods.length ? periods[periods.length - 1].taxPercent : taxPercentOf(w);
    return { workplace: w, color: series[i].color, reported, planned, forecast: forecastSum, gross, tax, periods, last: active };
  });
  const sumOf = (list: typeof rowsAll) => ({
    reported: list.reduce((a, r) => a + r.reported, 0),
    planned: list.reduce((a, r) => a + r.planned, 0),
    forecast: list.reduce((a, r) => a + r.forecast, 0),
    gross: {
      reported: list.reduce((a, r) => a + r.gross.reported, 0),
      planned: list.reduce((a, r) => a + r.gross.planned, 0),
      forecast: list.reduce((a, r) => a + r.gross.forecast, 0),
    },
  });
  const totalAll = sumOf(rowsAll);
  /** פירוט המפגשים לפי קורס בתקופות שבתצוגה — עיגולים; לחיצה מנווטת למפגש. */
  const sessionsOf = (row: (typeof rowsAll)[number]) => {
    if (row.periods.length === 0) return null;
    const start = row.periods.reduce((m, p) => (p.period.start < m ? p.period.start : m), row.periods[0].period.start);
    const end = row.periods.reduce((m, p) => (p.period.end > m ? p.period.end : m), row.periods[0].period.end);
    const own = data.courses.filter((c) => c.workplaceId === row.workplace.id);
    // רמת הקיבוץ המשותפת: כל המקום יחד / לפי קורס / לפי קורס ויום (lib/courseGrouping.ts).
    const groups = groupCoursesForDisplay(own, grouping)
      .map((g) => ({
        ...g,
        dots: g.courses
          .flatMap((c) => sessionDots(c, start, end, data.reports).map((d) => ({ ...d, courseId: c.id })))
          .sort((a, b) => a.date.localeCompare(b.date)),
      }))
      .filter((g) => g.dots.length > 0);
    if (groups.length === 0) return null;
    const canToggle = own.length > 1;
    // עיגול אחד ליום כשבאותה קבוצה יש כמה מפגשים באותו יום (בעיקר בקיבוץ לפי מקום עבודה).
    const merged = groups.some((g) => new Set(g.dots.map((d) => d.date)).size < g.dots.length);
    return (
      <View style={styles.sessions}>
        {canToggle ? <GroupLevelPicker /> : null}
        {groups.map((g) => (
          <View key={g.key} style={styles.sessionGroup}>
            {g.label ? (
              // שם הקורס — קישור לקורס, בדפוס הקבוע של קישור לרשומה קשורה (‹)
              <Pressable
                onPress={() => router.push({ pathname: '/course-form', params: { id: g.courses[0].id, view: '1' } })}
                accessibilityRole="link"
                style={({ pressed }) => [styles.courseLink, pressed && { opacity: 0.6 }]}
              >
                <Text style={styles.sessionCourse}>{g.label}</Text>
                <EnterChevron size={18} color={colors.brand} />
              </Pressable>
            ) : null}
            <SessionDotsByMonth
              dots={g.dots}
              mergeDays={merged}
              // יום עם כמה מפגשים → היומן על אותו יום, מסונן למקום.
              onPressDay={(date) =>
                router.push({ pathname: '/reports', params: { tab: 'plan', day: date, wp: row.workplace.id } })
              }
              onPress={(d) =>
                d.reportId
                  ? router.push({ pathname: '/report-view', params: { id: d.reportId } })
                  : d.state === 'open'
                    ? router.push({ pathname: '/report', params: { course: d.courseId, date: d.date } })
                    : router.push({ pathname: '/course-form', params: { id: d.courseId, view: '1' } })
              }
            />
          </View>
        ))}
        {/* מקרא — רק הסוגים שמופיעים בקבוצות המוצגות */}
        <SessionDotsLegend days={merged} groups={groups.map((g) => g.dots)} />
      </View>
    );
  };
  // לפי א״ב בשתי התצוגות — לא לפי סכום או מועד, כדי שהחלפת נטו / ברוטו או תצוגה לא תזיז שורות.
  const rows = workplaceOrder(
    rowsAll.filter((r) => r.reported > 0 || r.planned > 0),
  );
  const scaleRows = Math.max(0, ...rows.map((r) => r.reported)) * HEADROOM || Math.max(1, ...rows.map((r) => r.planned));
  const pctTotal = realization(totalAll.reported, totalAll.planned);
  const chipTone = (st: PeriodStatus) =>
    st === 'paid'
      ? { bg: colors.brandLight, fg: colors.brandDark }
      : st === 'sent'
        ? { bg: colors.brandLight, fg: colors.brand }
        : st === 'closed' || st === 'open'
          ? { bg: colors.background, fg: colors.warning }
          : { bg: colors.background, fg: colors.textMuted };
  /** תגית מצב הדוח ומועד התשלום — גם באריח הסגור. */
  const statusOf = (row: (typeof rowsAll)[number]) => {
    if (!row.last) return null;
    const p = row.last;
    const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
    const payment =
      p.status === 'paid' ? (p.paidAt ? `התקבל ${ddmm(p.paidAt)}` : undefined) : `מועד תשלום ${ddmm(p.expected)}`;
    return { label: STATUS_LABEL[p.status], ...chipTone(p.status), payment };
  };
  /** שורות הפירוט — כל שורה מחלקים, ושבירת שורה רק בין החלקים (components/InfoLine.tsx). */
  const detailsOf = (row: (typeof rowsAll)[number]) => {
    const out: { parts: string[]; tone?: 'warn' | 'muted' }[] = [];
    if (row.last) {
      if (mode === 'pay') out.push({ parts: [`עבור ${monthName(periodMonthKey(row.last.period))}`] });
      out.push({
        parts: [
          `יום אחרון לדיווח שכר ${shortDate(row.last.period.end)}`,
          `מועד תשלום ${shortDate(row.last.expected)} · ${paymentTermsLabel(row.workplace)}`,
        ],
      });
      if (row.last.late)
        out.push({ parts: ['הדוח לא נשלח עד היום האחרון — התשלום נדחה בחודש'], tone: 'warn' });
    } else if (!single) {
      out.push({ parts: [`סיכום ${listTitle}`, 'לחיצה על חודש בגרף מציגה את מועד התשלום'] });
    }
    if (row.workplace.paymentType === 'monthly') out.push({ parts: ['משכורת חודשית קבועה'] });
    // הסכומים באריח — נטו או ברוטו (לפי הבחירה בכותרת הרשימה), ואחוז המס של המקום.
    // המס יורד מהשכר בלבד, לא מהנסיעות.
    if (row.tax > 0) {
      // האחוז בבידוד משמאל לימין — אחרת ליד סוגריים / סוף שורה הוא מוצג "%25"
      const pct = `\u2066${row.tax}%\u2069`;
      out.push({
        parts:
          amountMode === 'net'
            ? [`הסכומים נטו — אחרי מס ${pct} מהשכר`, `ברוטו ${money(row.gross.reported)}`]
            : [`הסכומים ברוטו — לפני מס ${pct} מהשכר`],
      });
    } else {
      out.push({ parts: ['ללא ניכוי מס במקור', 'נטו וברוטו זהים'] });
    }
    // נקודת פתיחה מדו"ח שכר קודם — כלולה ב"דווח" כדיווח רגיל, ומסומנת שהוזנה ידנית.
    for (const p of row.periods) {
      if (p.opening) out.push({ parts: [openingLabel(p.opening, basisFor(row.workplace, basis))], tone: 'muted' });
    }
    // סכומים לתשלום מלפני נקודת הפתיחה (lib/openingDues.ts) ששייכים לחודשים שבתצוגה — "לפי חודש
    // עבודה" לפי חודש העבודה שלהם, "לפי מועד תשלום" לפי המועד (`dueMonthKey`), כמו בגרף.
    const todayIso = todayISO();
    const viewKeys = new Set(inView.map((m) => m.key));
    for (const d of openingDues) {
      if (d.workplaceId !== row.workplace.id || !viewKeys.has(dueMonthKey(d, mode))) continue;
      const late = !d.paidAt && d.expected < todayIso;
      out.push({
        parts: [
          `סכום מלפני נקודת הפתיחה${d.note ? ` (${d.note})` : ''}: ${money(d.amount)}`,
          ...(mode === 'pay' ? [`עבור ${monthName(dueMonthKey(d, 'work'))}`] : []),
          d.paidAt
            ? `התקבל ${shortDate(d.paidAt)}`
            : late
              ? `מועד התשלום ${shortDate(d.expected)} עבר · טרם סומן`
              : `צפוי ${shortDate(d.expected)}`,
        ],
        tone: late ? 'warn' : 'muted',
      });
    }
    return out;
  };
  const filtered = selMonth != null;
  const maxWeekday = Math.max(...view.weekdays.map((w) => w.avgAcademicHours), 1);
  const r = view.rounding;
  const roundingTotal = r.exact + r.withLeftover || 1;
  // מעבר עמוד (בלשונית או בכפתור שבתחתית) — העמוד החדש נפתח מראשו.
  const goPage = (p: 0 | 1) => {
    setPageDir(p > page ? 1 : -1);
    setPage(p);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  /** בורר "לפי חודש עבודה / לפי מועד תשלום" — בזרימה, ומוצמד בראש המסך כשנגלל מעליו. */
  const modeChips = (
    <View style={styles.modeRow}>
      {(
        [
          ['work', 'לפי חודש עבודה'],
          ['pay', 'לפי מועד תשלום'],
        ] as [ForecastMode, string][]
      ).map(([value, label]) => (
        <Pressable
          key={value}
          onPress={() => setMode(value)}
          accessibilityRole="button"
          accessibilityState={{ selected: mode === value }}
          style={[styles.modeChip, mode === value && styles.modeChipOn]}
        >
          <Text style={[styles.modeText, mode === value && styles.modeTextOn]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );

  return (
    <Screen
      scrollRef={scrollRef}
      overlay={modePinned && page === 0 ? <View style={styles.modePinned}>{modeChips}</View> : undefined}
      onScroll={(e) => {
        // מוצמד מהרגע שהבורר מתחיל להיעלם מתחת לראש המסך (מיקומו = מיקום העמוד + מיקומו בעמוד).
        const pin = modeTop.current != null && e.nativeEvent.contentOffset.y > pageTop.current + modeTop.current;
        if (pin !== modePinned) setModePinned(pin);
      }}
    >
      {ANALYSIS_PAGE ? (
      <View style={styles.pager} accessibilityRole="tablist">
        {(['צפי ותשלומים', 'סיכום וניתוח'] as const).map((label, i) => (
          <Pressable
            key={label}
            onPress={() => goPage(i as 0 | 1)}
            accessibilityRole="tab"
            accessibilityState={{ selected: page === i }}
            style={[styles.pageTab, page === i && styles.pageTabOn]}
          >
            <Text style={[styles.pageTabText, page === i && styles.pageTabTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      ) : null}

      <Animated.View style={[styles.page, pageFlash]} onLayout={(e) => (pageTop.current = e.nativeEvent.layout.y)}>
      {page === 0 ? (
        <>
      <View
        onLayout={(e) => (modeTop.current = e.nativeEvent.layout.y)}
        style={modePinned ? styles.modeHidden : undefined}
      >
        {modeChips}
      </View>

      {forecast ? (
        <ForecastChart
          res={res}
          onResChange={(v) => {
            setRes(v);
            setSelMonth(null);
          }}
          title={chartView.title}
          subtitle={chartView.sub}
          dir={navDir}
          onPrev={() => shift(-1)}
          onNext={() => shift(1)}
          months={forecast}
          series={shown}
          selectedMonth={selMonth}
          onPickMonth={(m) => setSelMonth((cur) => (cur === m.key ? null : m.key))}
          currentKey={todayISO().slice(0, 7)}
          emptyLink={emptyLink}
          onClearFilter={filtered ? clearFilter : undefined}
          onToday={!atNow || res !== 'month' ? goToday : undefined}
        />
      ) : null}


      <Animated.View style={[styles.periodHead, listFlash]}>
        <View style={styles.periodHeadText}>
          <Text style={styles.periodTitle}>{listTitle}</Text>
          <Text style={styles.periodSub}>
            {mode === 'pay' ? 'לפי מועד התשלום הצפוי' : 'לפי חודש העבודה'} · {amountMode === 'net' ? 'נטו אחרי מס' : 'ברוטו לפני מס'}
          </Text>
        </View>
        <AmountModeToggle />
      </Animated.View>

      <View style={styles.totalsBox}>
        {(() => {
          const t = totalAll;
          const L = AMOUNT_MODE_LABEL[amountMode];
          return (
            <>
              <View style={styles.totalsRow}>
                <View>
                  <Text style={styles.totalLabel}>דווח · {L}</Text>
                  <Text style={styles.totalValue}>{money(t.reported)}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.totalLabel}>פוטנציאל · {L}</Text>
                  <Text style={[styles.totalValue, styles.totalPlanned]}>{money(t.planned)}</Text>
                </View>
              </View>
              {/* מימוש מימין, ומשמאל — צפי התשלום (מה שדווח + המפגשים הבאים, בלי מה שבוטל) */}
              <View style={styles.pctRow}>
                <Text style={styles.totalPct}>
                  {pctTotal == null
                    ? 'אין תכנון קורסים לתקופה'
                    : pctTotal > 100
                      ? `${pctTotal}% — הדיווח עולה על התכנון`
                      : `מימוש ${pctTotal}% מהפוטנציאל`}
                </Text>
                {t.forecast > 0 || t.reported > 0 ? (
                  <Text style={styles.totalForecast}>
                    צפי תשלום {L} {money(t.forecast)}
                  </Text>
                ) : null}
              </View>
            </>
          );
        })()}
      </View>

      {rows.map((row) => (
        <WorkplaceTile
          key={row.workplace.id}
          name={row.workplace.name}
          color={row.color}
          reported={row.reported}
          planned={row.planned}
          forecast={row.forecast}
          sessions={open.has(row.workplace.id) ? sessionsOf(row) : null}
          scale={scaleRows}
          expanded={open.has(row.workplace.id)}
          onToggle={() =>
            setOpen((cur) => {
              const next = new Set(cur);
              if (next.has(row.workplace.id)) next.delete(row.workplace.id);
              else next.add(row.workplace.id);
              return next;
            })
          }
          status={statusOf(row)}
          details={detailsOf(row)}
          onOpen={() => router.push({ pathname: '/workplace', params: { id: row.workplace.id } })}
        />
      ))}
      {rows.length === 0 ? <Text style={styles.periodSub}>אין מקומות עבודה עם נתונים בתקופה.</Text> : null}

      {paymentLevels ? (
        <PaymentLedger
          // תצוגה אחרת בגרף — הפירוט חוזר לתקופה שבתצוגה.
          key={`${res}|${anchor.year}-${anchor.month0}|${selMonth}|${mode}`}
          levels={paymentLevels}
          today={todayISO()}
        />
      ) : null}

      {ANALYSIS_PAGE ? <Button label="סיכום וניתוח ←" variant="secondary" onPress={() => goPage(1)} /> : null}
        </>
      ) : (
        <>
      <Text style={styles.sectionTitle}>סיכום לפי תקופת שכר</Text>

      <SegmentedControl<PeriodChoice>
        options={[
          { value: 'current', label: 'חודש נוכחי' },
          { value: 'previous', label: 'חודש קודם' },
        ]}
        value={which}
        onChange={setWhich}
      />
      <Text style={styles.periodSub}>לכל מקום עבודה לפי יום התשלום שלו</Text>

      <TileGrid>
        <StatTile
          onPress={() => openReports({ when: which })}
          accent
          label={which === 'current' ? 'סכום עד כה' : 'סכום החודש'}
          value={money(totals.pay)}
          sub={`כולל ${data.workplaces.filter((w) => w.paymentType === 'monthly').length} משכורות חודשיות קבועות`}
        />
        <StatTile
          label="שעות אקדמיות"
          value={hoursText(academicHours(totals.netMinutes))}
          sub={`${hoursText(regularHours(totals.netMinutes))} שעות רגילות`}
        />
        <StatTile
          label="ימי עבודה"
          value={String(view.uniqueDays)}
          sub={`${totals.reports} דיווחים · ${hoursText(regularHours(totals.breakMinutes))} שע׳ הפסקות`}
        />
        <StatTile label="נסיעות" value={money(totals.travel)} sub="תחבורה ציבורית בלבד" />
        <StatTile
          onPress={() => router.push('/settings')}
          label="דקות מצטברות"
          value={String(accumulated.minutes)}
          sub={`בכל הסמינרים · ${data.redeemable} שע׳ זמינות לפדיון · ${accumulated.redeemedHours} נפדו`}
        />
        <StatTile
          label="ממוצע ליום עבודה"
          value={view.uniqueDays ? money(totals.pay / view.uniqueDays) : '—'}
          sub={
            view.uniqueDays
              ? `${hoursText(academicHours(totals.netMinutes) / view.uniqueDays)} שע׳ אקדמיות ליום`
              : undefined
          }
        />
      </TileGrid>

      <Panel title="פילוח לפי מקום עבודה" subtitle={`חלק מסך השכר · ${TREND_MONTHS} החודשים האחרונים`}>
        {view.shares.map((s) => (
          <ShareRow
            key={s.workplace.id}
            onPress={() =>
              openReports({ wp: s.workplace.id, from: `${view.firstMonth}-01`, to: todayISO() })
            }
            label={s.workplace.name}
            color={workplaceColor(colors, s.workplace)}
            value={`${money(s.totals.pay)} · ${Math.round(s.share * 100)}%`}
            fraction={s.share / (view.shares[0]?.share || 1)}
            sub={`${s.totals.days} ימים · ${hoursText(academicHours(s.totals.netMinutes))} שע׳ אקדמיות${
              s.totals.carriedMinutes > 0 ? ` · ${s.totals.carriedMinutes} דק׳ למצטברות` : ''
            }${
              s.workplace.paymentType === 'monthly' ? ' · משכורת חודשית' : ` · ${s.workplace.rate} ₪ לשעה`
            }`}
          />
        ))}
      </Panel>

      <Panel title="שבוע עבודה טיפוסי" subtitle="ממוצע שעות אקדמיות ביום עבודה, לפי יום בשבוע">
        {view.weekdays.map((w) => (
          <ShareRow
            key={w.weekday}
            label={`יום ${w.label}`}
            value={`${hoursText(w.avgAcademicHours)} שע׳`}
            fraction={w.avgAcademicHours / maxWeekday}
            sub={`${w.days} ימים שדווחו`}
          />
        ))}
      </Panel>

      <Panel
        title="עיגול שעות"
        subtitle="מה קרה לדקות שאינן משלימות שעה אקדמית (45 דק׳) בכל דיווח"
      >
        <TileGrid>
          <StatTile label="דיווחים עגולים" value={String(r.exact)} sub="שעות אקדמיות שלמות בדיוק" />
          <StatTile label="עם דקות עודפות" value={String(r.withLeftover)} sub={`${Math.round((r.withLeftover / roundingTotal) * 100)}% מהדיווחים`} />
          <StatTile label="הועברו למונה" value={String(r.carried)} sub={`${r.carriedMinutes} דק׳ ≈ ${hoursText(academicHours(r.carriedMinutes))} שע׳ אקד׳`} />
          <StatTile label="נכללו בדיווח" value={String(r.included)} sub="שולמו כחלק משעה" />
        </TileGrid>
        <ShareRow
          label="שיעור הדקות שהועברו למונה"
          value={`${Math.round((r.carried / (r.withLeftover || 1)) * 100)}%`}
          fraction={r.carried / (r.withLeftover || 1)}
        />
        <Button label="למונה הדקות המצטברות" variant="secondary" onPress={() => router.push('/settings')} />
      </Panel>
      <Button label="→ צפי ותשלומים" variant="secondary" onPress={() => goPage(0)} />
        </>
      )}
      </Animated.View>
    </Screen>
  );
}

const makeStyles = (colors: AppColors) =>
  StyleSheet.create({
    modeRow: { flexDirection: 'row', justifyContent: 'center', gap: spacing.sm },
    // הבורר בזרימה כשהעותק המוצמד מוצג — שקוף ושומר מקום, כדי שהתוכן לא יקפוץ.
    modeHidden: { opacity: 0 },
    modePinned: {
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.lg,
      backgroundColor: colors.background,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      ...cardShadow,
    },
    modeChip: {
      minHeight: 36,
      paddingHorizontal: 14,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      justifyContent: 'center',
    },
    modeChipOn: { backgroundColor: colors.brandDark, borderColor: colors.brandDark },
    modeText: { fontSize: 14, fontWeight: '600', color: colors.text },
    modeTextOn: { color: colors.textOnBrand },
    periodHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
    periodHeadText: { flex: 1, gap: 2 },
    periodTitle: { fontSize: 18, fontWeight: '800', color: colors.text, textAlign: TEXT_RIGHT },
    periodSub: { fontSize: 13, color: colors.textMuted, textAlign: TEXT_RIGHT },
    link: { fontSize: 14, fontWeight: '700', color: colors.brand },
    pager: {
      flexDirection: 'row',
      padding: 4,
      gap: 4,
      borderRadius: 18,
      backgroundColor: colors.border,
    },
    pageTab: { flex: 1, minHeight: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
    pageTabOn: { backgroundColor: colors.surface, ...cardShadow },
    pageTabText: { fontSize: 15, color: colors.textMuted },
    pageTabTextOn: { fontWeight: '700', color: colors.text },
    page: { gap: spacing.md },
    // סיכום התקופה — כרטיס כהה, כמו "סכום החודש" בעיצוב.
    totalsBox: {
      backgroundColor: colors.brandDark,
      borderRadius: 28,
      paddingVertical: 18,
      paddingHorizontal: 20,
      gap: spacing.sm,
    },
    totalsRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    totalPct: { fontSize: 13, fontWeight: '700', color: colors.surface, textAlign: TEXT_RIGHT },
    totalLabel: { fontSize: 13, color: colors.border, textAlign: TEXT_RIGHT },
    totalValue: { fontSize: 30, lineHeight: 36, fontWeight: '700', letterSpacing: -0.8, color: colors.surface, textAlign: TEXT_RIGHT },
    totalPlanned: { fontSize: 22, lineHeight: 36, color: colors.border },
    pctRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: spacing.sm },
    totalForecast: { fontSize: 13, fontWeight: '700', color: colors.surface },
    sessions: { gap: spacing.sm, paddingBottom: 4 },
    sessionGroup: { gap: 4 },
    sessionCourse: { flexShrink: 1, fontSize: 13, fontWeight: '700', color: colors.brand, textAlign: TEXT_RIGHT },
    courseLink: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 2, minHeight: 32 },
    wpCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      padding: 14,
      borderRadius: 16,
      backgroundColor: colors.surface,
      ...cardShadow,
    },
    wpFaded: { opacity: 0.55 },
    wpMain: { flex: 1, gap: 6 },
    wpHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    dot: { width: 12, height: 12, borderRadius: 6 },
    wpName: { flex: 1, fontSize: 16, fontWeight: '700', color: colors.text, textAlign: TEXT_RIGHT },
    chip: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10 },
    chipText: { fontSize: 12, fontWeight: '700' },
    wpAmounts: { fontSize: 14, color: colors.text, textAlign: TEXT_RIGHT },
    bold: { fontWeight: '800' },
    muted: { color: colors.textMuted },
    wpMeta: { fontSize: 13, color: colors.textMuted, textAlign: TEXT_RIGHT },
    drill: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.brandLight,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sectionTitle: {
      marginTop: spacing.lg,
      fontSize: 18,
      fontWeight: '800',
      color: colors.text,
      textAlign: TEXT_RIGHT,
    },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    intro: {
      gap: spacing.xs,
    },
    title: {
      fontSize: 22,
      fontWeight: '800',
      color: colors.text,
      textAlign: TEXT_RIGHT,
    },
    subtitle: {
      fontSize: 13,
      lineHeight: 20,
      color: colors.textMuted,
      textAlign: TEXT_RIGHT,
    },
    empty: {
      gap: spacing.md,
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      padding: spacing.lg,
      ...cardShadow,
    },
    emptyText: {
      fontSize: 14,
      lineHeight: 21,
      color: colors.textMuted,
      textAlign: TEXT_RIGHT,
    },
    pressed: {
      opacity: 0.7,
    },
    payRow: {
      gap: 4,
      paddingBottom: spacing.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    payHead: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: spacing.sm,
    },
    payName: {
      flex: 1,
      fontSize: 14,
      fontWeight: '700',
      color: colors.text,
      textAlign: TEXT_RIGHT,
    },
    payAmount: {
      fontSize: 15,
      fontWeight: '800',
      color: colors.brandDark,
    },
    payMeta: {
      fontSize: 12,
      color: colors.textMuted,
      textAlign: TEXT_RIGHT,
    },
  });
