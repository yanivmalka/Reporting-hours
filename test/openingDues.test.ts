import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, describe, expect, it } from 'vitest';
import { duePayments, forecastYear, paymentKey, paymentSchedule } from '../lib/forecast';
import { addOpeningDue, deleteOpeningDue, loadOpeningDues, saveOpeningDues, updateOpeningDue } from '../lib/openingDues';
import type { Workplace } from '../lib/workplaces';

const day = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
const wp = { id: 'w1', name: 'מכללה', rate: 100, paymentType: 'hourly', payday: 1, payBasis: 'academic' } as Workplace;
const wp2 = { ...wp, id: 'w2', name: 'אוניברסיטה' } as Workplace;

beforeEach(async () => {
  await AsyncStorage.clear();
  await saveOpeningDues([]);
});

describe('סכומים לתשלום מלפני נקודת הפתיחה', () => {
  it('אפשר להגדיר כמה סכומים לאותו מקום, לערוך ולמחוק', async () => {
    const a = await addOpeningDue({ workplaceId: 'w1', amount: 1500, expected: '2026-12-10' });
    await addOpeningDue({ workplaceId: 'w1', amount: 700, expected: '2026-12-10', note: 'חלק שני' });
    expect(await loadOpeningDues()).toHaveLength(2);
    await updateOpeningDue(a.id, { workplaceId: 'w1', amount: 1600, expected: '2026-12-15', paidAt: '2026-12-16' });
    expect((await loadOpeningDues()).find((d) => d.id === a.id)).toMatchObject({ amount: 1600, paidAt: '2026-12-16' });
    await deleteOpeningDue(a.id);
    expect(await loadOpeningDues()).toHaveLength(1);
  });

  it('סכום לא תקין או תאריך שגוי נזרקים בטעינה', async () => {
    await saveOpeningDues([
      { id: 'x', workplaceId: 'w1', amount: 0, expected: '2026-12-10', createdAt: 1 },
      { id: 'y', workplaceId: 'w1', amount: 50, expected: 'לא תאריך', createdAt: 1 },
      { id: 'z', workplaceId: 'w1', amount: 50, expected: '2026-12-10', createdAt: 1 },
    ]);
    expect((await loadOpeningDues()).map((d) => d.id)).toEqual(['z']);
  });

  it('מופיעים בציר התשלומים לפי המועד הצפוי, בלי מס, עם מפתח ייחודי לכל סכום', async () => {
    await addOpeningDue({ workplaceId: 'w1', amount: 1000, expected: '2026-12-10' });
    await addOpeningDue({ workplaceId: 'w1', amount: 500, expected: '2026-12-10' });
    await addOpeningDue({ workplaceId: 'w2', amount: 300, expected: '2027-02-01' });
    const list = paymentSchedule([{ ...wp, taxPercent: 10 } as Workplace, wp2], [], [], {}, 'academic', '2026-12-01', '2026-12-31', day('2026-12-01'));
    expect(list.map((p) => [p.amount, p.gross, p.taxPercent, p.estimate, p.state])).toEqual([
      [1000, 1000, 0, true, 'upcoming'],
      [500, 500, 0, true, 'upcoming'],
    ]);
    expect(new Set(list.map(paymentKey)).size).toBe(2);
    expect(list.every((p) => p.due)).toBe(true);
  });

  it('מצבי תשלום: עבר המועד ולא סומן · התקבל בזמן · התקבל באיחור', () => {
    const dues = [
      { id: 'a', workplaceId: 'w1', amount: 100, expected: '2026-12-01', createdAt: 1 },
      { id: 'b', workplaceId: 'w1', amount: 200, expected: '2026-12-02', paidAt: '2026-12-02', createdAt: 1 },
      { id: 'c', workplaceId: 'w1', amount: 300, expected: '2026-12-03', paidAt: '2026-12-08', createdAt: 1 },
    ];
    const list = duePayments([wp], '2026-12-01', '2026-12-31', day('2026-12-10'), dues);
    expect(list.map((p) => [p.state, p.daysLate])).toEqual([
      ['overdue', 9],
      ['paidOnTime', 0],
      ['paidLate', 5],
    ]);
  });

  it('מקום עבודה שאינו ברשימה — מדולג', () => {
    const list = duePayments([wp], '2026-12-01', '2026-12-31', day('2026-12-01'), [
      { id: 'a', workplaceId: 'gone', amount: 100, expected: '2026-12-05', createdAt: 1 },
    ]);
    expect(list).toEqual([]);
  });

  it('נכללים בצפי ובדווח של חודש המועד הצפוי בלבד — לא בחודש שאחריו', () => {
    const dues = [
      { id: 'a', workplaceId: 'w1', amount: 17500, expected: '2026-11-30', createdAt: 1 },
      { id: 'b', workplaceId: 'w1', amount: 4500, expected: '2026-11-30', createdAt: 1 },
      { id: 'c', workplaceId: 'gone', amount: 999, expected: '2026-11-30', createdAt: 1 },
    ];
    for (const mode of ['pay', 'work'] as const) {
      const y = forecastYear([wp], [], [], {}, 'academic', 2026, mode, day('2026-11-29'), undefined, dues);
      const nov = y[10];
      const dec = y[11];
      expect(nov.reported).toBe(22000);
      expect(nov.planned).toBe(22000);
      expect(nov.forecast).toBe(22000);
      expect(nov.gross.forecast).toBe(22000);
      expect(nov.byWorkplace.w1.reported).toBe(22000);
      expect(dec.reported).toBe(0);
    }
  });
});
