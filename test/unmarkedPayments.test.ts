import { describe, expect, it } from 'vitest';
import { homeAlerts, unmarkedPayments } from '../lib/home';
import type { OpeningDue } from '../lib/openingDues';
import { NO_PLAN } from '../lib/sessions';
import type { Workplace } from '../lib/workplaces';

const wp = { id: 'w1', name: 'הסמינר הישן', rate: 100, paymentType: 'hourly', payBasis: 'regular', payday: 1 } as Workplace;
const due = (id: string, expected: string, paidAt?: string): OpeningDue => ({
  id,
  workplaceId: 'w1',
  amount: 1000,
  expected,
  paidAt,
  createdAt: 0,
});
const now = new Date(2026, 11, 2, 9, 0); // 2.12.2026

describe('תשלום צפוי שטרם סומן — התראה עד לסימון', () => {
  it('סכומים מלפני נקודת הפתיחה שמועדם עבר ולא סומנו', () => {
    const list = unmarkedPayments([wp], [], [due('a', '2026-11-30'), due('b', '2026-11-30', '2026-11-30'), due('c', '2026-12-05')], now);
    expect(list).toEqual([{ name: 'הסמינר הישן', expected: '2026-11-30', opening: true }]);
  });

  it('התראה דביקה (בלי סגירה), בלי סכומים, ומובילה לסימון', () => {
    const alerts = homeAlerts({
      workplaces: [wp],
      courses: [],
      reports: [],
      accumulated: { byWorkplace: {} } as never,
      payroll: {},
      basis: 'regular',
      openingDues: [due('a', '2026-11-30'), due('b', '2026-11-30')],
      now,
      plan: NO_PLAN,
    });
    const a = alerts.find((x) => x.key === 'unmarked-payments');
    expect(a?.sticky).toBe(true);
    expect(a?.title).toBe('2 תשלומים שטרם סומנו כהתקבלו');
    expect(a?.action?.href).toBe('/opening');
    expect(`${a?.title}${a?.body}${a?.detail}`).not.toMatch(/₪|1000|1,000/);
  });

  it('אחרי סימון — אין התראה', () => {
    const alerts = homeAlerts({
      workplaces: [wp],
      courses: [],
      reports: [],
      accumulated: { byWorkplace: {} } as never,
      payroll: {},
      basis: 'regular',
      openingDues: [due('a', '2026-11-30', '2026-12-01')],
      now,
      plan: NO_PLAN,
    });
    expect(alerts.some((x) => x.key === 'unmarked-payments')).toBe(false);
  });
});
