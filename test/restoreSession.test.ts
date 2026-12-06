import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, describe, expect, it } from 'vitest';
import { KEYS } from '../lib/keys';
import { currentCancel, loadCancelIndex, loadSessionMarks, restoreSession, saveVacations } from '../lib/sessions';

// קורס בימי שני; 7.12.2026 — יום שני בחנוכה, 14.12.2026 — יום רגיל.
const course = {
  id: 'c1',
  workplaceId: 'w1',
  name: 'קורס',
  weekday: 1,
  start: '09:00',
  end: '12:00',
  breakMinutes: 0,
  from: '2026-09-01',
  to: '2027-06-30',
};

beforeEach(async () => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem(KEYS.courses, JSON.stringify([course]));
  await loadCancelIndex();
});

describe('"המפגש יתקיים" / "המפגש התקיים" — החזרת מפגש שבוטל אוטומטית', () => {
  it('חג (חנוכה) — נשמר held והמפגש מתקיים', async () => {
    expect(currentCancel()('c1', '2026-12-07')?.kind).toBe('auto');
    await restoreSession('c1', '2026-12-07');
    expect(currentCancel()('c1', '2026-12-07')).toBeNull();
    expect((await loadSessionMarks())[0].status).toBe('held');
  });
  it('חופשה מלוח החופשות ביום רגיל — גם היא מוחזרת (held), ולא נשארת מבוטלת', async () => {
    await saveVacations([
      { id: 'v1', from: '2026-12-14', to: '2026-12-14', mode: 'cancel', scope: { kind: 'all' }, exclude: [] },
    ]);
    expect(currentCancel()('c1', '2026-12-14')?.kind).toBe('vacation');
    await restoreSession('c1', '2026-12-14');
    expect(currentCancel()('c1', '2026-12-14')).toBeNull();
    expect((await loadSessionMarks())[0].status).toBe('held');
  });
  it('ביטול ידני ביום רגיל — הסימון נמחק', async () => {
    const { setSessionMark } = await import('../lib/sessions');
    await setSessionMark('c1', '2026-12-14', 'canceled', 'מחלה');
    await restoreSession('c1', '2026-12-14');
    expect(currentCancel()('c1', '2026-12-14')).toBeNull();
    expect(await loadSessionMarks()).toEqual([]);
  });
});
