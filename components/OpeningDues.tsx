/**
 * "סכומים לתשלום מלפני נקודת הפתיחה" — בתוך מסך "נקודת פתיחה" (app/opening.tsx).
 * לכל מקום עבודה אפשר להגדיר כמה סכומים, כל אחד עם מועד תשלום צפוי (lib/openingDues.ts).
 * הם מופיעים בלוח הבקרה במועדי התשלום ובפירוט התשלומים, עד שמסמנים "התקבל".
 *
 * רק `canEdit` מוסיף / עורך / מוחק (המפתח אינו ב־REPORTER_KEYS). מידע כספי — עטוף
 * ב־`FinanceSection`, כך שנעילת המידע הכספי מסתירה את הסכומים ואת שדה הקלט.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { Pressable } from './Pressable';
import { Button } from './Button';
import { Checkbox } from './Checkbox';
import { FormField } from './FormField';
import { TextField } from './TextField';
import { SelectField } from './SelectField';
import { DateField } from './DatePicker';
import { EnterChevron } from './Chevrons';
import { FinanceSection } from './AppLock';
import { useConfirm } from './ConfirmDialog';
import { useToast } from './Toast';
import { useAccess } from './Access';
import {
  addOpeningDue,
  deleteOpeningDue,
  dueWorkMonth,
  prevMonthKey,
  updateOpeningDue,
  useOpeningDues,
  type OpeningDue,
  type OpeningDueDraft,
} from '../lib/openingDues';
import { activeWorkplaces, type Workplace } from '../lib/workplaces';
import { monthName, shortDate } from '../lib/dashboard';
import { money } from '../lib/travel';
import { todayISO } from '../lib/time';
import { useThemedStyles } from '../theme/useThemedStyles';
import { workplaceColor } from '../theme/workplaceColors';
import { useTheme } from '../theme/ThemeContext';
import { cardShadow, radius, spacing, type AppColors } from '../theme/colors';
import { TEXT_RIGHT } from '../theme/align';

type Form = { id: string | null; workplaceId: string; amount: string; expected: string; workMonth: string; received: boolean; paidAt: string; note: string };

/** אפשרויות "חודש העבודה": שנתיים אחורה ועד החודש הנוכחי (ועוד החודש השמור, אם ישן יותר). */
function workMonthOptions(keep: string): { value: string; label: string }[] {
  const now = new Date();
  const keys: string[] = [];
  for (let i = 0; i < 24; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  if (keep && !keys.includes(keep)) keys.push(keep);
  return keys.sort((a, b) => b.localeCompare(a)).map((k) => ({ value: k, label: monthName(k) }));
}

const parseAmount = (s: string) => {
  const n = Number(s.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};

export function OpeningDues({ workplaces }: { workplaces: readonly Workplace[] }) {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const { canEdit } = useAccess();
  const confirm = useConfirm();
  const { showToast } = useToast();
  const dues = useOpeningDues();
  const [form, setForm] = useState<Form | null>(null);
  const [tried, setTried] = useState(false);

  const wpById = new Map(workplaces.map((w) => [w.id, w]));
  const choices = activeWorkplaces([...workplaces]);

  const startNew = () => {
    setTried(false);
    setForm({
      id: null,
      workplaceId: choices[0]?.id ?? '',
      amount: '',
      expected: todayISO(),
      // ברירת מחדל: החודש הקודם — סכום מלפני נקודת הפתיחה הוא בדרך כלל על עבודה שכבר הסתיימה
      workMonth: prevMonthKey(todayISO().slice(0, 7)),
      received: false,
      paidAt: todayISO(),
      note: '',
    });
  };
  const startEdit = (d: OpeningDue) => {
    setTried(false);
    setForm({
      id: d.id,
      workplaceId: d.workplaceId,
      amount: String(d.amount),
      expected: d.expected,
      workMonth: dueWorkMonth(d),
      received: !!d.paidAt,
      paidAt: d.paidAt ?? todayISO(),
      note: d.note ?? '',
    });
  };

  const amount = form ? parseAmount(form.amount) : 0;
  const errors = form
    ? {
        workplace: !form.workplaceId ? 'יש לבחור מקום עבודה' : undefined,
        amount: !(amount > 0) ? 'יש להזין סכום גדול מ־0' : undefined,
      }
    : {};
  const invalid = Object.values(errors).some(Boolean);

  const save = async () => {
    if (!form) return;
    setTried(true);
    if (invalid) return;
    const draft: OpeningDueDraft = {
      workplaceId: form.workplaceId,
      amount,
      expected: form.expected,
      workMonth: form.workMonth,
      ...(form.received ? { paidAt: form.paidAt } : {}),
      ...(form.note.trim() ? { note: form.note.trim() } : {}),
    };
    if (form.id) await updateOpeningDue(form.id, draft);
    else await addOpeningDue(draft);
    setForm(null);
    showToast('הסכום נשמר');
  };

  const remove = (d: OpeningDue) =>
    confirm({
      title: 'מחיקת הסכום',
      message: 'הסכום יוסר ממועדי התשלום בלוח הבקרה.',
      confirmLabel: 'מחיקה',
      destructive: true,
      onConfirm: async () => {
        await deleteOpeningDue(d.id);
        setForm(null);
      },
    });

  const sorted = [...dues].sort((a, b) => a.expected.localeCompare(b.expected));
  const today = todayISO();

  return (
    <FinanceSection>
      <View style={styles.card}>
        <Text style={styles.title}>סכומים לתשלום מלפני נקודת הפתיחה</Text>
        <Text style={styles.sub}>
          כסף שכבר מגיע לך על עבודה מלפני שהתחלת עם המערכת ועוד לא התקבל. אפשר להגדיר כמה סכומים לכל
          מקום עבודה, כל אחד עם חודש העבודה שהוא משולם עליו ומועד תשלום צפוי. הם מופיעים בלוח הבקרה —
          ״לפי חודש עבודה״ בחודש העבודה, ״לפי מועד תשלום״ בחודש המועד — עד שמסמנים ״התקבל״. הסכום הוא מה שצפוי להתקבל בפועל — בלי חישוב מס נוסף.
        </Text>
      </View>

      {form ? (
        <View style={styles.card}>
          <Text style={styles.title}>{form.id ? 'עריכת סכום' : 'סכום חדש'}</Text>
          <FormField label="מקום עבודה" error={tried ? errors.workplace : undefined}>
            <SelectField<string>
              value={form.workplaceId}
              title="מקום עבודה"
              options={(form.id && !choices.some((w) => w.id === form.workplaceId) && wpById.get(form.workplaceId)
                ? [...choices, wpById.get(form.workplaceId) as Workplace]
                : choices
              ).map((w) => ({ value: w.id, label: w.name, color: workplaceColor(colors, w) }))}
              onChange={(id) => setForm({ ...form, workplaceId: id })}
            />
          </FormField>
          <FormField label="סכום (₪)" error={tried ? errors.amount : undefined}>
            <TextField numeric value={form.amount} onChangeText={(t) => setForm({ ...form, amount: t })} placeholder="0" invalid={tried && !!errors.amount} />
          </FormField>
          <FormField
            label="חודש עבודה"
            hint="החודש שהסכום משולם עליו — בלוח הבקרה ״לפי חודש עבודה״ הסכום נספר בחודש הזה"
          >
            <SelectField<string>
              value={form.workMonth}
              title="חודש עבודה"
              options={workMonthOptions(form.workMonth)}
              onChange={(workMonth) => setForm({ ...form, workMonth })}
            />
          </FormField>
          <FormField label="מועד תשלום צפוי">
            <DateField value={form.expected} onChange={(expected) => setForm({ ...form, expected })} />
          </FormField>
          <Checkbox
            checked={form.received}
            onChange={(received) => setForm({ ...form, received })}
            label="הסכום התקבל"
            hint="מסמן שהתשלום כבר הגיע"
          />
          {form.received ? (
            <FormField label="התקבל בתאריך">
              <DateField value={form.paidAt} onChange={(paidAt) => setForm({ ...form, paidAt })} />
            </FormField>
          ) : null}
          <FormField label="הערה">
            <TextField value={form.note} onChangeText={(t) => setForm({ ...form, note: t })} placeholder="למשל: משכורת ספטמבר" />
          </FormField>
          <Button label="שמירה" onPress={() => void save()} />
          <Button label="ביטול" variant="secondary" onPress={() => setForm(null)} />
          {form.id ? (
            <Button
              label="מחיקת הסכום"
              variant="dangerLink"
              icon="trash-can-outline"
              onPress={() => {
                const d = dues.find((x) => x.id === form.id);
                if (d) remove(d);
              }}
            />
          ) : null}
        </View>
      ) : null}

      {sorted.length === 0 && !form ? <Text style={styles.empty}>עדיין לא הוגדרו סכומים לתשלום.</Text> : null}

      {sorted.map((d) => {
        const w = wpById.get(d.workplaceId);
        const status = d.paidAt
          ? `התקבל ${shortDate(d.paidAt)}`
          : d.expected < today
            ? `מועד התשלום עבר (${shortDate(d.expected)}) · טרם סומן`
            : `צפוי ${shortDate(d.expected)}`;
        return (
          <Pressable
            key={d.id}
            disabled={!canEdit}
            onPress={() => startEdit(d)}
            style={({ pressed }) => [
              styles.tile,
              w ? { borderStartWidth: 4, borderStartColor: workplaceColor(colors, w) } : null,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.tileTexts}>
              <Text style={styles.tileTitle}>{w?.name ?? 'מקום עבודה שנמחק'}</Text>
              <Text style={styles.sub}>עבור {monthName(dueWorkMonth(d))}</Text>
              <Text style={[styles.sub, !d.paidAt && d.expected < today && styles.warn]}>{status}</Text>
              {d.note ? <Text style={styles.sub}>{d.note}</Text> : null}
            </View>
            <Text style={styles.amount}>{money(d.amount)}</Text>
            {canEdit ? <EnterChevron /> : null}
          </Pressable>
        );
      })}

      {canEdit && !form ? (
        choices.length ? (
          <Button label="הוספת סכום לתשלום" icon="plus" onPress={startNew} />
        ) : (
          <Text style={styles.empty}>כדי להגדיר סכום לתשלום צריך קודם מקום עבודה.</Text>
        )
      ) : null}
      {confirm.dialog}
    </FinanceSection>
  );
}

const makeStyles = (colors: AppColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      padding: spacing.md,
      gap: spacing.sm,
      ...cardShadow,
    },
    title: { fontSize: 16, fontWeight: '800', color: colors.text, textAlign: TEXT_RIGHT },
    sub: { fontSize: 13, color: colors.textMuted, textAlign: TEXT_RIGHT },
    warn: { color: colors.danger },
    empty: { fontSize: 14, color: colors.textMuted, textAlign: 'center', paddingVertical: spacing.sm },
    tile: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      padding: spacing.md,
      ...cardShadow,
    },
    tileTexts: { flex: 1, gap: 2 },
    tileTitle: { fontSize: 15, fontWeight: '700', color: colors.text, textAlign: TEXT_RIGHT },
    amount: { fontSize: 15, fontWeight: '800', color: colors.text },
    pressed: { opacity: 0.7 },
  });
