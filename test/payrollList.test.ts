import { describe, expect, it } from 'vitest';
import { payrollItems, payrollState, statusKey } from '../lib/payroll';
import type { WorkReport } from '../lib/reports';
import type { Workplace } from '../lib/workplaces';

const wp = (id: string) => ({ id, name: id, rate: 90, paymentType: 'hourly', payday: 1 }) as Workplace;
const rep = (workplaceId: string, date: string): WorkReport => ({
  id: `r_${workplaceId}_${date}`, workplaceId, date, start: '09:00', end: '12:00', breaks: [], carriedMinutes: 0, createdAt: 1,
});
const today = new Date(2026, 10, 30);

describe('רשימת דוחות שכר', () => {
  it('החודש הנוכחי — רק מקומות פעילים, או עם דיווח / סטטוס בתקופה', () => {
    const ws = [wp('active'), wp('idle'), wp('reported'), wp('sent')];
    const st = { [statusKey('sent', '2026-11-01')]: { sentAt: 5 } };
    const items = payrollItems(ws, [rep('reported', '2026-11-10')], st, today, new Set(['active']));
    const current = items.filter((i) => !i.closed).map((i) => i.workplace.id).sort();
    expect(current).toEqual(['active', 'reported', 'sent']);
  });

  it('בלי רשימת פעילים — כמו קודם, כל המקומות', () => {
    expect(payrollItems([wp('a'), wp('b')], [], {}, today)).toHaveLength(2);
  });

  it('תקופה קודמת עם דיווחים מוצגת גם למקום לא פעיל', () => {
    const items = payrollItems([wp('old')], [rep('old', '2026-10-05')], {}, today, new Set());
    expect(items.map((i) => i.period.start)).toEqual(['2026-10-01']);
  });

  it('מצב לפי הסטטוס השמור — גם בתקופה שלא הסתיימה', () => {
    expect(payrollState({ closed: false, status: {} })).toBe('preparing');
    expect(payrollState({ closed: false, status: { sentAt: 1 } })).toBe('sent');
    expect(payrollState({ closed: false, status: { sentAt: 1, paidAt: '2026-11-30' } })).toBe('paid');
    expect(payrollState({ closed: true, status: {} })).toBe('pending');
    expect(payrollState({ closed: true, status: { generatedAt: 1 } })).toBe('generated');
  });
});
