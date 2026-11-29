/**
 * פירוט מקום עבודה (צלילה מלוח הבקרה): התשלום הבא, החודש הנוכחי מול
 * התכנון, תנאים כלליים (תעריף, מס, סוג תשלום, שוטף +), קורסים פעילים,
 * ודוחות השכר האחרונים — כל אחד עם שלבי דיווח → שליחה → תשלום ועם רשימת
 * הדיווחים (ומפגשים שעוד לא דווחו).
 */
import { useState } from 'react';
import { VacationsCard } from '../components/Vacations';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Text } from '../components/Text';
import { Button } from '../components/Button';
import { money } from '../components/ForecastChart';
import { Icon } from '../components/Icon';
import { Pressable } from '../components/Pressable';
import { Screen } from '../components/Screen';
import { useToast } from '../components/Toast';
import { academicOf, loadReports, type WorkReport } from '../lib/reports';
import { courseReported, courseScheduleLabel, courseStatus, COURSE_STATUS_LABELS, lastSessionDate, reportsOfCourse, type CourseStatus, loadCourses, occurrences, timeRange, type Course } from '../lib/courses';
import { isoDate, monthName, periodMonthKey, shortDate } from '../lib/dashboard';
import { hebrewRange } from '../lib/hebrewDate';
import { unbreakable } from '../components/DateText';
import { EnterChevron } from '../components/Chevrons';
import { FoldSection } from '../components/FoldSection';
import { WorkplaceOpening } from '../components/WorkplaceOpening';
import { SegmentedControl } from '../components/SegmentedControl';
import { useShowHebrewDates } from '../lib/hebrewDatePref';
import { courseAmounts, recentForecasts, STATUS_LABEL, type PeriodForecast } from '../lib/forecast';
import { reportPay } from '../lib/pay';
import { basisFor, usePayBasis } from '../lib/payBasis';
import { loadOpenings } from '../lib/openingBalance';
import { loadOpeningDues } from '../lib/openingDues';
import { loadPayrollStatus, type StatusMap } from '../lib/payroll';
import { parseTime } from '../lib/time';
import { ARRIVAL_MODE_LABELS, deadlineLabel, isArchived, loadWorkplaces, setWorkplaceArchived, paymentTermsLabel, taxPercentOf, taxStatus, workplaceAt, type Workplace } from '../lib/workplaces';
import { AmountModeToggle } from '../components/AmountModeToggle';
import { AMOUNT_MODE_LABEL, useAmountMode } from '../lib/amountMode';
import { useTheme } from '../theme/ThemeContext';
import { useThemedStyles } from '../theme/useThemedStyles';
import { cardShadow, radius, spacing, type AppColors } from '../theme/colors';
import { TEXT_RIGHT } from '../theme/align';
import { workplaceColor } from '../theme/workplaceColors';
import { beforeTracking } from '../lib/trackingStart';
import { useScreenData } from '../components/useScreenData';
import { LoadingScreen } from '../components/LoadingScreen';
import { useAccess } from '../components/Access';

const WEEKDAY_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];

type Loaded = { workplace: Workplace; reports: WorkReport[]; courses: Course[]; statuses: StatusMap };

type StepState = 'done' | 'now' | 'todo';

export default function WorkplaceDetailScreen() {
  const router = useRouter();
  const { canEdit } = useAccess();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const amountMode = useAmountMode();
  const { basis } = usePayBasis();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [data, setData] = useState<Loaded | null | undefined>(undefined);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [courseTab, setCourseTab] = useState<CourseStatus | null>(null);
  const { showToast } = useToast();
  const showHeb = useShowHebrewDates();

  const { reload } = useScreenData(
    () => Promise.all([loadWorkplaces(), loadReports(), loadCourses(), loadPayrollStatus(), loadOpenings(), loadOpeningDues()]),
    [id],
    ([list, reports, courses, statuses]) => {
      const workplace = list.find((w) => w.id === id);
      setData(
        workplace
          ? {
              workplace,
              reports: reports.filter((r) => r.workplaceId === workplace.id),
              courses: courses.filter((c) => c.workplaceId === workplace.id),
              statuses,
            }
          : null,
      );
    },
  );

  if (data === undefined) {
    return <LoadingScreen />;
  }
  if (data === null) {
    // מקום עבודה שנמחק או הועבר לאשפה — לא משאירים מסך ריק, חוזרים לרשימה.
    return <Redirect href="/workplaces" />;
  }

  const { workplace: w, reports, courses, statuses } = data;
  const now = new Date();
  const today = isoDate(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const forecasts = recentForecasts(w, 12, reports, courses, statuses, basis, now).filter(
    (f, i) => i === 0 || f.reported > 0 || f.planned > 0,
  );
  const current = forecasts[0];
  const tax = taxPercentOf(w);
  const taxYear = String(new Date().getFullYear());

  // התשלום הבא: הדוח הישן ביותר שנסגר ועוד לא שולם; אחרת — התקופה הנוכחית.
  const unpaid = forecasts
    .filter((f) => (f.status === 'closed' || f.status === 'sent') && f.reported > 0)
    .sort((a, b) => a.period.start.localeCompare(b.period.start));
  const next = unpaid[0] ?? current;
  const lastClosed = forecasts.find((f) => f.status !== 'open' && f.status !== 'planned' && f.reportCount > 0);

  // מפגשים שהתקיימו (עד עכשיו) ולא דווחו — לפי תקופה.
  const missingIn = (f: PeriodForecast) =>
    courses
      .flatMap((c) =>
        occurrences(c, f.period.start, f.period.end < today ? f.period.end : today)
          .filter((d) => d < today || (parseTime(c.end) ?? 0) <= nowMin)
          .filter((d) => !beforeTracking(d) && !courseReported(c, d, reports))
          .map((date) => ({ course: c, date })),
      )
      .sort((a, b) => b.date.localeCompare(a.date));

  // קורסים לפי מצב (פעיל · מתוכנן · הסתיים), כל קבוצה לפי תאריך ההתחלה — מהישן לחדש.
  const byStart = [...courses].sort(
    (a, b) => a.from.localeCompare(b.from) || a.weekday - b.weekday || a.start.localeCompare(b.start),
  );
  const coursesOf = (st: CourseStatus) => byStart.filter((c) => courseStatus(c, today) === st);
  const groups: Record<CourseStatus, Course[]> = {
    active: coursesOf('active'),
    planned: coursesOf('planned'),
    ended: coursesOf('ended'),
  };
  const tab: CourseStatus = courseTab ?? (groups.active.length || (!groups.planned.length && !groups.ended.length) ? 'active' : groups.planned.length ? 'planned' : 'ended');
  const archived = isArchived(w);

  async function toggleArchive() {
    await setWorkplaceArchived(w.id, !archived);
    showToast(archived ? 'מקום העבודה הוחזר לפעילים' : 'מקום העבודה הועבר לארכיון');
    reload();
  }

  // כל התקופות מקופלות כברירת מחדל.
  const isOpen = (key: string, current: boolean) => open[key] ?? current;

  // תמיד מוצגים החודש הנוכחי והקודם, וגם כל חודש שעוד לא שולם; השאר — ב"דיווחים קודמים".
  const isUnpaid = (f: PeriodForecast) => !f.paidAt && f.reported > 0 && f.status !== 'open';
  const recentPeriods = forecasts.filter((f, i) => i < 2 || isUnpaid(f));
  const olderPeriods = forecasts.filter((f, i) => !(i < 2 || isUnpaid(f)));

  const renderPeriod = (f: PeriodForecast) => {
        const key = f.period.start;
        const missing = missingIn(f);
        const expanded = isOpen(key, false);
        const reportStep: StepState =
          f.status === 'open' || missing.length > 0 ? 'now' : f.status === 'planned' ? 'todo' : 'done';
        const sendStep: StepState = f.sentAt ? 'done' : f.status === 'closed' ? 'now' : 'todo';
        const payStep: StepState = f.paidAt ? 'done' : f.status === 'sent' ? 'now' : 'todo';
        const list = reports
          .filter((r) => r.date >= f.period.start && r.date <= f.period.end)
          .sort((a, b) => b.date.localeCompare(a.date) || b.start.localeCompare(a.start));
        return (
          <View key={key} style={styles.payroll}>
            <Pressable
              onPress={() => setOpen((o) => ({ ...o, [key]: !expanded }))}
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              style={styles.payrollHead}
            >
              <View style={styles.payrollTitleRow}>
                <Text style={styles.payrollTitle}>
                  {monthName(periodMonthKey(f.period))} · {STATUS_LABEL[f.status]}
                </Text>
                <Text style={styles.payrollAmount}>
                  {f.status === 'open' && f.planned > 0
                    ? `${money(f.reportedNet)} מתוך ${money(f.plannedNet)} נטו`
                    : `${money(f.reportedNet)} נטו`}
                </Text>
                <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={20} color={colors.textMuted} />
              </View>
              <View style={styles.steps}>
                <Step
                  label="דיווח"
                  detail={`${f.reportCount} דיווחים${f.opening ? ' + נקודת פתיחה (הוזן ידנית)' : ''}${missing.length ? ` · ${missing.length} חסרים` : ''}`}
                  state={reportStep}
                />
                <Step
                  label="שליחה"
                  detail={f.sentAt ? `נשלח ${shortDate(isoDate(new Date(f.sentAt)))}` : f.status === 'closed' ? 'ממתין' : `אחרי ${shortDate(f.period.end)}`}
                  state={sendStep}
                />
                <Step
                  label="תשלום"
                  detail={f.paidAt ? `שולם ${shortDate(f.paidAt)}` : `צפי ${shortDate(f.expected)}`}
                  state={payStep}
                />
              </View>
            </Pressable>

            {expanded ? (
              <View style={styles.payrollBody}>
                {missing.map((m) => (
                  <Pressable
                    key={`${m.course.id}@${m.date}`}
                    onPress={() =>
                      router.push({ pathname: '/report', params: { course: m.course.id, date: m.date } })
                    }
                    style={({ pressed }) => [styles.reportRow, pressed && styles.pressed]}
                  >
                    <DayBox date={m.date} />
                    <View style={styles.reportTexts}>
                      <Text style={styles.reportCourse} numberOfLines={1}>
                        {m.course.name}
                      </Text>
                      <Text style={styles.muted}>{timeRange(m.course.start, m.course.end)} · לחיצה לדיווח</Text>
                    </View>
                    <Chip text="חסר" bg={colors.background} fg={colors.warning} />
                  </Pressable>
                ))}
                {list.map((r) => {
                  const ac = academicOf(r);
                  const pay = reportPay(r, w, basis);
                  const status = f.paidAt ? 'שולם' : f.sentAt ? 'נשלח' : 'דווח';
                  return (
                    <Pressable
                      key={r.id}
                      onPress={() => router.push({ pathname: '/report-view', params: { id: r.id } })}
                      style={({ pressed }) => [styles.reportRow, pressed && styles.pressed]}
                    >
                      <DayBox date={r.date} />
                      <View style={styles.reportTexts}>
                        <Text style={styles.reportCourse} numberOfLines={1}>
                          {r.note || 'דיווח'}
                        </Text>
                        <Text style={styles.muted}>
                          {timeRange(r.start, r.end)}
                          {ac ? ` · ${Math.round(ac.decimalHours * 10) / 10} שע׳ אקד׳` : ''}
                          {r.carriedMinutes > 0 ? ` · ${r.carriedMinutes} דק׳ למצטברות` : ''}
                          {pay != null ? ` · ${money(pay * (1 - taxPercentOf(workplaceAt(w, r.date)) / 100))} נטו` : ''}
                        </Text>
                      </View>
                      <Chip
                        text={status}
                        bg={colors.brandLight}
                        fg={status === 'שולם' ? colors.brandDark : colors.brand}
                      />
                    </Pressable>
                  );
                })}
                {list.length === 0 && missing.length === 0 ? (
                  <Text style={[styles.muted, { paddingVertical: spacing.sm }]}>אין דיווחים בתקופה.</Text>
                ) : null}
              </View>
            ) : null}
          </View>
        );
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: w.name }} />
      {archived ? (
        <View style={styles.archivedBanner}>
          <Icon name="archive-outline" size={20} color={colors.textMuted} />
          <Text style={styles.archivedText}>
            מקום העבודה בארכיון — לא מוצג בלו״ז, בתזכורות ובבחירה לדיווח חדש. הדיווחים והתשלומים נשמרים.
          </Text>
        </View>
      ) : null}

      <View style={[styles.hero, { borderStartWidth: 8, borderStartColor: workplaceColor(colors, w) }]}>
        <Text style={styles.heroLabel}>{next === current ? 'התקופה הנוכחית' : 'התשלום הבא'}</Text>
        <View style={styles.heroAmountRow}>
          <Text style={styles.heroAmount}>{money(amountMode === 'net' ? next.reportedNet : next.reported)}</Text>
          <Text style={styles.heroSub}>{AMOUNT_MODE_LABEL[amountMode]}</Text>
          <View style={styles.heroToggle}>
            <AmountModeToggle />
          </View>
        </View>
        <Text style={styles.heroLine}>
          עבור {monthName(periodMonthKey(next.period))} · צפי {shortDate(next.expected)} ({paymentTermsLabel(w)})
        </Text>
        <View style={styles.heroTiles}>
          <View style={styles.heroTile}>
            <Text style={styles.heroTileLabel}>החודש — דווח</Text>
            <Text style={styles.heroTileValue}>{money(current.reportedNet)}</Text>
            <Text style={styles.heroTileLabel}>ברוטו {money(current.reported)}</Text>
          </View>
          <View style={styles.heroTile}>
            <Text style={styles.heroTileLabel}>החודש — צפי</Text>
            <Text style={styles.heroTileValue}>{money(current.forecastNet)}</Text>
            <Text style={styles.heroTileLabel}>ברוטו {money(current.forecast)}</Text>
          </View>
        </View>
      </View>

      <FoldSection
        title="תנאי שכר"
        summary={`${w.paymentType === 'monthly' ? `${money(w.rate)} לחודש` : `${money(w.rate)} לשעה ${basisFor(w, basis) === 'academic' ? 'אקדמית' : 'רגילה'}`} · ${paymentTermsLabel(w)} · ${tax > 0 ? `מס ${tax}%` : 'בלי ניכוי מס'}`}
      >
        <View style={styles.card}>
          <InfoRow
            label="מחיר שעה"
            value={
              w.paymentType === 'monthly'
                ? `${money(w.rate)} לחודש`
                : `${money(w.rate)} לשעה ${basisFor(w, basis) === 'academic' ? 'אקדמית' : 'רגילה'}`
            }
          />
          <InfoRow label="סוג תשלום" value={w.paymentType === 'monthly' ? 'חודשי' : 'שעתי'} />
          <InfoRow label="אחוז מס (ניכוי במקור)" value={tax > 0 ? `${tax}% — כל הסכומים מוצגים נטו, והברוטו לצדם` : 'לא הוגדר (0%) — נטו = ברוטו'} />
          <Pressable
            onPress={() => router.push({ pathname: '/tax', params: { wp: w.id } })}
            accessibilityRole="button"
            style={({ pressed }) => [styles.infoRow, pressed && { opacity: 0.7 }]}
          >
            <Text style={styles.infoLabel}>תיאום מס {taxYear}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={styles.infoValue}>{TAX_STATUS_TEXT[taxStatus(w, taxYear)]}</Text>
              <EnterChevron />
            </View>
          </Pressable>
          <InfoRow label="תנאי תשלום" value={paymentTermsLabel(w)} />
          <InfoRow label="יום אחרון לדיווח שכר" value={deadlineLabel(w)} />
          <InfoRow
            label="תקופת שכר"
            value={w.payday === 1 ? '1 עד סוף החודש' : `מה־${w.payday} בחודש\nעד ה־${w.payday - 1} בחודש הבא`}
          />
          <InfoRow label="אופן הגעה" value={ARRIVAL_MODE_LABELS[w.arrivalMode]} last={!w.address} />
          {w.address ? <InfoRow label="כתובת" value={w.address} last /> : null}
        </View>
      </FoldSection>

      <WorkplaceOpening w={w} courses={courses} />

      <Text style={styles.section}>קורסים</Text>
      <SegmentedControl<CourseStatus>
        options={(['active', 'planned', 'ended'] as CourseStatus[]).map((k) => ({
          value: k,
          label: `${COURSE_STATUS_LABELS[k]} (${groups[k].length})`,
        }))}
        value={tab}
        onChange={setCourseTab}
      />
      {groups[tab].length === 0 ? (
        <View style={[styles.card, styles.courseCard]}>
          <Text style={styles.muted}>
            {tab === 'active'
              ? 'אין קורסים פעילים. מוסיפים קורסים בעריכת מקום העבודה.'
              : tab === 'planned'
                ? 'אין קורסים מתוכננים.'
                : 'אין קורסים שהסתיימו.'}
          </Text>
        </View>
      ) : (
        groups[tab].map((c) => {
          let line: string;
          // נטו או ברוטו — לפי הבחירה בכפתור "נטו | ברוטו".
          const amt = (a: { net: number; gross: number; taxPercent: number }) =>
            `${money(amountMode === 'net' ? a.net : a.gross)} ${AMOUNT_MODE_LABEL[amountMode]}`;
          if (tab === 'active') {
            const count = occurrences(c, current.period.start, current.period.end).length;
            line = `החודש: ${count} מפגשים · ${amt(courseAmounts(w, [c], current.period, basis, false))} לפי תכנון`;
          } else {
            const whole = { start: c.from, end: lastSessionDate(c) };
            const count = occurrences(c, whole.start, whole.end).length;
            const expected = courseAmounts(w, [c], whole, basis, true);
            if (tab === 'planned') {
              line = `צפי: ${count} מפגשים · ${amt(expected)}`;
            } else {
              const mine = reportsOfCourse(c, reports);
              const actual = mine.reduce((n, r) => n + (reportPay(r, w, basis) ?? 0), 0);
              const actualNet = actual * (1 - expected.taxPercent / 100);
              line = `צפי ${amt(expected)} (${count} מפגשים) · בפועל ${amt({ net: actualNet, gross: actual, taxPercent: expected.taxPercent })} (${mine.length} דיווחים)`;
            }
          }
          const [fy, fm, fd] = c.from.split('-');
          const [ty, tm, td] = c.to.split('-');
          return (
            <Pressable
              key={c.id}
              onPress={() => router.push({ pathname: '/course-form', params: { id: c.id, view: '1' } })}
              style={({ pressed }) => [
                styles.card,
                styles.courseCard,
                styles.courseRow,
                tab === 'ended' && styles.endedCard,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.courseTexts}>
                <Text style={styles.courseName}>{c.name}</Text>
                <Text style={styles.muted}>
                  {courseScheduleLabel(c)} · {unbreakable(`\u2066${fd}/${fm}/${fy}–${td}/${tm}/${ty}\u2069`)}
                  {showHeb ? ` ${unbreakable(`(${hebrewRange(c.from, c.to)})`)}` : ''}
                </Text>
                <Text style={styles.small}>{line}</Text>
              </View>
              <EnterChevron />
            </Pressable>
          );
        })
      )}

      <FoldSection title="חופשות">
        <VacationsCard target={{ kind: 'workplace', id: w.id }} bare />
      </FoldSection>

      <FoldSection
        plain
        title="דוחות שכר ודיווחים אחרונים"
        summary={unpaid.length ? `${unpaid.length} ממתינים לתשלום` : undefined}
      >
        {recentPeriods.map(renderPeriod)}
        {olderPeriods.length ? (
          <FoldSection title="דיווחים קודמים" meta={String(olderPeriods.length)}>
            {olderPeriods.map(renderPeriod)}
          </FoldSection>
        ) : null}
      </FoldSection>

      <View style={styles.actions}>
        {lastClosed ? (
          <Button
            label={`דוח השכר של ${monthName(periodMonthKey(lastClosed.period))}`}
            variant="secondary"
            onPress={() =>
              router.push({ pathname: '/payroll-report', params: { wp: w.id, start: lastClosed.period.start } })
            }
          />
        ) : null}
        {/* צפייה בלבד (הרשאה או מצב שנבחר) — בלי עריכה ובלי ארכיון */}
        {canEdit ? (
          <>
            <Button
              label="עריכת מקום העבודה והקורסים"
              onPress={() => router.push({ pathname: '/workplace-form', params: { id: w.id } })}
            />
            <Button
              label={archived ? 'החזרה ממקומות לא פעילים' : 'העברה לארכיון'}
              variant="secondary"
              onPress={() => void toggleArchive()}
            />
          </>
        ) : null}
      </View>
    </Screen>
  );

  function InfoRow({ label, value, last }: { label: string; value: string; last?: boolean }) {
    return (
      <View style={[styles.infoRow, last && styles.infoRowLast]}>
        <Text style={styles.infoLabel}>{label}</Text>
        <Text style={styles.infoValue}>{value}</Text>
      </View>
    );
  }

  function Step({ label, detail, state }: { label: string; detail: string; state: StepState }) {
    const tone =
      state === 'done'
        ? { bg: colors.brandLight, fg: colors.brandDark, dot: colors.brand }
        : state === 'now'
          ? { bg: colors.background, fg: colors.warning, dot: colors.warning }
          : { bg: colors.background, fg: colors.textMuted, dot: colors.border };
    return (
      <View style={[styles.step, { backgroundColor: tone.bg }]}>
        <View style={[styles.stepDot, { backgroundColor: tone.dot }]} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.stepLabel, { color: tone.fg }]}>{label}</Text>
          <Text style={[styles.stepDetail, { color: tone.fg }]} numberOfLines={2}>
            {detail}
          </Text>
        </View>
      </View>
    );
  }

  function DayBox({ date }: { date: string }) {
    const [y, m, d] = date.split('-').map(Number);
    return (
      <View style={styles.dayBox}>
        <Text style={styles.dayNum}>{d}</Text>
        <Text style={styles.small}>{WEEKDAY_SHORT[new Date(y, m - 1, d).getDay()]}</Text>
      </View>
    );
  }

  function Chip({ text, bg, fg }: { text: string; bg: string; fg: string }) {
    return (
      <View style={[styles.chip, { backgroundColor: bg }]}>
        <Text style={[styles.chipText, { color: fg }]}>{text}</Text>
      </View>
    );
  }
}

const makeStyles = (colors: AppColors) =>
  StyleSheet.create({
    archivedBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      padding: spacing.md,
      borderRadius: radius.md,
      backgroundColor: colors.surface,
      ...cardShadow,
    },
    archivedText: { flex: 1, fontSize: 14, color: colors.textMuted, textAlign: TEXT_RIGHT },
    archiveCount: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    endedCard: { opacity: 0.75 },
    courseRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    courseTexts: { flex: 1, gap: 2 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    pressed: { opacity: 0.8 },
    muted: { fontSize: 13, color: colors.textMuted, textAlign: TEXT_RIGHT },
    small: { fontSize: 12, color: colors.textMuted, textAlign: TEXT_RIGHT },

    hero: { backgroundColor: colors.brand, borderRadius: 18, padding: spacing.md, gap: spacing.sm },
    heroLabel: { fontSize: 13, color: colors.textOnBrand, opacity: 0.9, textAlign: TEXT_RIGHT },
    heroAmountRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
    heroToggle: { marginStart: 'auto', alignSelf: 'center' },
    heroAmount: { fontSize: 28, fontWeight: '800', color: colors.textOnBrand },
    heroSub: { fontSize: 14, color: colors.textOnBrand, opacity: 0.9 },
    heroLine: { fontSize: 14, color: colors.textOnBrand, textAlign: TEXT_RIGHT },
    heroTiles: { flexDirection: 'row', gap: spacing.sm },
    heroTile: { flex: 1, backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: radius.md, padding: 10, gap: 2 },
    heroTileLabel: { fontSize: 12, color: colors.textOnBrand, opacity: 0.9, textAlign: TEXT_RIGHT },
    heroTileValue: { fontSize: 18, fontWeight: '800', color: colors.textOnBrand, textAlign: TEXT_RIGHT },

    section: { marginTop: spacing.sm, fontSize: 17, fontWeight: '800', color: colors.text, textAlign: TEXT_RIGHT },
    sectionRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      paddingHorizontal: 14,
      paddingVertical: 4,
      ...cardShadow,
    },
    infoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: spacing.md,
      paddingVertical: 11,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    infoRowLast: { borderBottomWidth: 0 },
    infoLabel: { fontSize: 15, color: colors.textMuted },
    // הערך צמוד לתווית (כמו בתצוגת דיווח וקורס), לא לקצה השמאלי של השורה
    infoValue: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text, textAlign: 'left' },
    courseCard: { paddingVertical: 12, gap: 3 },
    courseName: { fontSize: 15, fontWeight: '700', color: colors.text, textAlign: TEXT_RIGHT },

    payroll: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      overflow: 'hidden',
      ...cardShadow,
    },
    payrollHead: { padding: 14, gap: 10 },
    payrollTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    payrollTitle: { flex: 1, fontSize: 15, fontWeight: '700', color: colors.text, textAlign: TEXT_RIGHT },
    payrollAmount: { fontSize: 15, fontWeight: '700', color: colors.text },
    steps: { flexDirection: 'row', gap: 6 },
    step: { flex: 1, flexDirection: 'row', gap: 6, padding: 8, borderRadius: 10 },
    stepDot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
    stepLabel: { fontSize: 12, fontWeight: '800', textAlign: TEXT_RIGHT },
    stepDetail: { fontSize: 11, textAlign: TEXT_RIGHT },
    payrollBody: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
      paddingHorizontal: 14,
      paddingBottom: 6,
    },
    reportRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      minHeight: 52,
    },
    dayBox: { width: 40, alignItems: 'center' },
    dayNum: { fontSize: 16, fontWeight: '700', color: colors.text },
    reportTexts: { flex: 1, gap: 2 },
    reportCourse: { fontSize: 14, fontWeight: '600', color: colors.text, textAlign: TEXT_RIGHT },
    chip: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10 },
    chipText: { fontSize: 12, fontWeight: '700' },
    actions: { gap: spacing.sm, marginTop: spacing.sm },
  });

const TAX_STATUS_TEXT = { missing: 'טרם נשלח', loaded: 'הטופס נטען — טרם נשלח', sent: '✓ נשלח' } as const;
