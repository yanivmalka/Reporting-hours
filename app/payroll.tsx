import { useState } from 'react';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { DateText } from '../components/DateText';
import { Text } from '../components/Text';
import { Pressable } from '../components/Pressable';
import { Screen } from '../components/Screen';
import { dateRange, deadlineRelative } from '../lib/dashboard';
import { loadPayrollStatus, PAYROLL_STATE_LABELS, payrollItems, payrollState, pendingPayroll, periodTitle, type PayrollItem } from '../lib/payroll';
import { loadCourses, workplacesWithActiveCourse } from '../lib/courses';
import { isoDate } from '../lib/dates';
import { loadReports } from '../lib/reports';
import { loadWorkplaces } from '../lib/workplaces';
import { TEXT_RIGHT } from '../theme/align';
import { workplaceColor } from '../theme/workplaceColors';
import { useTheme } from '../theme/ThemeContext';
import { useThemedStyles } from '../theme/useThemedStyles';
import { cardShadow, radius, spacing, type AppColors } from '../theme/colors';
import { FoldChevron } from '../components/Chevrons';
import { useScreenData } from '../components/useScreenData';
import { LoadingScreen } from '../components/LoadingScreen';
import { FinanceGate } from '../components/AppLock';

/** מסך דוחות שכר: ממתינים לשליחה, החודש הנוכחי (בהכנה), ודוחות שנשלחו. */
/** מסך כספי — נעול כשנעילת המידע הכספי מופעלת (lib/appLock.ts). */
export default function PayrollScreenGated() {
  return (
    <FinanceGate>
      <PayrollScreen />
    </FinanceGate>
  );
}

function PayrollScreen() {
  const router = useRouter();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const [items, setItems] = useState<PayrollItem[] | null>(null);
  // קבוצות מתקפלות: ממתינים והחודש הנוכחי פתוחים, נשלחו — סגור.
  const [open, setOpen] = useState({ pending: true, current: true, sent: false });
  const toggle = (k: keyof typeof open) => setOpen((o) => ({ ...o, [k]: !o[k] }));

  useScreenData(
    () => Promise.all([loadWorkplaces(), loadReports(), loadPayrollStatus(), loadCourses()]),
    [],
    ([w, r, st, crs]) => {
      // החודש הנוכחי — רק מקומות עם קורס פעיל (או שכבר יש להם דיווח / סטטוס בתקופה).
      const today = new Date();
      setItems(payrollItems(w, r, st, today, workplacesWithActiveCourse(crs, isoDate(today))));
    },
  );

  if (!items) {
    return <LoadingScreen />;
  }

  const pending = pendingPayroll(items);
  const current = items.filter((i) => !i.closed);
  const sent = items
    .filter((i) => i.status.sentAt)
    .sort((a, b) => (b.status.sentAt ?? 0) - (a.status.sentAt ?? 0))
    .slice(0, 12);

  const openItem = (i: PayrollItem) =>
    router.push({
      pathname: '/payroll-report',
      params: { wp: i.workplace.id, start: i.period.start },
    });

  const Row = ({ item, kind }: { item: PayrollItem; kind: 'pending' | 'current' | 'sent' }) => {
    // התגית לפי הסטטוס השמור — גם בחודש הנוכחי (דוח שסומן כנשלח לא נשאר "בהכנה").
    const state = payrollState(item);
    const sentOrPaid = state === 'sent' || state === 'paid';
    return (
    <Pressable
      onPress={() => openItem(item)}
      style={({ pressed }) => [
        styles.row,
        { borderStartWidth: 5, borderStartColor: workplaceColor(colors, item.workplace) },
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.rowHead}>
        <Text style={styles.rowName} numberOfLines={2}>
          {item.workplace.name}
        </Text>
        <Text
          style={[
            styles.badge,
            state === 'pending' && styles.badgePending,
            (state === 'sent' || state === 'paid') && styles.badgeSent,
          ]}
        >
          {PAYROLL_STATE_LABELS[state]}
        </Text>
      </View>
      <Text style={styles.rowMeta}>
        {periodTitle(item.period)} · {dateRange(item.period.start, item.period.end)} · {item.reports}{' '}
        דיווחים
        {sentOrPaid && item.status.sentAt
          ? <> · נשלח <DateText iso={new Date(item.status.sentAt).toISOString().slice(0, 10)} /></>
          : ''}
        {kind === 'current' && !sentOrPaid ? ` · יום אחרון לדיווח: ${deadlineRelative(item.period.end).text}` : ''}
      </Text>
      {kind === 'pending' && !item.workplace.payrollEmail ? (
        <Text style={styles.warn}>לא הוגדר מייל לשכר למקום זה</Text>
      ) : null}
    </Pressable>
    );
  };

  return (
    <Screen>
      <View style={styles.intro}>
        <Text style={styles.title}>דוחות שכר</Text>
        <Text style={styles.subtitle}>
          דוח שעות חודשי לכל מקום עבודה — לפי יום התשלום שלו — עם פירוט לפי מקום עבודה, קורס או קורס ויום, סה״כ שעות
          ונסיעות. יוצרים מייל מוכן לשליחה ומסמנים כשנשלח.
        </Text>
      </View>

      <SectionHeader
        title={`ממתינים לשליחה${pending.length > 0 ? ` (${pending.length})` : ''}`}
        open={open.pending}
        onToggle={() => toggle('pending')}
        styles={styles}
      />
      {!open.pending ? null : pending.length === 0 ? (
        <Text style={styles.empty}>אין דוחות שממתינים לשליחה 🎉</Text>
      ) : (
        <View style={styles.list}>
          {pending.map((i) => (
            <Row key={`${i.workplace.id}|${i.period.start}`} item={i} kind="pending" />
          ))}
        </View>
      )}

      <SectionHeader
        title={`החודש הנוכחי (${current.length})`}
        open={open.current}
        onToggle={() => toggle('current')}
        styles={styles}
      />
      {open.current ? (
        <View style={styles.list}>
          {current.map((i) => (
            <Row key={`${i.workplace.id}|${i.period.start}`} item={i} kind="current" />
          ))}
        </View>
      ) : null}

      {sent.length > 0 ? (
        <>
          <SectionHeader
            title={`נשלחו לאחרונה (${sent.length})`}
            open={open.sent}
            onToggle={() => toggle('sent')}
            styles={styles}
          />
          {open.sent ? (
            <View style={styles.list}>
              {sent.map((i) => (
                <Row key={`${i.workplace.id}|${i.period.start}`} item={i} kind="sent" />
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

function SectionHeader({
  title,
  open,
  onToggle,
  styles,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <Pressable onPress={onToggle} style={styles.sectionHead} accessibilityRole="button">
      <Text style={styles.section}>{title}</Text>
      <FoldChevron open={open} />
    </Pressable>
  );
}

const makeStyles = (colors: AppColors) =>
  StyleSheet.create({
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    intro: { gap: spacing.sm },
    title: { fontSize: 22, fontWeight: '800', color: colors.text, textAlign: TEXT_RIGHT },
    subtitle: { fontSize: 14, lineHeight: 21, color: colors.textMuted, textAlign: TEXT_RIGHT },
    sectionHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: spacing.xs,
      marginTop: spacing.sm,
    },
    sectionChevron: { fontSize: 16, fontWeight: '800', color: colors.textMuted },
    section: {
      fontSize: 15,
      fontWeight: '800',
      color: colors.text,
      textAlign: TEXT_RIGHT,
    },
    empty: { fontSize: 14, color: colors.textMuted, textAlign: TEXT_RIGHT },
    list: { gap: spacing.sm },
    row: {
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      padding: spacing.md,
      gap: 4,
      ...cardShadow,
    },
    pressed: { opacity: 0.7 },
    rowHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    rowName: { flex: 1, fontSize: 15, fontWeight: '700', color: colors.text, textAlign: TEXT_RIGHT },
    rowMeta: { fontSize: 12, color: colors.textMuted, textAlign: TEXT_RIGHT },
    warn: { fontSize: 12, color: colors.danger, textAlign: TEXT_RIGHT },
    badge: {
      fontSize: 12,
      fontWeight: '800',
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
      borderRadius: 10,
      overflow: 'hidden',
      backgroundColor: colors.brandLight,
      color: colors.brandDark,
    },
    badgePending: { backgroundColor: colors.warning, color: '#fff' },
    badgeSent: { backgroundColor: colors.success, color: '#fff' },
  });
