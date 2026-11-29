import { describe, expect, it } from 'vitest';
import { dayAtEdge } from '../components/journal/scrollDay';

const item = (date: string, y: number, h = 100) => ({ date, y, bottom: y + h });

describe('dayAtEdge', () => {
  it('יום עם כמה דיווחים נבחר כשהאחרון שלו נחשף, לפני שהראשון מגיע לראש', () => {
    // 22/11: דיווח ראשון חבוי מתחת לפס (y=-200), שני מוצג במלואו; 19/11 מתחתיו.
    const items = [item('2026-11-22', -200), item('2026-11-22', 30), item('2026-11-19', 200)];
    expect(dayAtEdge(items, 0)).toBe('2026-11-22');
  });
  it('אחרי שגם הדיווח השני נגלל החוצה — היום הבא', () => {
    const items = [item('2026-11-22', -200), item('2026-11-22', -60), item('2026-11-19', 40)];
    expect(dayAtEdge(items, 0)).toBe('2026-11-19');
  });
  it('אריח גבוה מהמסך — הראשון שנראה בחלקו', () => {
    expect(dayAtEdge([item('2026-11-22', -300, 900), item('2026-11-19', -1200, 100)], 0)).toBe('2026-11-22');
  });
  it('בלי פריטים — כלום', () => {
    expect(dayAtEdge([], 0)).toBeNull();
  });
});
