import { describe, expect, it } from 'vitest';
import { historyWhen, reportHistory, type LogEntry } from '../lib/activityLog';
import type { WorkReport } from '../lib/reports';

const rep = (over: Partial<WorkReport> = {}): WorkReport => ({
  id: 'wr_1', workplaceId: 'w1', date: '2026-11-26', start: '09:00', end: '17:00',
  breaks: [], carriedMinutes: 0, createdAt: 100, ...over,
});
const yaniv = { name: 'Yaniv Malka', email: 'y@x' };
const keren = { name: 'Keren', email: 'k@x' };
const entry = (over: Partial<LogEntry>): LogEntry => ({
  id: `log_${over.at}`, at: 0, action: 'create', entity: 'report', entityId: 'wr_1', ...over,
});

describe('היסטוריה בתצוגת דיווח', () => {
  it('מהיומן: יצירה ועדכון אחרון, כל אחד עם מי שביצע', () => {
    const log = [
      entry({ at: 100, action: 'create', who: yaniv }),
      entry({ at: 200, action: 'update', who: yaniv }),
      entry({ at: 300, action: 'update', who: keren }),
      entry({ at: 400, action: 'update', who: yaniv, entityId: 'wr_other' }),
    ];
    expect(reportHistory(rep({ updatedAt: 300 }), log)).toEqual([
      { kind: 'create', at: 100, who: 'Yaniv Malka' },
      { kind: 'update', at: 300, who: 'Keren' },
    ]);
  });

  it('דיווח מהמייל — בלי שם מבצע', () => {
    const log = [entry({ at: 150, action: 'mail', device: 'server' })];
    expect(reportHistory(rep({ viaEmail: { text: 'x', receivedAt: 150 } }), log)).toEqual([{ kind: 'mail', at: 150 }]);
  });

  it('אחרי מחיקה ושחזור — "שוחזר"', () => {
    const log = [
      entry({ at: 100, action: 'create', who: yaniv }),
      entry({ at: 200, action: 'delete', who: yaniv }),
      entry({ at: 300, action: 'restore', who: keren }),
    ];
    expect(reportHistory(rep(), log)).toEqual([{ kind: 'restore', at: 300, who: 'Keren' }]);
  });

  it('בלי יומן: חותמות הדיווח; מורשה לפי by, ובלעדיו — הבעלים', () => {
    expect(reportHistory(rep(), [], 'Keren')).toEqual([{ kind: 'create', at: 100, who: 'Keren' }]);
    expect(reportHistory(rep({ by: yaniv }), [], 'Keren')).toEqual([{ kind: 'create', at: 100, who: 'Yaniv Malka' }]);
    // נערך: by שייך לעורך, והיוצר לא ידוע
    expect(reportHistory(rep({ updatedAt: 500, by: yaniv }), [], 'Keren')).toEqual([
      { kind: 'create', at: 100 },
      { kind: 'update', at: 500, who: 'Yaniv Malka' },
    ]);
  });

  it('פורמט תאריך ושעה', () => {
    expect(historyWhen(new Date(2026, 10, 26, 21, 5).getTime())).toBe('26/11/2026 · 21:05');
  });
});
