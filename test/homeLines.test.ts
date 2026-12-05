import { describe, expect, it } from 'vitest';
import { lastReport, reportDayLabel, startsInLabel } from '../lib/homeLines';
import type { WorkReport } from '../lib/reports';

describe('startsInLabel', () => {
  it('בקרוב עד רבע שעה', () => {
    expect(startsInLabel(600, 590)).toBe('בקרוב');
    expect(startsInLabel(600, 585)).toBe('בקרוב');
  });
  it('דקות עד שעה', () => {
    expect(startsInLabel(600, 560)).toBe('בעוד 40 דק׳');
  });
  it('שעות', () => {
    expect(startsInLabel(600, 530)).toBe('בעוד שעה');
    expect(startsInLabel(600, 480)).toBe('בעוד שעתיים');
    expect(startsInLabel(17 * 60, 9 * 60)).toBe('בעוד 8 שע׳');
  });
});

const r = (id: string, date: string, start: string) => ({ id, date, start, end: '23:00' }) as unknown as WorkReport;

describe('lastReport', () => {
  it('היום המאוחר, ובו המפגש המאוחר', () => {
    expect(lastReport([r('a', '2026-12-01', '09:00'), r('b', '2026-12-03', '08:00'), r('c', '2026-12-03', '11:00')])?.id).toBe('c');
  });
  it('מתעלם מדיווח עתידי', () => {
    expect(lastReport([r('a', '2026-12-01', '09:00'), r('b', '2026-12-09', '08:00')], '2026-12-06')?.id).toBe('a');
  });
  it('בלי דיווחים', () => {
    expect(lastReport([])).toBeNull();
  });
});

describe('reportDayLabel', () => {
  it('היום / אתמול / יום בשבוע', () => {
    expect(reportDayLabel('2026-12-06', '2026-12-06', '2026-12-05')).toBe('היום');
    expect(reportDayLabel('2026-12-05', '2026-12-06', '2026-12-05')).toBe('אתמול');
    expect(reportDayLabel('2026-12-02', '2026-12-06', '2026-12-05')).toBe('יום רביעי 2.12');
  });
});
