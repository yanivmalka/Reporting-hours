/**
 * כרטיס "תשלומים" בלוח הבקרה, בתחתית רשימת המקומות: ציר מועדי התשלום (`PaymentAxis`)
 * ומתחתיו פירוט בסגנון "תנועות בחשבון" (עו"ש) — שורה לכל תשלום מהחדש לישן, תאריך ומקום
 * העבודה מימין, הסכום משמאל ומתחתיו המצטבר בתקופה. פס "היום" מפריד בין מה שלפניך לבין
 * מה שכבר עבר.
 *
 * הסכום לפי המצב: ירוק — התקבל; בצבע המערכת — ממתין לתשלום (התקופה הסתיימה, הסכום כפי
 * שדווח); אפור עם "~" — צפי (תקופה שלא הסתיימה, לפי התכנון); אדום — עבר המועד ולא סומן.
 * לחיצה — דוח השכר, רק לתקופה שהסתיימה (דוח עתידי רק היה מתריע על דיווחים חסרים).
 * בסוף הרשימה "הצג עוד" — מעבר לרמה רחבה יותר (חודש ← סמסטר ← שנה) בפירוט בלבד.
 * (איחוד "מועדי תשלום" ו"פירוט תשלומים" — בקשת המשתמש 2.12.2026.)
 */
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Text } from './Text';
import { Pressable } from './Pressable';
import { EnterChevron, FoldChevron } from './Chevrons';
import { PaymentAxis } from './PaymentAxis';
import { paymentKey, type ScheduledPayment } from '../lib/forecast';
import { paymentLedger, type LedgerRow } from '../lib/paymentLedger';
import { periodTitle } from '../lib/payroll';
import { money } from '../lib/travel';
import { AMOUNT_MODE_LABEL, useAmountMode } from '../lib/amountMode';
import { useTheme } from '../theme/ThemeContext';
import { useThemedStyles } from '../theme/useThemedStyles';
import { workplaceColor } from '../theme/workplaceColors';
import { cardShadow, radius, spacing, type AppColors } from '../theme/colors';
import { TEXT_RIGHT } from '../theme/align';

const dmy = (iso: string) => `${Number(iso.slice(8))}.${Number(iso.slice(5, 7))}.${iso.slice(0, 4)}`;

/** רמת תצוגה: התקופה שבתצוגה, ואחריה רמות רחבות יותר ל"הצג עוד". */
export type PaymentLevel = {
  /** שם התקופה ("נובמבר 2026", "סמסטר א׳ 2026–27", "כל 2026") */
  label: string;
  from: string;
  to: string;
  list: readonly ScheduledPayment[];
};

export function PaymentLedger({ levels, today }: { levels: readonly PaymentLevel[]; today: string }) {
  const [open, setOpen] = useState(true);
  const [level, setLevel] = useState(0);
  const router = useRouter();
  const amountMode = useAmountMode();
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const cur = levels[Math.min(level, levels.length - 1)];
  const payments = cur.list;
  const { rows, todayIndex } = useMemo(
    () => paymentLedger(payments, today, (p) => (p.paidAt || amountMode === 'net' ? p.amount : p.gross)),
    [payments, today, amountMode],
  );
  // הרמה הבאה שיש בה יותר תשלומים (רמה בלי תוספת מדלגים עליה).
  const next = levels.findIndex((l, i) => i > level && l.list.length > payments.length);
  const total = rows.reduce((n, r) => n + r.amount, 0);

  const status = (r: LedgerRow) => {
    switch (r.kind) {
      case 'received':
        return r.payment.daysLate > 0 ? `התקבל · באיחור ${r.payment.daysLate} ימים` : 'התקבל';
      case 'overdue':
        return `טרם סומן · ${r.payment.daysLate} ימים אחרי המועד`;
      case 'pending':
        return r.date === today ? 'ממתין לתשלום · צפוי היום' : 'ממתין לתשלום';
      default:
        return 'צפי · לפי התכנון';
    }
  };

  const amountStyle = (r: LedgerRow) =>
    r.kind === 'received'
      ? styles.received
      : r.kind === 'overdue'
        ? styles.overdue
        : r.kind === 'pending'
          ? styles.pending
          : styles.planned;

  const todayMark = (
    <View key="today" style={styles.todayRow} accessibilityLabel={`היום ${dmy(today)}`}>
      <View style={styles.todayLine} />
      <View style={styles.todayChip}>
        <Text style={styles.todayText}>היום · {dmy(today)}</Text>
      </View>
      <View style={styles.todayLine} />
    </View>
  );

  const items = rows.map((r) => {
    const body = (
      <>
        <View style={styles.texts}>
          <Text style={styles.date}>{dmy(r.date)}</Text>
          <Text style={styles.name} numberOfLines={1}>
            {r.payment.workplace.name}
          </Text>
          <Text style={[styles.sub, r.kind === 'overdue' && styles.warn]} numberOfLines={1}>
            {`${
              r.payment.due
                ? `מלפני נקודת הפתיחה${r.payment.due.note ? ` · ${r.payment.due.note}` : ''}`
                : `שכר ${periodTitle(r.payment.period)}`
            } · ${status(r)}`}
          </Text>
        </View>
        <View style={styles.amounts}>
          <Text style={[styles.amount, amountStyle(r)]}>
            {r.kind === 'planned' ? `~${money(r.amount)}` : money(r.amount)}
          </Text>
          <Text style={styles.running}>מצטבר {money(r.running)}</Text>
        </View>
      </>
    );
    const rowStyle = [
      styles.row,
      { borderStartColor: workplaceColor(colors, r.payment.workplace) },
      !r.past && styles.futureRow,
    ];
    if (!r.linkable) {
      // תקופה שלא הסתיימה — בלי מעבר לדוח השכר; מקום כמו החץ, כדי שהסכומים יישארו בטור.
      return (
        <View key={paymentKey(r.payment)} style={rowStyle}>
          {body}
          <View style={styles.chevronSpace} />
        </View>
      );
    }
    return (
      <Pressable
        key={paymentKey(r.payment)}
        accessibilityRole="button"
        onPress={() =>
          r.payment.due
            ? router.push('/opening')
            : router.push({ pathname: '/payroll-report', params: { wp: r.payment.workplace.id, start: r.payment.period.start } })
        }
        style={({ pressed }) => [...rowStyle, pressed && styles.pressed]}
      >
        {body}
        <EnterChevron size={16} />
      </Pressable>
    );
  });
  if (rows.length) items.splice(todayIndex, 0, todayMark);

  return (
    <View style={styles.card}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={styles.head}
      >
        <View style={styles.headTexts}>
          <Text style={styles.title}>תשלומים</Text>
          <Text style={styles.summary} numberOfLines={2}>
            {payments.length === 0
              ? `${cur.label} · אין תשלומים בתקופה`
              : `${cur.label} · ${payments.length} תשלומים · ${money(total)} ${AMOUNT_MODE_LABEL[amountMode]}`}
          </Text>
        </View>
        <FoldChevron open={open} color={colors.textMuted} />
      </Pressable>
      {open ? (
        <>
          {payments.length ? <PaymentAxis payments={payments} from={cur.from} to={cur.to} today={today} /> : null}
          <View>{items}</View>
          {payments.length === 0 ? <Text style={styles.empty}>אין תשלומים צפויים בתקופה הזו.</Text> : null}
          <View style={styles.moreRow}>
            {next > 0 ? (
              <Pressable onPress={() => setLevel(next)} accessibilityRole="button" hitSlop={6}>
                <Text style={styles.more}>{`הצג עוד · ${levels[next].label} (${levels[next].list.length})`}</Text>
              </Pressable>
            ) : null}
            {level > 0 ? (
              <Pressable onPress={() => setLevel(0)} accessibilityRole="button" hitSlop={6}>
                <Text style={styles.less}>{`חזרה ל${levels[0].label}`}</Text>
              </Pressable>
            ) : null}
          </View>
          <Text style={styles.note}>{`${AMOUNT_MODE_LABEL[amountMode]} · תשלום שהתקבל — הסכום בפועל · ~ צפי לפי התכנון`}</Text>
        </>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: AppColors) =>
  StyleSheet.create({
    card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm, ...cardShadow },
    head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 40 },
    headTexts: { flex: 1, minWidth: 0 },
    title: { fontSize: 16, fontWeight: '800', color: colors.text, textAlign: TEXT_RIGHT },
    summary: { fontSize: 12, color: colors.textMuted, textAlign: TEXT_RIGHT },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      minHeight: 64,
      paddingVertical: spacing.sm,
      paddingStart: spacing.sm,
      borderStartWidth: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    futureRow: { backgroundColor: colors.background },
    pressed: { opacity: 0.7 },
    texts: { flex: 1, minWidth: 0 },
    date: { fontSize: 12, color: colors.textMuted, textAlign: TEXT_RIGHT },
    name: { fontSize: 15, fontWeight: '700', color: colors.text, textAlign: TEXT_RIGHT },
    sub: { fontSize: 12, color: colors.textMuted, textAlign: TEXT_RIGHT },
    warn: { color: colors.dangerText },
    amounts: { alignItems: 'flex-end' },
    amount: { fontSize: 18, fontWeight: '800' },
    received: { color: colors.success },
    pending: { color: colors.brandDark },
    planned: { color: colors.textMuted, fontWeight: '600' },
    overdue: { color: colors.dangerText },
    running: { fontSize: 11, color: colors.textMuted },
    chevronSpace: { width: 16 },
    todayRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xs },
    todayLine: { flex: 1, height: 2, backgroundColor: colors.brandDark },
    todayChip: { backgroundColor: colors.brandDark, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 2 },
    todayText: { fontSize: 12, fontWeight: '700', color: colors.textOnBrand },
    empty: { fontSize: 13, color: colors.textMuted, textAlign: TEXT_RIGHT },
    moreRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md },
    more: { fontSize: 13, fontWeight: '700', color: colors.brand, textAlign: TEXT_RIGHT },
    less: { fontSize: 13, color: colors.textMuted, textAlign: TEXT_RIGHT },
    note: { fontSize: 11, color: colors.textMuted, textAlign: TEXT_RIGHT },
  });
