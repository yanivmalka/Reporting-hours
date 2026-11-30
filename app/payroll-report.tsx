import { useMemo, useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Linking, Share, StyleSheet, View } from 'react-native';
import { DateText } from '../components/DateText';
import { Text } from '../components/Text';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { Pressable } from '../components/Pressable';
import { PaymentDialog } from '../components/PaymentDialog';
import { TextField } from '../components/TextField';
import { basisFor, usePayBasis } from '../lib/payBasis';
import { loadProfile, senderName, type Profile } from '../lib/profile';
import { taxPercentOf, workplaceAt } from '../lib/workplaces';
import { EnterChevron } from '../components/Chevrons';
import { Screen } from '../components/Screen';
import { useToast } from '../components/Toast';
import { ACADEMIC_HOUR_MINUTES } from '../lib/academic';
import { loadCourses } from '../lib/courses';
import { dateRange, deadlineRelative, shortDate } from '../lib/dashboard';
import { useGroupLevel } from '../lib/courseGrouping';
import { GroupLevelPicker } from '../components/GroupLevelPicker';
import { buildPayrollReport, canceledByReason, expectedPayment, grossAmount, isLocked, netAmount, loadPayrollStatus, OFF_KIND_LABELS, payrollBody, payrollBodyLines, payrollMailto, payrollSubject, periodStartingAt, periodTitle, redeemedShift, statusKey, updatePayrollStatus, type PayrollReport, type PayrollStatus } from '../lib/payroll';
import { lateAddLabel, loadReports } from '../lib/reports';
import { unreportedInPeriod } from '../lib/lateReport';
import { currentPlan } from '../lib/sessions';
import { useConfirm } from '../components/ConfirmDialog';
import { formatShekels, hasTravelCost } from '../lib/travel';
import { formatISODate } from '../lib/time';
import { hebrewDate } from '../lib/hebrewDate';
import { loadWorkplaces } from '../lib/workplaces';
import { TEXT_RIGHT } from '../theme/align';
import { workplaceColor } from '../theme/workplaceColors';
import { useTheme } from '../theme/ThemeContext';
import { useThemedStyles } from '../theme/useThemedStyles';
import { cardShadow, radius, spacing, type AppColors } from '../theme/colors';
import { useScreenData } from '../components/useScreenData';
import { LoadingScreen } from '../components/LoadingScreen';
import { FinanceGate } from '../components/AppLock';
import { useAccess } from '../components/Access';
import { SelectField } from '../components/SelectField';
import { DetailEditor } from '../components/payrollTemplate/DetailEditor';
import { MailPreview } from '../components/payrollTemplate/MailPreview';
import { groupLevelTitle } from '../lib/courseGrouping';
import type { Course } from '../lib/courses';
import type { WorkReport } from '../lib/reports';
import type { Workplace } from '../lib/workplaces';
import {
  allTemplates,
  assignTemplate,
  defaultTemplateId,
  noteTemplateSent,
  sanitizeDetail,
  setDefaultTemplate,
  loadPayrollTemplates,
  newTemplateId,
  removeTemplate,
  sameDetail,
  savePayrollTemplates,
  templateFor,
  upsertTemplate,
  type PayrollDetail,
  type PayrollTemplateStore,
} from '../lib/payrollTemplate';

const academic = (m: number) => Math.round((m / ACADEMIC_HOUR_MINUTES) * 100) / 100;
const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const WEEKDAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const weekday = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return WEEKDAYS[new Date(y, m - 1, d).getDay()];
};

/** דוח שכר חודשי למקום עבודה: תצוגה מקדימה, יצירת מייל, שיתוף וסימון כנשלח. */
/** מסך כספי — נעול כשנעילת המידע הכספי מופעלת (lib/appLock.ts). */
export default function PayrollReportScreenGated() {
  return (
    <FinanceGate>
      <PayrollReportScreen />
    </FinanceGate>
  );
}

function PayrollReportScreen() {
  const router = useRouter();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const { showToast } = useToast();
  const params = useLocalSearchParams<{ wp: string; start: string }>();
  const [data, setData] = useState<{ w: Workplace; reports: WorkReport[]; courses: Course[] } | null>(null);
  const [status, setStatus] = useState<PayrollStatus>({});
  const access = useAccess();
  /** תבניות הפירוט, התבנית שנבחרה למקום, והפירוט שחל על השליחה (אולי שונה ולא נשמר) */
  const [store, setStore] = useState<PayrollTemplateStore>({ templates: [], byWorkplace: {} });
  const [templateId, setTemplateId] = useState<string>('full');
  const [detail, setDetail] = useState<PayrollDetail | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [missing, setMissing] = useState(false);
  const { basis } = usePayBasis();
  const level = useGroupLevel();
  const [profile, setProfile] = useState<Profile | undefined>(undefined);
  /** דיאלוג ביטול דוח שנשלח — עם סיבה */
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const confirm = useConfirm();

  useScreenData(
    () => Promise.all([
        loadWorkplaces(),
        loadReports(),
        loadCourses(),
        loadPayrollStatus(),
        loadProfile(),
        loadPayrollTemplates(),
      ]),
    [params.wp, params.start],
    ([workplaces, reports, courses, st, prof, tpl]) => {
      // שם השולח: השם המלא מהפרטים האישיים (בחשבון ששותף — של הבעלים).
      setProfile({ ...prof, fullName: senderName(prof) });
      const w = workplaces.find((x) => x.id === params.wp);
      if (!w || !params.start) {
        setMissing(true);
        return;
      }
      const period = periodStartingAt(w, params.start);
      setData({ w, reports, courses });
      setStatus(st[statusKey(w.id, period.start)] ?? {});
      setStore(tpl);
      const t = templateFor(tpl, w.id);
      setTemplateId(t.id);
      setDetail((cur) => cur ?? t.detail);
    },
  );

  const templates = allTemplates(store);
  const template = templates.find((t) => t.id === templateId) ?? templates[0];
  /** דוח שנשלח / שולם — נעול: מוצג ונשלח שוב בדיוק בפירוט שבו נשלח (אם נשמר) */
  const locked = isLocked(status);
  const sentDetail = locked && status.mailDetail ? sanitizeDetail(status.mailDetail) : null;
  const current = sentDetail ?? detail ?? template.detail;
  /** הקיבוץ בדוח — של התבנית, או כפי שנבחר במסך */
  const effLevel = current.level ?? level;
  const report: PayrollReport | null = useMemo(() => {
    if (!data || !params.start) return null;
    const period = periodStartingAt(data.w, params.start);
    return buildPayrollReport(data.w, period, data.reports, data.courses, basis, status.redeemedMinutes ?? 0, undefined, effLevel);
  }, [data, params.start, basis, status.redeemedMinutes, effLevel]);
  const modified = !sameDetail(current, template.detail);

  if (missing) {
    return (
      <Screen>
        <Text style={styles.subtitle}>הדוח לא נמצא.</Text>
      </Screen>
    );
  }
  if (!report) {
    return <LoadingScreen />;
  }

  const { workplace, period } = report;
  const deadline = deadlineRelative(period.end);
  const closed = deadline.late;

  async function setSent(sent: boolean) {
    const map = await updatePayrollStatus(workplace.id, period.start, { sentAt: Date.now() });
    setStatus(map[statusKey(workplace.id, period.start)] ?? {});
    if (sent) showToast('הדוח סומן כנשלח — הדיווחים בחודש זה נעולים לעריכה');
  }

  /** ביטול דוח שנשלח — חובה לציין סיבה; פותח את הדיווחים לעריכה. */
  async function cancelSent() {
    const reason = cancelReason.trim();
    if (!reason) return;
    const map = await updatePayrollStatus(workplace.id, period.start, {
      sentAt: undefined,
      cancellations: [...(status.cancellations ?? []), { at: Date.now(), reason }],
    });
    setStatus(map[statusKey(workplace.id, period.start)] ?? {});
    setCancelOpen(false);
    setCancelReason('');
    showToast('הדוח בוטל — אפשר לערוך את הדיווחים ולשלוח מחדש');
  }

  async function savePayment(date: string, amount: number) {
    const map = await updatePayrollStatus(workplace.id, period.start, { paidAt: date, paidAmount: amount });
    setStatus(map[statusKey(workplace.id, period.start)] ?? {});
    setPayOpen(false);
    showToast('התשלום עודכן');
  }

  async function clearPayment() {
    const map = await updatePayrollStatus(workplace.id, period.start, {
      paidAt: undefined,
      paidAmount: undefined,
    });
    setStatus(map[statusKey(workplace.id, period.start)] ?? {});
    setPayOpen(false);
  }

  async function createEmail() {
    const url = payrollMailto(report as PayrollReport, profile, current);
    try {
      await Linking.openURL(url);
      await noteGenerated();
    } catch {
      showToast('לא נמצאה תוכנת מייל במכשיר — אפשר להשתמש ב"שיתוף"');
    }
  }

  async function share() {
    try {
      await Share.share({
        title: payrollSubject(report as PayrollReport),
        message: `${payrollSubject(report as PayrollReport)}\n\n${payrollBody(report as PayrollReport, profile, current)}`,
      });
      await noteGenerated();
    } catch {
      // המשתמש ביטל
    }
  }

  /**
   * נוצר מייל / שיתוף: נשמרים הפירוט ושם התבנית על הדוח (כך דוח שנשלח מוצג כפי שנשלח),
   * והתבנית נזכרת למקום ונעשית ברירת המחדל לשאר המקומות (רק למי שרשאי לשמור).
   */
  async function noteGenerated() {
    const map = await updatePayrollStatus(workplace.id, period.start, {
      generatedAt: Date.now(),
      ...(locked ? {} : { mailDetail: current, mailTemplate: modified ? `${template.name} (מותאם)` : template.name }),
    });
    setStatus(map[statusKey(workplace.id, period.start)] ?? {});
    if (access.canEdit && !locked) void persist(noteTemplateSent(store, workplace.id, template.id));
  }

  async function persist(next: PayrollTemplateStore) {
    setStore(await savePayrollTemplates(next));
  }

  function chooseTemplate(id: string) {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    setTemplateId(id);
    setDetail(t.detail);
    // הבחירה נזכרת למקום העבודה — רק למי שרשאי לשמור (בעלים / מורשה מלא)
    if (access.canEdit) void persist(assignTemplate(store, workplace.id, id));
  }

  const empty = report.groups.length === 0;
  const termsNow = workplaceAt(workplace, period.end);
  const tax = taxPercentOf(termsNow);
  const expected = expectedPayment(workplace, period, status);
  /** הדוח מוגש בטופס של המוסד (ידני) — "הוגש" במקום "נשלח" */
  const manual = Boolean(workplace.manualPayrollForm);
  const sentWord = manual ? 'הוגש' : 'נשלח';
  /** מפגשים בתקופה שעוד לא דווחו — דוח שיישלח עכשיו לא יכלול אותם (docs/late-report-spec.md) */
  const unreported = !locked && data ? unreportedInPeriod(workplace, data.courses, period, data.reports, currentPlan()) : [];
  /** דיווחים בדוח שנוספו אחרי השליחה, או שהועברו אליו מתקופה קודמת */
  const lateReports = (data?.reports ?? []).filter(
    (r) => r.workplaceId === workplace.id && r.lateAdd && report.groups.some((g) => g.sessions.some((x) => x.reportId === r.id)),
  );
  /** לפני שליחה / סימון: אם יש מפגשים שלא דווחו — אישור */
  function guardSend(action: () => void | Promise<void>) {
    if (unreported.length === 0) return action();
    confirm({
      title: `${unreported.length === 1 ? 'מפגש אחד' : `${unreported.length} מפגשים`} בתקופה עוד לא ${unreported.length === 1 ? 'דווח' : 'דווחו'}`,
      message: `${unreported.map((d) => shortDate(d)).join(', ')} — הדוח ${manual ? 'שיוגש' : 'שיישלח'} עכשיו לא יכלול ${unreported.length === 1 ? 'אותו' : 'אותם'}. דיווח מאוחר יותר יציע להעביר אותו לדוח הבא או לסמן שעודכן במוסד.`,
      confirmLabel: manual ? 'סימון כהוגש בכל זאת' : 'להמשיך בכל זאת',
      destructive: false,
      onConfirm: action,
    });
  }
  const rateText =
    report.paymentType === 'monthly'
      ? `משכורת חודשית ${report.rates.map((r) => formatShekels(r)).join(' / ')}`
      : `${report.rates.map((r) => formatShekels(r)).join(' / ')} לשעה${
          basisFor(workplace, basis) === 'academic' ? ' אקדמית' : ''
        }`;

  return (
    <Screen>
      <Stack.Screen options={{ title: 'דוח שכר' }} />

      <View style={[styles.header, { borderStartWidth: 5, borderStartColor: workplaceColor(colors, workplace), paddingStart: spacing.sm }]}>
        <Pressable
          onPress={() => router.push({ pathname: '/workplace', params: { id: workplace.id } })}
          accessibilityRole="link"
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 4 }, pressed && { opacity: 0.6 }]}
        >
          <Text style={[styles.title, { flexShrink: 1 }]}>{workplace.name}</Text>
          <EnterChevron size={22} />
        </Pressable>
        <Text style={styles.subtitle}>
          {periodTitle(period)} · {dateRange(period.start, period.end, true)}
        </Text>
        <Text
          style={[
            styles.status,
            status.sentAt ? styles.statusSent : closed ? styles.statusPending : null,
          ]}
        >
          {status.sentAt
            ? <>✓ {sentWord} ב־<DateText iso={new Date(status.sentAt).toISOString().slice(0, 10)} /></>
            : status.generatedAt
              ? 'נוצר מייל — טרם סומן כנשלח'
              : closed
                ? `לא נשלח עד היום האחרון לדיווח (${shortDate(period.end)}) — התשלום יידחה לחודש הבא`
                : deadline.days === 0
                  ? 'היום האחרון לדיווח שכר — יש לשלוח היום'
                  : `יום אחרון לדיווח: ${shortDate(period.end)} · ${deadline.text}`}
        </Text>
      </View>

      {unreported.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.warn}>
            {`⚠ ${unreported.length === 1 ? 'מפגש אחד' : `${unreported.length} מפגשים`} בתקופה עוד לא ${unreported.length === 1 ? 'דווח' : 'דווחו'}: ${unreported.map((d) => shortDate(d)).join(', ')}`}
          </Text>
          <Text style={styles.cc}>{`כדאי לדווח לפני ש${manual ? 'מגישים' : 'שולחים'} — דוח ${manual ? 'שיוגש' : 'שיישלח'} עכשיו לא יכלול ${unreported.length === 1 ? 'אותו' : 'אותם'}.`}</Text>
        </View>
      ) : null}

      {lateReports.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.label}>דיווחים מאוחרים בדוח</Text>
          {lateReports.map((r) => (
            <Pressable
              key={r.id}
              onPress={() => router.push({ pathname: '/report-view', params: { id: r.id } })}
              accessibilityRole="link"
              style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 4 }, pressed && { opacity: 0.6 }]}
            >
              <Text style={[styles.cc, { flex: 1 }]}>
                {`${shortDate(r.date)}${r.note ? ` · ${r.note}` : ''} — ${
                  r.lateAdd?.how === 'carried' ? `השלמה מתקופה קודמת` : lateAddLabel(r.lateAdd!, periodTitle(period))
                }`}
              </Text>
              <EnterChevron size={16} />
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.label}>נמען</Text>
        {workplace.payrollEmail ? (
          <Text style={styles.email}>{workplace.payrollEmail}</Text>
        ) : (
          <Text style={styles.warn}>לא הוגדר מייל לשכר</Text>
        )}
        {(workplace.ccEmails ?? []).length > 0 ? (
          <Text style={styles.cc}>העתק: {(workplace.ccEmails ?? []).join(', ')}</Text>
        ) : null}
        <Button
          label={workplace.payrollEmail ? 'עריכת כתובות' : 'הגדרת מייל לשכר'}
          variant="secondary"
          onPress={() => router.push({ pathname: '/workplace-form', params: { id: workplace.id, focus: 'payroll' } })}
        />
      </View>

      {!empty ? (
        <View style={styles.card}>
          <Text style={styles.label}>פירוט הדוח במייל ובשיתוף</Text>
          {locked ? (
            <Text style={styles.lockLine}>
              {`🔒 הדוח ${status.paidAt ? 'שולם' : 'נשלח'} — ${
                sentDetail
                  ? `הפירוט כפי שנשלח${status.mailTemplate ? ` (תבנית "${status.mailTemplate}")` : ''}`
                  : 'הפירוט שבו נשלח לא נשמר; מוצגת התבנית של המקום'
              }`}
            </Text>
          ) : (
            <>
              <SelectField
                label="תבנית:"
                title="תבנית פירוט"
                value={templateId}
                onChange={chooseTemplate}
                options={templates.map((t) => ({
                  value: t.id,
                  label: t.name,
                  sub: [t.builtIn ? 'מובנית' : '', t.id === defaultTemplateId(store) ? 'ברירת מחדל' : '']
                    .filter(Boolean)
                    .join(' · ') || undefined,
                }))}
              />
              {access.canEdit && template.id !== defaultTemplateId(store) ? (
                <Pressable
                  onPress={() => {
                    void persist(setDefaultTemplate(store, template.id));
                    showToast(`"${template.name}" — תבנית ברירת המחדל`);
                  }}
                  accessibilityRole="button"
                  style={({ pressed }) => pressed && { opacity: 0.6 }}
                >
                  <Text style={styles.link}>קביעה כברירת מחדל</Text>
                </Pressable>
              ) : null}
              <Text style={styles.cc}>התבנית שנשלחה לאחרונה נעשית ברירת המחדל למקומות שלא נבחרה להם תבנית.</Text>
              {modified ? <Text style={styles.cc}>הפירוט שונה לשליחה הזו (לא נשמר בתבנית)</Text> : null}
            </>
          )}
          {(() => {
            const sh = current.redeemed ? redeemedShift(report, current.redeemedPlacement, current.redeemedEdge) : null;
            return sh ? (
              <Text style={styles.cc}>
                {`${locked ? 'נשלח: ' : 'במייל: '}${sh.minutes} הדק׳ שנפדו משובצות ב־${formatISODate(sh.date)} — ${
                  sh.edge === 'start' ? 'התחלה' : 'סיום'
                } ב־${sh.time}`}
              </Text>
            ) : null;
          })()}
          {locked ? null : current.level ? (
            <Text style={styles.cc}>קיבוץ לפי התבנית: {groupLevelTitle(current.level)}</Text>
          ) : (
            <View style={styles.levelBox}>
              <Text style={styles.cc}>קיבוץ המפגשים</Text>
              <GroupLevelPicker />
            </View>
          )}
          <View style={styles.btnRow}>
            {locked ? null : (
              <View style={{ flex: 1 }}>
                <Button label="התאמת הפירוט" variant="secondary" onPress={() => setEditorOpen(true)} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Button label="תצוגה מקדימה" variant="secondary" onPress={() => setPreviewOpen(true)} />
            </View>
          </View>
        </View>
      ) : null}

      {empty ? (
        <Text style={styles.subtitle}>אין דיווחים בחודש הזה.</Text>
      ) : (
        report.groups.map((g) => (
          <View key={g.name} style={styles.card}>
            <View style={styles.groupHead}>
              <Text style={styles.groupName}>{g.name}</Text>
              <Text style={styles.groupHours}>{academic(g.netMinutes)} שע׳ אקד׳</Text>
            </View>
            <Text style={styles.cc}>
              {g.sessions.length} מפגשים{g.days ? ` · ${g.days.length} ימים` : ''} · {hm(g.netMinutes)} שעות נטו
              {g.carriedMinutes > 0 ? ` · ${g.carriedMinutes} דק׳ הועברו למצטברות` : ''}
            </Text>
            {g.days
              ? // לפי מקום עבודה — שורה לכל תאריך: כל טווחי השעות של היום (כל אחד מוביל לדיווח שלו) וסה״כ.
                g.days.map((day) => (
                  <View key={day.date} style={styles.session}>
                    <View style={styles.sessionDateBox}>
                      <Text style={styles.sessionDate}>
                        {weekday(day.date)} {formatISODate(day.date).slice(0, 5)}
                      </Text>
                      <Text style={styles.sessionHeb}>{hebrewDate(day.date, false)}</Text>
                    </View>
                    <View style={styles.dayTimes}>
                      {day.sessions.map((s) => (
                        <Pressable
                          key={s.reportId}
                          onPress={() => router.push({ pathname: '/report-view', params: { id: s.reportId } })}
                          accessibilityRole="link"
                          style={({ pressed }) => pressed && { opacity: 0.6 }}
                        >
                          <Text style={styles.dayTime}>
                            {`⁦${s.start}–${s.end}⁩`}
                            {s.breakMinutes > 0 ? ` · הפסקה ${s.breakMinutes}` : ''}
                            {s.carriedMinutes > 0 ? ` · ${s.carriedMinutes} דק׳ למצטברות` : ''}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    <Text style={styles.sessionHours}>{academic(day.netMinutes)}</Text>
                  </View>
                ))
              : g.sessions.map((s) => (
                  <Pressable
                    key={`${s.date}${s.start}`}
                    onPress={() => router.push({ pathname: '/report-view', params: { id: s.reportId } })}
                    accessibilityRole="link"
                    style={({ pressed }) => [styles.session, pressed && { opacity: 0.6 }]}
                  >
                    <View style={styles.sessionDateBox}>
                      <Text style={styles.sessionDate}>
                        {weekday(s.date)} {formatISODate(s.date).slice(0, 5)}
                      </Text>
                      <Text style={styles.sessionHeb}>{hebrewDate(s.date, false)}</Text>
                    </View>
                    <Text style={styles.sessionTime}>
                      {`⁦${s.start}–${s.end}⁩`}
                      {s.breakMinutes > 0 ? ` · הפסקה ${s.breakMinutes}` : ''}
                      {s.carriedMinutes > 0 ? ` · ${s.carriedMinutes} דק׳ למצטברות` : ''}
                    </Text>
                    <Text style={styles.sessionHours}>{academic(s.netMinutes)}</Text>
                  </Pressable>
                ))}
          </View>
        ))
      )}

      {report.redeemedMinutes > 0 ? (
        <View style={styles.card}>
          <View style={styles.groupHead}>
            <Text style={styles.groupName}>פדיון דקות מצטברות</Text>
            <Text style={styles.groupHours}>{academic(report.redeemedMinutes)} שע׳ אקד׳</Text>
          </View>
          <Text style={styles.cc}>
            {locked
              ? `🔒 ${report.redeemedMinutes} דק׳ נפדו מהמונה המצטבר לדוח הזה, ${status.paidAt ? 'ששולם' : 'שנשלח'}. הן ירדו מהמונה ולא ייפדו שוב — פדיון חדש ייכנס לדוח הבא שטרם נשלח.`
              : `${report.redeemedMinutes} דק׳ מהמונה המצטבר נכללו בדוח (כבר ירדו מהמונה)`}
          </Text>
          <Pressable
            onPress={() => router.push('/settings')}
            accessibilityRole="link"
            style={({ pressed }) => [styles.inlineLink, pressed && { opacity: 0.6 }]}
          >
            <Text style={styles.link}>דקות מצטברות</Text>
            <EnterChevron size={14} color={colors.brandDark} />
          </Pressable>
        </View>
      ) : null}

      {report.canceled.length > 0 ? (
        <View style={styles.card}>
          <View style={styles.groupHead}>
            <Text style={styles.groupName}>מפגשים שבוטלו</Text>
            <Text style={styles.groupHours}>{report.canceled.length}</Text>
          </View>
          {report.canceled.map((c) => (
            <View key={`${c.course}@${c.date}`} style={styles.totalRow}>
              <Text style={[styles.cc, { flex: 1 }]}>
                <DateText iso={c.date} hebrew={false} /> · {c.course} · {c.reason || 'ללא סיבה'}
              </Text>
              {c.amount > 0 ? <Text style={styles.totalValue}>{formatShekels(Math.round(c.amount))}</Text> : null}
            </View>
          ))}
          <View style={styles.cancelSummary}>
            {canceledByReason(report).map((r) => (
              <Text key={r.reason} style={styles.cc}>
                {r.reason}: {r.count}
                {r.amount > 0 ? ` · ${formatShekels(Math.round(r.amount))} (נכלל בשכר)` : ' · ללא תשלום'}
              </Text>
            ))}
          </View>
        </View>
      ) : null}

      {report.offSessions.length > 0 ? (
        <View style={styles.card}>
          <View style={styles.groupHead}>
            <Text style={styles.groupName}>מפגשים שלא התקיימו כמתוכנן</Text>
            <Text style={styles.groupHours}>{report.offSessions.length}</Text>
          </View>
          <Text style={styles.cc}>לא מופיעים במייל — לעיון ולהזנה במערכת של המוסד</Text>
          {report.offSessions.map((o) => (
            <View key={`${o.course}@${o.date}`} style={styles.offRow}>
              <Text style={[styles.cc, { flex: 1 }]}>
                <DateText iso={o.date} hebrew={false} /> · {o.course} · {o.reason || OFF_KIND_LABELS[o.kind]}
              </Text>
              <Text style={styles.offKind}>{OFF_KIND_LABELS[o.kind]}</Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.totals}>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>סה״כ שעות</Text>
          <Text style={styles.totalValue}>
            {academic(report.netMinutes)} אקד׳ · {hm(report.netMinutes)} נטו
          </Text>
        </View>
        {report.carriedMinutes > 0 ? (
          <Pressable
            onPress={() => router.push('/settings')}
            accessibilityRole="link"
            style={({ pressed }) => [styles.totalRow, pressed && { opacity: 0.6 }]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
              <Text style={styles.totalLabel}>הועברו למצטברות</Text>
              <EnterChevron size={14} color={colors.brandDark} />
            </View>
            <Text style={styles.totalValue}>{report.carriedMinutes} דק׳ (לא בשעות)</Text>
          </Pressable>
        ) : null}
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>ימי עבודה</Text>
          <Text style={styles.totalValue}>{report.days}</Text>
        </View>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>סה״כ נסיעות</Text>
          <Text style={styles.totalValue}>
            {report.travel > 0 || hasTravelCost(termsNow) ? formatShekels(report.travel) : 'אין'}
          </Text>
        </View>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>תעריף</Text>
          <Text style={styles.totalValue}>{rateText}</Text>
        </View>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>שכר</Text>
          <Text style={styles.totalValue}>{formatShekels(Math.round(report.pay))}</Text>
        </View>
        <View style={styles.totalRow}>
          <Text style={styles.totalBig}>סכום לתשלום</Text>
          <Text style={styles.totalBig}>{formatShekels(grossAmount(report))}</Text>
        </View>
        {tax > 0 ? (
          <Text style={styles.totalNote}>
            בניכוי מס {tax}% ≈ {formatShekels(netAmount(report))} · התעריף לא מופיע במייל
          </Text>
        ) : (
          <Text style={styles.totalNote}>התעריף לא מופיע במייל הנשלח</Text>
        )}
      </View>

      {status.sentAt ? (
        <View style={styles.card}>
          <Text style={styles.label}>תשלום</Text>
          <Text style={[styles.email, status.paidAt ? styles.statusSent : null]}>
            {status.paidAt
              ? <>✓ שולם {formatShekels(status.paidAmount ?? 0)} ב־<DateText iso={status.paidAt} /></>
              : <>טרם שולם · צפוי עד <DateText iso={expected} /></>}
          </Text>
          <Button
            label={status.paidAt ? 'עריכת התשלום' : 'סימון כשולם'}
            variant="secondary"
            onPress={() => setPayOpen(true)}
          />
        </View>
      ) : null}

      {status.cancellations?.length ? (
        <View style={styles.card}>
          <Text style={styles.label}>ביטולים קודמים</Text>
          {status.cancellations.map((c) => (
            <Text key={c.at} style={styles.cc}>
              <DateText iso={new Date(c.at).toISOString().slice(0, 10)} /> — {c.reason}
            </Text>
          ))}
        </View>
      ) : null}

      <Button label="יצירת מייל לשליחה" variant={manual ? 'secondary' : 'primary'} onPress={() => guardSend(createEmail)} disabled={empty} />
      <Button label="שיתוף / העתקה" variant="secondary" onPress={share} disabled={empty} />
      {status.paidAt ? (
        <Text style={styles.paidLock}>הדוח שולם ולכן נעול לצמיתות — אי אפשר לבטל את השליחה או לערוך את הדיווחים.</Text>
      ) : status.sentAt ? (
        <Button label={`ביטול הדוח ש${sentWord} (לתיקון)`} variant="danger" onPress={() => setCancelOpen(true)} />
      ) : (
        <Button
          label={manual ? 'סימון כהוגש' : 'סימון כנשלח'}
          variant={manual ? 'primary' : 'secondary'}
          onPress={() => guardSend(() => setSent(true))}
          disabled={empty}
        />
      )}
      {confirm.dialog}

      <DetailEditor
        visible={editorOpen}
        onClose={() => setEditorOpen(false)}
        initial={current}
        template={template}
        screenLevel={level}
        canSave={access.canEdit}
        preview={(d) => {
          const r = d.level === current.level
            ? report
            : buildPayrollReport(workplace, period, data?.reports ?? [], data?.courses ?? [], basis, status.redeemedMinutes ?? 0, undefined, d.level ?? level);
          return { subject: payrollSubject(r), lines: payrollBodyLines(r, profile, d) };
        }}
        onApply={(d) => {
          setDetail(d);
          setEditorOpen(false);
        }}
        onSaveNew={async (name, d) => {
          const id = newTemplateId();
          await persist(assignTemplate(upsertTemplate(store, { id, name, detail: d }), workplace.id, id));
          setTemplateId(id);
          setDetail(d);
          setEditorOpen(false);
          showToast(`התבנית "${name}" נשמרה ונבחרה ל${workplace.name}`);
        }}
        onUpdate={async (d) => {
          await persist(upsertTemplate(store, { ...template, detail: d }));
          setDetail(d);
          setEditorOpen(false);
          showToast(`התבנית "${template.name}" עודכנה`);
        }}
        onDelete={async () => {
          await persist(removeTemplate(store, template.id));
          setTemplateId('full');
          setDetail(templates[0].detail);
          setEditorOpen(false);
          showToast(`התבנית "${template.name}" נמחקה`);
        }}
      />

      <Dialog
        visible={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title="תצוגה מקדימה"
        maxWidth={560}
        actions={[
          <Button
            key="mail"
            label="יצירת מייל לשליחה"
            onPress={() => {
              setPreviewOpen(false);
              void createEmail();
            }}
          />,
          <Button
            key="share"
            label="שיתוף / העתקה"
            variant="secondary"
            onPress={() => {
              setPreviewOpen(false);
              void share();
            }}
          />,
          <Button key="close" label="סגירה" variant="secondary" onPress={() => setPreviewOpen(false)} />,
        ]}
      >
        <MailPreview
          to={workplace.payrollEmail}
          cc={workplace.ccEmails}
          subject={payrollSubject(report)}
          body={payrollBody(report, profile, current)}
        />
      </Dialog>

      <PaymentDialog
        visible={payOpen}
        title={`תשלום — ${periodTitle(period)}`}
        gross={grossAmount(report)}
        net={netAmount(report)}
        taxPercent={tax}
        initialDate={status.paidAt}
        initialAmount={status.paidAmount}
        onSave={savePayment}
        onClear={status.paidAt ? clearPayment : undefined}
        onClose={() => setPayOpen(false)}
      />

      <Dialog
        visible={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="ביטול הדוח שנשלח"
        maxWidth={420}
        actions={[
          <Button key="cancel" label="ביטול הדוח" variant="danger" onPress={cancelSent} disabled={!cancelReason.trim()} />,
          <Button key="back" label="חזרה" variant="secondary" onPress={() => setCancelOpen(false)} />,
        ]}
      >
        <Text style={styles.subtitle}>
          הדיווחים בחודש זה ייפתחו לעריכה, והדוח יחזור ל"ממתינים לשליחה". הסיבה נשמרת בהיסטוריה.
        </Text>
        <TextField value={cancelReason} onChangeText={setCancelReason} placeholder="למשל: תיקון שעות ביום 12/10" />
      </Dialog>
    </Screen>
  );
}

const makeStyles = (colors: AppColors) =>
  StyleSheet.create({
    lockLine: { fontSize: 13, fontWeight: '700', color: colors.success, textAlign: TEXT_RIGHT },
    link: { fontSize: 13, fontWeight: '700', color: colors.brandDark, textAlign: TEXT_RIGHT, textDecorationLine: 'underline' },
    inlineLink: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start' },
    offRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    offKind: { fontSize: 11, fontWeight: '700', color: colors.textMuted },
    paidLock: { fontSize: 13, color: colors.textMuted, textAlign: TEXT_RIGHT },
    totalBig: { fontSize: 17, fontWeight: '800', color: colors.brandDark, textAlign: TEXT_RIGHT },
    totalNote: { fontSize: 12, color: colors.brandDark, textAlign: TEXT_RIGHT },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    header: { gap: 4 },
    title: { fontSize: 20, fontWeight: '800', color: colors.text, textAlign: TEXT_RIGHT },
    subtitle: { fontSize: 14, color: colors.textMuted, textAlign: TEXT_RIGHT },
    status: { fontSize: 13, fontWeight: '700', color: colors.brandDark, textAlign: TEXT_RIGHT },
    statusSent: { color: colors.success },
    statusPending: { color: colors.warning },
    card: {
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      padding: spacing.md,
      gap: spacing.xs,
      ...cardShadow,
    },
    label: { fontSize: 12, fontWeight: '700', color: colors.textMuted, textAlign: TEXT_RIGHT },
    email: { fontSize: 15, fontWeight: '700', color: colors.text, textAlign: TEXT_RIGHT },
    cc: { fontSize: 12, color: colors.textMuted, textAlign: TEXT_RIGHT },
    warn: { fontSize: 14, fontWeight: '700', color: colors.danger, textAlign: TEXT_RIGHT },
    levelBox: { gap: spacing.xs },
    btnRow: { flexDirection: 'row', gap: spacing.sm },
    groupHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    groupName: { flex: 1, fontSize: 15, fontWeight: '800', color: colors.text, textAlign: TEXT_RIGHT },
    groupHours: { fontSize: 15, fontWeight: '800', color: colors.brandDark },
    session: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    sessionDateBox: { width: 84 },
    sessionHeb: { fontSize: 11, color: colors.textMuted, textAlign: TEXT_RIGHT },
    sessionDate: { fontSize: 13, fontWeight: '600', color: colors.text, textAlign: TEXT_RIGHT },
    sessionTime: { flex: 1, fontSize: 13, color: colors.textMuted, textAlign: TEXT_RIGHT },
    dayTimes: { flex: 1, gap: 4 },
    dayTime: { fontSize: 13, color: colors.textMuted, textAlign: TEXT_RIGHT },
    sessionHours: { fontSize: 13, fontWeight: '700', color: colors.brandDark },
    totals: {
      backgroundColor: colors.brandLight,
      borderRadius: radius.md,
      padding: spacing.md,
      gap: spacing.xs,
    },
    totalRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
    cancelSummary: {
      gap: 2,
      paddingTop: spacing.xs,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    totalLabel: { fontSize: 14, fontWeight: '800', color: colors.brandDark, textAlign: TEXT_RIGHT },
    totalValue: { flexShrink: 1, fontSize: 14, fontWeight: '700', color: colors.brandDark },
  });
