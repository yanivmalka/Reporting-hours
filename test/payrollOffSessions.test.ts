import { describe, expect, it } from 'vitest';
import { buildPayrollReport, periodStartingAt } from '../lib/payroll';
import { canceledSessionPay } from '../lib/cancelReasons';
import { NO_PLAN, type Cancellation, type PlanIndex } from '../lib/sessions';
import { jointReason, isJointReason } from '../lib/jointReason';
import {
  defaultTemplateId,
  noteTemplateSent,
  removeTemplate,
  sanitizeStore,
  setDefaultTemplate,
  SHORT_DETAIL,
  templateFor,
  upsertTemplate,
} from '../lib/payrollTemplate';
import type { Course } from '../lib/courses';
import type { Workplace } from '../lib/workplaces';

const wp = {
  id: 'w1',
  name: 'מכללה',
  rate: 90,
  paymentType: 'hourly',
  payday: 1,
  payBasis: 'academic',
  cancelPay: { default: { kind: 'full' } },
} as unknown as Workplace;
const course: Course = {
  id: 'c1',
  workplaceId: 'w1',
  name: 'תכנון',
  weekday: 1, // ימי שני: 2, 9, 16, 23, 30 בנובמבר 2026
  start: '09:00',
  end: '12:00',
  breakMinutes: 0,
  from: '2026-09-01',
  to: '2027-01-31',
};

const marks: Record<string, Cancellation> = {
  '2026-11-02': { reason: 'המרצה חולה', auto: false, kind: 'canceled' },
  '2026-11-09': { reason: jointReason('אדריכלות'), auto: false, kind: 'canceled' },
  '2026-11-16': { reason: 'הועבר ל־20.12', auto: false, kind: 'moved', movedTo: '2026-12-20' },
  '2026-11-23': { reason: 'חנוכה', auto: true, kind: 'auto' },
};
const plan: PlanIndex = { cancel: (_id, date) => marks[date] ?? null, moves: NO_PLAN.moves };

describe('דוח שכר — מפגשים שלא התקיימו', () => {
  const period = periodStartingAt(wp, '2026-11-01');
  const report = buildPayrollReport(wp, period, [], [course], 'academic', 0, plan);

  it('רק ביטול אמיתי ברשימת הביטולים (שבמייל)', () => {
    expect(report.canceled.map((c) => c.date)).toEqual(['2026-11-02']);
  });

  it('דווח יחד / הועבר / חג — במסך בלבד, עם הסוג', () => {
    expect(report.offSessions.map((o) => [o.date, o.kind])).toEqual([
      ['2026-11-09', 'joint'],
      ['2026-11-16', 'moved'],
      ['2026-11-23', 'holiday'],
    ]);
  });

  it('מפגש שדווח יחד אינו מקבל תשלום ביטול', () => {
    expect(isJointReason(jointReason('X'))).toBe(true);
    expect(canceledSessionPay(wp, course, '2026-11-09', marks['2026-11-09'], 'academic')).toBe(0);
  });
});

describe('תבנית ברירת מחדל — האחרונה שנשלחה', () => {
  const base = upsertTemplate(sanitizeStore(null), { id: 'mine', name: 'שלי', detail: SHORT_DETAIL });

  it('בלי בחירה — מלא', () => {
    expect(templateFor(base, 'w2').id).toBe('full');
  });

  it('שליחה בתבנית נזכרת למקום ונעשית ברירת המחדל לאחרים', () => {
    const s = noteTemplateSent(base, 'w1', 'mine');
    expect(templateFor(s, 'w1').id).toBe('mine');
    expect(templateFor(s, 'w2').id).toBe('mine');
    expect(sanitizeStore(JSON.parse(JSON.stringify(s))).defaultId).toBe('mine');
  });

  it('קביעה מפורשת, ומחיקת התבנית מחזירה למלא', () => {
    const s = setDefaultTemplate(base, 'short');
    expect(defaultTemplateId(s)).toBe('short');
    const m = removeTemplate(setDefaultTemplate(base, 'mine'), 'mine');
    expect(defaultTemplateId(m)).toBe('full');
  });
});
