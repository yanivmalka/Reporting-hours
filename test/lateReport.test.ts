import { describe, expect, it } from 'vitest';
import type { Course } from '../lib/courses';
import { currentPayPeriod } from '../lib/dashboard';
import { periodForecast } from '../lib/forecast';
import { carryTarget, lateChoices, unreportedInPeriod } from '../lib/lateReport';
import { buildPayrollReport, statusKey } from '../lib/payroll';
import { inPayPeriod, payrollDateOf, type WorkReport } from '../lib/reports';
import { NO_PLAN } from '../lib/sessions';
import type { Workplace } from '../lib/workplaces';

const day = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
const wp = {
  id: 'w1',
  name: 'סמינר',
  rate: 100,
  paymentType: 'hourly',
  payday: 1,
  arrivalMode: 'car',
  travelCostPerDirection: 0,
  tripsPerDay: 2,
  payBasis: 'academic',
} as Workplace;
// ימי שני, 09:00–12:00 = 4 שעות אקדמיות = 400 ₪. בנובמבר 2026: 2, 9, 16, 23, 30.
const course: Course = {
  id: 'c1',
  workplaceId: 'w1',
  name: 'תכנון',
  weekday: 1,
  start: '09:00',
  end: '12:00',
  breakMinutes: 0,
  from: '2026-09-01',
  to: '2027-01-31',
};
const r = (id: string, date: string, extra: Partial<WorkReport> = {}): WorkReport => ({
  id,
  workplaceId: 'w1',
  date,
  start: '09:00',
  end: '12:00',
  breaks: [],
  carriedMinutes: 0,
  courseId: 'c1',
  createdAt: 1,
  ...extra,
});
const nov = currentPayPeriod(1, day('2026-11-17'));
const dec = currentPayPeriod(1, day('2026-12-10'));
const sent = { [statusKey('w1', nov.start)]: { sentAt: day('2026-11-29').getTime() } };

describe('שיוך דיווח לתקופת שכר', () => {
  it('רגיל — לפי תאריך העבודה; הועבר — לתחילת התקופה שאליה הועבר', () => {
    expect(payrollDateOf(r('a', '2026-11-30'))).toBe('2026-11-30');
    const carried = r('b', '2026-11-30', { lateAdd: { at: 1, how: 'carried', to: dec.start } });
    expect(payrollDateOf(carried)).toBe('2026-12-01');
    expect(inPayPeriod(carried, nov)).toBe(false);
    expect(inPayPeriod(carried, dec)).toBe(true);
    // "עודכן ידנית" נשאר בתקופה שלו
    expect(inPayPeriod(r('c', '2026-11-30', { lateAdd: { at: 1, how: 'manual' } }), nov)).toBe(true);
  });

  it('דוח השכר והצפי: דיווח שהועבר נספר בדצמבר ולא בנובמבר', () => {
    const reports = [r('a', '2026-11-23'), r('b', '2026-11-30', { lateAdd: { at: 1, how: 'carried', to: dec.start } })];
    expect(buildPayrollReport(wp, nov, reports, [course], 'academic', 0, NO_PLAN).groups.flatMap((g) => g.sessions).map((s) => s.reportId)).toEqual(['a']);
    expect(buildPayrollReport(wp, dec, reports, [course], 'academic', 0, NO_PLAN).groups.flatMap((g) => g.sessions).map((s) => s.reportId)).toEqual(['b']);
    const fNov = periodForecast(wp, nov, reports, [course], sent, 'academic', day('2026-11-30'), NO_PLAN);
    expect(fNov.reported).toBe(400);
  });
});

describe('אפשרויות לדיווח בתקופה נעולה', () => {
  it('עד היום האחרון, עם הרשאה — שליחה מחדש קודם', () => {
    expect(lateChoices(wp, nov, sent[statusKey('w1', nov.start)], day('2026-11-30'), true)).toEqual(['resend', 'carry', 'manual']);
  });
  it('אחרי היום האחרון / בלי הרשאה — העברה לדוח הבא', () => {
    expect(lateChoices(wp, nov, {}, day('2026-12-02'), true)).toEqual(['carry', 'manual']);
    expect(lateChoices(wp, nov, {}, day('2026-11-30'), false)).toEqual(['carry', 'manual']);
  });
  it('מוסד עם טופס ידני — "כבר הוסף לטופס" קודם, בלי שליחה מחדש', () => {
    expect(lateChoices({ manualPayrollForm: true }, nov, {}, day('2026-11-30'), true)).toEqual(['manual', 'carry']);
  });
  it('דוח ששולם — אין שליחה מחדש', () => {
    expect(lateChoices(wp, nov, { sentAt: 1, paidAt: '2026-12-30' }, day('2026-11-30'), true)).toEqual(['carry', 'manual']);
  });
});

describe('לאן מועבר דיווח', () => {
  it('לתקופה הבאה, ומדלג על תקופה שגם הדוח שלה נשלח', () => {
    expect(carryTarget(wp, nov, sent).start).toBe('2026-12-01');
    const both = { ...sent, [statusKey('w1', dec.start)]: { sentAt: 1 } };
    expect(carryTarget(wp, nov, both).start).toBe('2027-01-01');
  });
});

describe('מפגשים שלא דווחו בתקופה', () => {
  it('רק מפגשים בלי דיווח', () => {
    const reports = [r('a', '2026-11-02'), r('b', '2026-11-09'), r('c', '2026-11-16'), r('d', '2026-11-23')];
    expect(unreportedInPeriod(wp, [course], nov, reports, NO_PLAN)).toEqual(['2026-11-30']);
  });
});
