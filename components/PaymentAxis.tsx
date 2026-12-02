/**
 * ציר מועדי התשלום — החלק העליון של כרטיס "תשלומים" בלוח הבקרה (`PaymentLedger`), מעל
 * הפירוט. לכל תשלום נקודה בתאריך הצפוי, בצבע מקום העבודה — טבעת: צפוי · מלאה: שולם בזמן ·
 * מלאה עם מסגרת אדומה: שולם באיחור · טבעת אדומה: עבר המועד ולא סומן. תאריכים מוקדמים
 * מימין (RTL). הרשימה שהייתה מתחת לציר אוחדה עם הפירוט (2.12.2026).
 */
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { isoDate } from '../lib/dashboard';
import type { ReactNode } from 'react';
import { paymentKey, type ScheduledPayment } from '../lib/forecast';
import { useTheme } from '../theme/ThemeContext';
import { useThemedStyles } from '../theme/useThemedStyles';
import { workplaceColor } from '../theme/workplaceColors';
import { spacing, type AppColors } from '../theme/colors';

const MONTHS = ['ינו׳', 'פבר׳', 'מרץ', 'אפר׳', 'מאי', 'יוני', 'יולי', 'אוג׳', 'ספט׳', 'אוק׳', 'נוב׳', 'דצמ׳'];
const DAY = 86_400_000;
const t = (iso: string) => new Date(`${iso}T12:00:00`).getTime();

const DOT = 12;
/** מרווח אנכי בין נקודות באותו טור */
const STEP = 9;
/** עד כמה נקודות בטור; מעבר לזה — "+N" */
const MAX_STACK = 4;
const dm = (iso: string) => `${Number(iso.slice(8))}.${Number(iso.slice(5, 7))}`;

export function PaymentAxis({
  payments,
  from,
  to,
  today,
}: {
  payments: readonly ScheduledPayment[];
  from: string;
  to: string;
  today: string;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const span = t(to) - t(from) || DAY;
  const pos = (iso: string) => Math.min(100, Math.max(0, ((t(iso) - t(from)) / span) * 100));

  // טור לכל תאריך (או תאריכים קרובים, פחות מ־3% זה מזה): הנקודות נערמות בו, עד MAX_STACK.
  const columns = useMemo(() => {
    const cols: { x: number; list: ScheduledPayment[] }[] = [];
    for (const p of payments) {
      const x = pos(p.expected);
      const col = cols.find((c) => Math.abs(c.x - x) < 3);
      if (col) col.list.push(p);
      else cols.push({ x, list: [p] });
    }
    // עבר המועד / באיחור — בראש הטור, כדי שיבלטו.
    const rank = { overdue: 0, paidLate: 1, upcoming: 2, paidOnTime: 3 } as const;
    for (const c of cols) c.list.sort((a, b) => rank[a.state] - rank[b.state]);
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payments, from, to]);
  const tallest = Math.min(MAX_STACK, Math.max(1, ...columns.map((c) => c.list.length)));
  const trackHeight = DOT + (tallest - 1) * STEP + 14;
  const ticks: { iso: string; label: string }[] = [];
  for (let d = new Date(t(from)); isoDate(d) <= to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    ticks.push({ iso: isoDate(d), label: MONTHS[d.getMonth()] });
  }

  const dotStyle = (p: ScheduledPayment) => {
    const c = workplaceColor(colors, p.workplace);
    switch (p.state) {
      case 'paidOnTime':
        return { backgroundColor: c, borderColor: c };
      case 'paidLate':
        return { backgroundColor: c, borderColor: colors.danger };
      case 'overdue':
        return { backgroundColor: colors.surface, borderColor: colors.danger };
      default:
        return { backgroundColor: colors.surface, borderColor: c };
    }
  };

  return (
    <View style={styles.wrap}>
      {/* מיקום אופקי בשורה (spacer ברוחב האחוז) — כך הכיוון זהה לשאר הממשק (RTL) בכל פלטפורמה. */}
      <View style={[styles.track, { height: trackHeight }]}>
        <View style={styles.axis} />
        {ticks.map((k) => (
          <At key={k.iso} x={pos(k.iso)} style={styles.bottom}>
            <View style={styles.tick} />
          </At>
        ))}
        {today >= from && today <= to ? (
          <At x={pos(today)} style={styles.fill}>
            <View style={styles.todayLine} />
          </At>
        ) : null}
        {columns.map((c) => (
          <At key={c.x} x={c.x} style={styles.bottom}>
            <View style={styles.column}>
              {c.list.length > MAX_STACK ? (
                <Text style={styles.more}>+{c.list.length - (MAX_STACK - 1)}</Text>
              ) : null}
              {c.list
                .slice(0, c.list.length > MAX_STACK ? MAX_STACK - 1 : MAX_STACK)
                .reverse()
                .map((p, i) => (
                  <View
                    key={paymentKey(p)}
                    style={[styles.dot, dotStyle(p), i > 0 && { marginTop: STEP - DOT }]}
                    accessibilityLabel={`${p.workplace.name} ${dm(p.expected)}`}
                  />
                ))}
            </View>
          </At>
        ))}
      </View>
      <View style={styles.labels}>
        {ticks.map((k) => (
          <At key={k.iso} x={pos(k.iso)} style={styles.top}>
            <Text style={styles.tickLabel}>{k.label}</Text>
          </At>
        ))}
      </View>
      <View style={styles.labels}>
        {today >= from && today <= to ? (
          <At x={pos(today)} style={styles.top}>
            <Text style={styles.todayLabel}>היום {dm(today)}</Text>
          </At>
        ) : null}
      </View>

      <View style={styles.legend}>
        <Legend style={{ backgroundColor: colors.surface, borderColor: colors.textMuted }} label="צפוי" />
        <Legend style={{ backgroundColor: colors.textMuted, borderColor: colors.textMuted }} label="התקבל" />
        <Legend style={{ backgroundColor: colors.textMuted, borderColor: colors.danger }} label="התקבל באיחור" />
        <Legend style={{ backgroundColor: colors.surface, borderColor: colors.danger }} label="לא סומן" />
      </View>
    </View>
  );

  /** תוכן שממוקם ב־x% מתחילת הציר (מימין ב־RTL). */
  function At({ x, style, children }: { x: number; style: object; children: ReactNode }) {
    return (
      <View style={[styles.at, style]} pointerEvents="none">
        <View style={{ width: `${x}%` }} />
        <View style={styles.anchor}>{children}</View>
      </View>
    );
  }

  function Legend({ style, label }: { style: object; label: string }) {
    return (
      <View style={styles.legendItem}>
        <View style={[styles.legendDot, style]} />
        <Text style={styles.legendText}>{label}</Text>
      </View>
    );
  }
}

const makeStyles = (colors: AppColors) =>
  StyleSheet.create({
    wrap: { gap: spacing.sm },
    track: { position: 'relative', marginHorizontal: DOT, marginTop: spacing.xs },
    axis: { position: 'absolute', start: 0, end: 0, bottom: 0, height: 2, backgroundColor: colors.border },
    at: { position: 'absolute', start: 0, end: 0, flexDirection: 'row' },
    bottom: { bottom: 0, alignItems: 'flex-end' },
    top: { top: 0 },
    fill: { top: -4, bottom: 0 },
    // עוגן ברוחב 0: התוכן ממורכז סביב הנקודה
    anchor: { width: 0, alignItems: 'center', overflow: 'visible' },
    tick: { width: 1, height: 8, backgroundColor: colors.textMuted, opacity: 0.5 },
    todayLine: { flex: 1, width: 2, backgroundColor: colors.brandDark },
    column: { alignItems: 'center', marginBottom: 6, width: 30 },
    more: { fontSize: 10, fontWeight: '700', color: colors.textMuted, marginBottom: 1 },
    dot: { width: DOT, height: DOT, borderRadius: DOT / 2, borderWidth: 2.5 },
    labels: { position: 'relative', height: 16, marginHorizontal: DOT },
    tickLabel: { width: 40, textAlign: 'center', fontSize: 11, color: colors.textMuted },
    todayLabel: { width: 70, textAlign: 'center', fontSize: 11, fontWeight: '700', color: colors.brandDark },
    legend: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
    legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    legendDot: { width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
    legendText: { fontSize: 11, color: colors.textMuted },
  });
