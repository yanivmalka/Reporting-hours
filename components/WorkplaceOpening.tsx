/**
 * "נקודת פתיחה" בדף מקום עבודה (app/workplace.tsx): הימים והשעות שהוזנו מדו"ח שכר קודם
 * (lib/openingBalance.ts) והסכומים לתשלום מלפני נקודת הפתיחה (lib/openingDues.ts) של המקום.
 * כל שורה — קישור (‹) למסך "נקודת פתיחה", שבו מוסיפים ועורכים (רק `canEdit`).
 */
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Text } from './Text';
import { Pressable } from './Pressable';
import { FoldSection } from './FoldSection';
import { EnterChevron } from './Chevrons';
import { useOpenings } from '../lib/openingBalance';
import { dueWorkMonth, useOpeningDues } from '../lib/openingDues';
import type { Course } from '../lib/courses';
import type { Workplace } from '../lib/workplaces';
import { monthName, shortDate } from '../lib/dashboard';
import { money } from '../lib/travel';
import { todayISO } from '../lib/time';
import { useThemedStyles } from '../theme/useThemedStyles';
import { cardShadow, radius, spacing, type AppColors } from '../theme/colors';
import { TEXT_RIGHT } from '../theme/align';

export function WorkplaceOpening({ w, courses }: { w: Workplace; courses: readonly Course[] }) {
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const entries = useOpenings()
    .filter((e) => e.workplaceId === w.id)
    .sort((a, b) => b.date.localeCompare(a.date));
  const dues = useOpeningDues()
    .filter((d) => d.workplaceId === w.id)
    .sort((a, b) => a.expected.localeCompare(b.expected));
  const today = todayISO();
  const open = dues.filter((d) => !d.paidAt);
  const summary = [
    entries.length ? (entries.length === 1 ? 'נקודת פתיחה אחת' : `${entries.length} נקודות פתיחה`) : null,
    dues.length ? (open.length ? `${money(open.reduce((a, d) => a + d.amount, 0))} לתשלום` : 'כל הסכומים התקבלו') : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const go = () => router.push('/opening');

  const row = (key: string, title: string, sub: string, amount?: string, warn?: boolean) => (
    <Pressable
      key={key}
      accessibilityRole="link"
      onPress={go}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
    >
      <View style={styles.texts}>
        <Text style={styles.title}>{title}</Text>
        <Text style={[styles.sub, warn && styles.warn]}>{sub}</Text>
      </View>
      {amount ? <Text style={styles.amount}>{amount}</Text> : null}
      <EnterChevron />
    </Pressable>
  );

  return (
    <FoldSection title="נקודת פתיחה" summary={summary || 'לא הוגדרה'}>
      <View style={styles.card}>
        {entries.map((e) => {
          const c = e.courseId ? courses.find((x) => x.id === e.courseId) : undefined;
          const unit = e.basis === 'regular' ? 'ש׳' : 'ש״א';
          return row(
            e.id,
            `${shortDate(e.date)} · ${e.days === 1 ? 'יום אחד' : `${e.days} ימים`} · ${e.hours} ${unit}`,
            `הוזן ידנית${c ? ` · ${c.name}` : ''}${e.note ? ` · ${e.note}` : ''}`,
          );
        })}
        {dues.map((d) => {
          const late = !d.paidAt && d.expected < today;
          return row(
            d.id,
            `סכום מלפני נקודת הפתיחה · עבור ${monthName(dueWorkMonth(d))}${d.note ? ` · ${d.note}` : ''}`,
            d.paidAt
              ? `התקבל ${shortDate(d.paidAt)}`
              : late
                ? `מועד התשלום ${shortDate(d.expected)} עבר · טרם סומן`
                : `צפוי ${shortDate(d.expected)}`,
            money(d.amount),
            late,
          );
        })}
        {entries.length === 0 && dues.length === 0
          ? row('empty', 'לא הוגדרה נקודת פתיחה למקום הזה', 'הוספה במסך "נקודת פתיחה"')
          : null}
      </View>
    </FoldSection>
  );
}

const makeStyles = (c: AppColors) =>
  StyleSheet.create({
    card: { backgroundColor: c.surface, borderRadius: radius.md, ...cardShadow, overflow: 'hidden' },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      padding: spacing.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    texts: { flex: 1, gap: 2 },
    title: { fontSize: 14, fontWeight: '700', color: c.text, textAlign: TEXT_RIGHT },
    sub: { fontSize: 13, color: c.textMuted, textAlign: TEXT_RIGHT },
    warn: { color: c.danger },
    amount: { fontSize: 15, fontWeight: '800', color: c.text },
  });
