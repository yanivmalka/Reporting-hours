/**
 * היום שמסומן בגלילת היומן — לפי הדיווחים (פריטים) ולא לפי היום כולו.
 * יום עם כמה דיווחים נבחר כבר כשהדיווח הראשון שמוצג במלואו מתחת לפס שייך לו
 * (גם אם הדיווח הראשון של אותו יום עדיין חבוי), כך שבגלילה כלפי מעלה הוא נבחר
 * לפני שהדיווח הראשון שלו מגיע לראש הרשימה. טהור, בלי React.
 */
export type ItemPos = { date: string; y: number; bottom: number };

/** `edge` — תחתית הפס המוצמד, במערכת הצירים של הרשימה. */
export function dayAtEdge(items: Iterable<ItemPos>, edge: number): string | null {
  let top: string | null = null;
  let topY = Infinity;
  let part: string | null = null;
  let partY = Infinity;
  for (const p of items) {
    // הפריט הראשון שמוצג במלואו (ראשו מתחת לתחתית הפס)
    if (p.y >= edge - 4 && p.y < topY) {
      top = p.date;
      topY = p.y;
    }
    // אם אין כזה (פריט גבוה מהמסך) — הראשון שנראה בחלקו
    if (p.bottom > edge + 4 && p.y < partY) {
      part = p.date;
      partY = p.y;
    }
  }
  return top ?? part;
}
