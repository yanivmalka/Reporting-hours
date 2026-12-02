import { describe, expect, it } from 'vitest';
import type { Course } from '../lib/courses';
import { mergeDotsByDay } from '../lib/dayDots';
import { dayStatuses } from '../lib/dayStatus';
import { agenda } from '../lib/home';
import { isJointCancel, jointPartner, jointReason } from '../lib/jointReason';
import type { WorkReport } from '../lib/reports';
import { NO_PLAN, type Cancellation, type PlanIndex } from '../lib/sessions';
import type { Workplace } from '../lib/workplaces';

// שני קורסים צמודים באותו מקום ביום שלישי; ב־24.11 דווחו יחד בדיווח של "מבוא".
const wp = { id: 'w1', name: 'מכללה', rate: 100, paymentType: 'hourly', payBasis: 'regular', payday: 1 } as Workplace;
const base = { workplaceId: 'w1', weekday: 2, breakMinutes: 0, from: '2026-11-01', to: '2026-11-30' };
const first: Course = { ...base, id: 'c1', name: 'מבוא', start: '09:00', end: '10:30' };
const second: Course = { ...base, id: 'c2', name: 'המשך', start: '10:45', end: '12:15' };
const report = { id: 'r1', date: '2026-11-24', workplaceId: 'w1', courseId: 'c1', start: '09:00', end: '12:15', breaks: [] } as unknown as WorkReport;
const joint: Cancellation = { reason: jointReason('מבוא'), auto: false, kind: 'canceled' };
const plan: PlanIndex = { cancel: (id, date) => (id === 'c2' && date === '2026-11-24' ? joint : null), moves: NO_PLAN.moves };

describe('מפגש שדווח יחד — מצב משלו, לא "בוטל"', () => {
  it('זיהוי ושם הקורס השני', () => {
    expect(isJointCancel(joint)).toBe(true);
    expect(isJointCancel({ reason: 'מחלה', kind: 'canceled' })).toBe(false);
    expect(isJointCancel({ reason: jointReason('מבוא'), kind: 'moved' })).toBe(false);
    expect(jointPartner(joint.reason)).toBe('מבוא');
  });

  it('לו״ז הבית: "דווח יחד" עם קישור לדיווח המשותף', () => {
    const days = agenda([first, second], [wp], [report], new Date(2026, 10, 25, 8, 0), plan);
    const items = days.find((d) => d.date === '2026-11-24')!.items;
    expect(items.map((i) => [i.course.id, i.status, i.reportId])).toEqual([
      ['c1', 'reported', 'r1'],
      ['c2', 'joint', 'r1'],
    ]);
  });

  it('תאריכון: היום "הכול דווח", בלי טבעת "בוטל"', () => {
    const s = dayStatuses('2026-11-24', { courses: [first, second], workplaces: [wp], reports: [report], plan }, new Date(2026, 10, 25));
    expect(s).toEqual(['done']);
  });

  it('עיגול יומי מאוחד — נחשב מדווח', () => {
    const m = mergeDotsByDay([
      { date: '2026-11-24', state: 'reported', reportId: 'r1' },
      { date: '2026-11-24', state: 'joint' },
    ]);
    expect(m[0].state).toBe('reported');
    expect([m[0].reported, m[0].held]).toEqual([2, 2]);
  });
});
