/**
 * סכומים לתשלום מלפני נקודת הפתיחה — כסף שכבר מגיע לך על עבודה שנעשתה לפני
 * שהתחלת לעבוד עם המערכת, ועדיין לא התקבל (lib/openingBalance.ts מזינה *שעות*
 * שנספרות בצפי; כאן מזינים *סכום* ומועד תשלום צפוי).
 *
 * לכל מקום עבודה אפשר להגדיר כמה סכומים, כל אחד עם מועד תשלום צפוי משלו. הסכום
 * הוא מה שצפוי להתקבל בפועל (נטו, אחרי מס) — לא מחושב מחדש ולא מנוכה לו מס.
 * בלוח הבקרה כל סכום מוצג כתשלום במועדי התשלום ובפירוט התשלומים
 * (`duePayments` ב־lib/forecast.ts), עד שמסמנים אותו כהתקבל.
 *
 * מאגר קטן ברמת המודול (כמו lib/openingBalance.ts): `getOpeningDues()`; מסך שמציג
 * אותו טוען מחדש עם שאר הנתונים (`loadOpeningDues()` בתוך `useScreenData`).
 */
import { useSyncExternalStore } from 'react';
import { readJSON, writeJSON } from './storage';
import { KEYS } from './keys';

export type OpeningDue = {
  id: string;
  workplaceId: string;
  /** הסכום שצפוי להתקבל (₪) */
  amount: number;
  /** מועד התשלום הצפוי ("YYYY-MM-DD") */
  expected: string;
  /** תאריך הקבלה בפועל, אם סומן ("YYYY-MM-DD") */
  paidAt?: string;
  /**
   * חודש העבודה שהסכום משולם עליו ("YYYY-MM") — בלוח הבקרה "לפי חודש עבודה" הסכום
   * נספר בחודש הזה (ולא בחודש המועד). חסר (סכום ישן) — החודש שלפני מועד התשלום (`dueWorkMonth`).
   */
  workMonth?: string;
  /** הערה חופשית — למשל "משכורת ספטמבר" */
  note?: string;
  createdAt: number;
};

export type OpeningDueDraft = Omit<OpeningDue, 'id' | 'createdAt'>;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** החודש שלפני ("YYYY-MM"). */
export function prevMonthKey(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** חודש העבודה של הסכום — מה שהוגדר, ובסכום ישן בלי הגדרה — החודש שלפני מועד התשלום. */
export function dueWorkMonth(d: Pick<OpeningDue, 'workMonth' | 'expected'>): string {
  return d.workMonth && MONTH.test(d.workMonth) ? d.workMonth : prevMonthKey(d.expected.slice(0, 7));
}

/**
 * החודש ("YYYY-MM") שבו הסכום נספר בלוח הבקרה: "לפי חודש עבודה" — חודש העבודה שלו;
 * "לפי מועד תשלום" — חודש המועד הצפוי.
 */
export function dueMonthKey(d: Pick<OpeningDue, 'workMonth' | 'expected'>, mode: 'work' | 'pay'): string {
  return mode === 'work' ? dueWorkMonth(d) : d.expected.slice(0, 7);
}

let value: OpeningDue[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function clean(list: unknown): OpeningDue[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter(
      (e): e is OpeningDue =>
        !!e &&
        typeof e.id === 'string' &&
        typeof e.workplaceId === 'string' &&
        typeof e.amount === 'number' &&
        Number.isFinite(e.amount) &&
        e.amount > 0 &&
        ISO.test(e.expected ?? ''),
    )
    .map((e) => ({
      ...e,
      paidAt: e.paidAt && ISO.test(e.paidAt) ? e.paidAt : undefined,
      workMonth: e.workMonth && MONTH.test(e.workMonth) ? e.workMonth : undefined,
    }));
}

/** טעינה מהאחסון — מעדכנת גם את המאגר שלוח הבקרה קורא ממנו. */
export async function loadOpeningDues(): Promise<OpeningDue[]> {
  const next = clean(await readJSON<unknown>(KEYS.openingDues, []));
  if (JSON.stringify(next) !== JSON.stringify(value)) {
    value = next;
    emit();
  }
  return value;
}

void loadOpeningDues();

export function getOpeningDues(): readonly OpeningDue[] {
  return value;
}

export function useOpeningDues(): readonly OpeningDue[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => value,
    () => value,
  );
}

export async function saveOpeningDues(list: readonly OpeningDue[]): Promise<void> {
  value = clean(list);
  emit();
  await writeJSON(KEYS.openingDues, value);
}

export async function addOpeningDue(draft: OpeningDueDraft): Promise<OpeningDue> {
  const entry: OpeningDue = {
    ...draft,
    id: `od-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
  };
  await saveOpeningDues([...(await loadOpeningDues()), entry]);
  return entry;
}

export async function updateOpeningDue(id: string, draft: OpeningDueDraft): Promise<void> {
  const list = await loadOpeningDues();
  await saveOpeningDues(list.map((e) => (e.id === id ? { ...e, ...draft, id, createdAt: e.createdAt } : e)));
}

export async function deleteOpeningDue(id: string): Promise<void> {
  await saveOpeningDues((await loadOpeningDues()).filter((e) => e.id !== id));
}
