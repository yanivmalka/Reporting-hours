/**
 * טקסטים קצרים למסך הבית וליומן: כמה זמן עד מפגש של היום שעוד לא התחיל,
 * והדיווח האחרון שנשמר. טהור — בלי תלות בזמן הנוכחי (מקבל אותו).
 */
import type { WorkReport } from './reports';

/**
 * מפגש של היום שעוד לא התחיל — במקום "ממתין לדיווח" (שנשמע כמו חוב):
 * עד רבע שעה — "בקרוב"; עד שעה — "בעוד N דק׳"; אחרת — "בעוד שעה / שעתיים / N שע׳".
 * `startMin` / `nowMin` — דקות מתחילת היממה.
 */
export function startsInLabel(startMin: number, nowMin: number): string {
  const diff = startMin - nowMin;
  if (diff <= 15) return 'בקרוב';
  if (diff < 60) return `בעוד ${Math.round(diff / 5) * 5} דק׳`;
  const h = Math.max(1, Math.round(diff / 60));
  if (h === 1) return 'בעוד שעה';
  if (h === 2) return 'בעוד שעתיים';
  return `בעוד ${h} שע׳`;
}

/** הדיווח של יום העבודה המאוחר ביותר (באותו יום — המפגש המאוחר). null אם אין. */
export function lastReport(reports: readonly WorkReport[], today?: string): WorkReport | null {
  let best: WorkReport | null = null;
  for (const r of reports) {
    if (today && r.date > today) continue; // דיווח עתידי (שגוי) לא נחשב "אחרון"
    if (!best || r.date > best.date || (r.date === best.date && r.start > best.start)) best = r;
  }
  return best;
}

const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

/** "היום" / "אתמול" / "יום רביעי 2.12" — לשורת הדיווח האחרון. */
export function reportDayLabel(date: string, today: string, yesterday: string): string {
  if (date === today) return 'היום';
  if (date === yesterday) return 'אתמול';
  const [y, m, d] = date.split('-').map(Number);
  return `יום ${WEEKDAYS[new Date(y, m - 1, d).getDay()]} ${d}.${m}`;
}
