/**
 * עדכוני אפליקציה (אנדרואיד).
 *
 * - <UpdateProvider> — עוטף את האפליקציה (מעל SyncedTree, כדי שמשיכה מהענן לא תסגור אותו); בפתיחה
 *   בודק בשקט אם פורסמה גרסה חדשה ב־GitHub Releases, ואם כן מציג חלון "עדכון זמין". ההורדה מתבצעת
 *   בתוך האפליקציה עם פס התקדמות (lib/update.ts: יציאה מהאפליקציה משהה וחזרה ממשיכה מאותה נקודה),
 *   אפשר להמשיך אותה ברקע, ובסיומה נפתח מתקין החבילות של אנדרואיד.
 * - <UpdateSection /> — אזור בתפריט הצד: הגרסה המותקנת + כפתור "בדיקת עדכונים".
 *
 * ב־web אין צורך — האתר נפרס מחדש אוטומטית — ולכן רק הגרסה מוצגת.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Animated, AppState, Modal, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { useI18n } from '../lib/i18n';
import {
  backgroundDownloads,
  checkForUpdate,
  currentBuild,
  currentVersion,
  downloadApk,
  installApk,
  openReleasesPage,
  pendingDownload,
  updatesSupported,
  type UpdateInfo,
} from '../lib/update';
import { radius, spacing } from '../theme/colors';
import { useStyles, type ColorScheme, type StyleLayout } from '../theme/useStyles';
import { Button } from './Button';
import { Icon } from './Icon';
import { Pressable } from './Pressable';
import { useFade } from './useFlash';

type Phase =
  | { kind: 'idle' }
  | { kind: 'available'; info: UpdateInfo }
  | { kind: 'downloading'; info: UpdateInfo; progress: number }
  | { kind: 'ready'; info: UpdateInfo; fileUri: string }
  | { kind: 'error'; info: UpdateInfo };

type UpdateContextValue = {
  /** הצגת חלון העדכון עבור גרסה זמינה */
  offer: (info: UpdateInfo) => void;
  /** מצב העדכון — לפס העדכון במסך הבית */
  phase: Phase;
  /** החלון מוסתר (נדחה / ממשיך ברקע) */
  hidden: boolean;
  /** פתיחה מחדש של החלון במצב הנוכחי */
  show: () => void;
  /**
   * בדיקה שקטה ברקע (בפתיחת תפריט ☰): לכל היותר פעם בשתי דקות, בלי להקפיץ חלון —
   * גרסה חדשה מוצגת כשורת עדכון בתפריט ובפס שבמסך הבית.
   */
  checkQuiet: () => void;
};

const UpdateContext = createContext<UpdateContextValue>({
  offer: () => {},
  phase: { kind: 'idle' },
  hidden: true,
  show: () => {},
  checkQuiet: () => {},
});

/** מתוך התפריט — מצב העדכון ובדיקה שקטה. */
export function useUpdate(): UpdateContextValue {
  return useContext(UpdateContext);
}

/** בדיקה חוזרת בחזרה לאפליקציה — לכל היותר פעם בחצי שעה. */
const RECHECK_MS = 30 * 60 * 1000;
/** בדיקה שקטה מהתפריט — לכל היותר פעם בשתי דקות. */
const QUIET_RECHECK_MS = 2 * 60 * 1000;

export function UpdateProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  /** "להמשיך ברקע" / "אחר כך": החלון מוסתר, והעדכון נשאר זמין בפס שבמסך הבית. */
  const [hidden, setHidden] = useState(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const offer = useCallback((info: UpdateInfo) => {
    setHidden(false);
    // הורדה של אותה גרסה כבר רצה — החלון חוזר אליה (ההתקדמות תתעדכן בדיווח הבא).
    setPhase((p) =>
      (p.kind === 'downloading' || p.kind === 'ready') && p.info.latestBuild === info.latestBuild
        ? p
        : { kind: 'available', info },
    );
  }, []);
  const show = useCallback(() => setHidden(false), []);
  const quietRef = useRef<() => void>(() => {});
  const checkQuiet = useCallback(() => quietRef.current(), []);

  /** הורדה — משותפת לחלון ולמעקב אחרי הורדה שהתחילה בהפעלה קודמת. */
  const startDownload = useCallback(async (info: UpdateInfo) => {
    setPhase({ kind: 'downloading', info, progress: 0 });
    try {
      const fileUri = await downloadApk(info, (progress) => setPhase({ kind: 'downloading', info, progress }));
      setHidden(false);
      setPhase({ kind: 'ready', info, fileUri });
      try {
        await installApk(fileUri);
      } catch {
        // ההרשאה טרם אושרה או שהמתקין נסגר — נשארים במצב "מוכן" לניסיון חוזר.
      }
    } catch {
      setHidden(false);
      setPhase({ kind: 'error', info });
    }
  }, []);

  // בדיקה בפתיחת האפליקציה ובכל חזרה אליה (לא יותר מפעם בחצי שעה). לא מציג דבר אם אין עדכון או אין רשת.
  // גרסה שכבר הוצעה ונדחתה ("אחר כך") לא קופצת שוב — היא נשארת בפס שבמסך הבית.
  useEffect(() => {
    if (!updatesSupported) return;
    let active = true;
    let last = 0;
    let shownBuild = 0;
    let checking = false;
    const run = async (quiet = false) => {
      if (checking || Date.now() - last < (quiet ? QUIET_RECHECK_MS : RECHECK_MS)) return;
      last = Date.now();
      checking = true;
      try {
        const info = await checkForUpdate();
        if (!active || !info.available) return;
        const p = phaseRef.current;
        if ((p.kind === 'downloading' || p.kind === 'ready') && p.info.latestBuild === info.latestBuild) return;
        // הורדה שהתחילה בהפעלה קודמת ועדיין רצה במנהל ההורדות — ממשיכים לעקוב, בלי לשאול שוב.
        if (await pendingDownload(info.latestBuild)) {
          setHidden(true);
          void startDownload(info);
          return;
        }
        if (shownBuild === info.latestBuild || quiet) {
          // בבדיקה שקטה (מהתפריט) לא מקפיצים חלון מעל התפריט — הגרסה מוצגת כשורה בתפריט ובפס בבית.
          if (quiet && shownBuild !== info.latestBuild) setHidden(true);
          shownBuild = info.latestBuild;
          setPhase((cur) => (cur.kind === 'idle' ? { kind: 'available', info } : cur));
          return;
        }
        shownBuild = info.latestBuild;
        offer(info);
      } catch {
        last = 0; // אין רשת — ננסה שוב בחזרה הבאה
      } finally {
        checking = false;
      }
    };
    quietRef.current = () => void run(true);
    void run();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') void run();
    });
    return () => {
      active = false;
      quietRef.current = () => {};
      sub.remove();
    };
  }, [offer, startDownload]);

  const value = useMemo(() => ({ offer, phase, hidden, show, checkQuiet }), [offer, phase, hidden, show, checkQuiet]);

  return (
    <UpdateContext.Provider value={value}>
      {children}
      <UpdateDialog
        phase={phase}
        setPhase={setPhase}
        hidden={hidden}
        setHidden={setHidden}
        start={startDownload}
      />
    </UpdateContext.Provider>
  );
}

/**
 * פס עדכון במסך הבית — כשיש גרסה חדשה והחלון נסגר ("אחר כך"), בזמן הורדה ברקע (עם אחוזים),
 * וכשההורדה הסתיימה ("התקנה"). לחיצה פותחת את חלון העדכון.
 */
export function UpdateBanner() {
  const styles = useStyles(makeStyles);
  const { phase, hidden, show } = useContext(UpdateContext);
  if (!updatesSupported || phase.kind === 'idle' || !hidden) return null;
  const percent = phase.kind === 'downloading' ? Math.round(phase.progress * 100) : 0;
  const text =
    phase.kind === 'downloading'
      ? `מוריד עדכון לגרסה ${phase.info.latestVersion}… ${percent}%`
      : phase.kind === 'ready'
        ? `גרסה ${phase.info.latestVersion} הורדה ומוכנה להתקנה`
        : phase.kind === 'error'
          ? 'הורדת העדכון נכשלה'
          : `גרסה ${phase.info.latestVersion} זמינה`;
  const action =
    phase.kind === 'downloading' ? null : phase.kind === 'ready' ? 'התקנה' : phase.kind === 'error' ? 'ניסיון חוזר' : 'עדכן';
  return (
    <Pressable onPress={show} accessibilityRole="button" accessibilityLabel={text} style={styles.banner}>
      <View style={styles.bannerRow}>
        <Icon name="download-outline" size={20} color={styles.bannerText.color} />
        <Text style={styles.bannerText} numberOfLines={1}>
          {text}
        </Text>
        {action ? (
          <View style={styles.bannerAction}>
            <Button label={action} onPress={show} />
          </View>
        ) : null}
      </View>
      {phase.kind === 'downloading' ? (
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${percent}%` }]} />
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * שורת עדכון בתפריט ☰ — כשנמצאה גרסה חדשה (גם בבדיקה השקטה שבפתיחת התפריט), בזמן הורדה
 * ואחריה. לחיצה פותחת את חלון העדכון (`onPress` — לסגירת המגירה קודם).
 */
export function UpdateMenuRow({ onPress }: { onPress?: () => void }) {
  const styles = useStyles(makeStyles);
  const { phase, show } = useContext(UpdateContext);
  if (!updatesSupported || phase.kind === 'idle') return null;
  const percent = phase.kind === 'downloading' ? Math.round(phase.progress * 100) : 0;
  const text =
    phase.kind === 'downloading'
      ? `מוריד עדכון… ${percent}%`
      : phase.kind === 'ready'
        ? `גרסה ${phase.info.latestVersion} מוכנה להתקנה`
        : phase.kind === 'error'
          ? 'הורדת העדכון נכשלה · ניסיון חוזר'
          : `עדכון זמין · גרסה ${phase.info.latestVersion}`;
  return (
    <Pressable
      onPress={() => {
        onPress?.();
        show();
      }}
      accessibilityRole="button"
      accessibilityLabel={text}
      style={[styles.banner, styles.menuRow]}
    >
      <View style={styles.bannerRow}>
        <Icon name="download-outline" size={20} color={styles.bannerText.color} />
        <Text style={styles.bannerText} numberOfLines={1}>
          {text}
        </Text>
      </View>
    </Pressable>
  );
}

function UpdateDialog({
  phase,
  setPhase,
  hidden,
  setHidden,
  start: startDownload,
}: {
  phase: Phase;
  setPhase: (p: Phase) => void;
  hidden: boolean;
  setHidden: (h: boolean) => void;
  start: (info: UpdateInfo) => Promise<void>;
}) {
  const { t } = useI18n();
  const styles = useStyles(makeStyles);
  if (phase.kind === 'idle' || hidden) return null;
  const { info } = phase;
  // סגירה רק מסתירה — העדכון נשאר זמין בפס שבמסך הבית.
  const close = () => setHidden(true);

  async function install(fileUri: string) {
    try {
      await installApk(fileUri);
    } catch {
      // ההרשאה טרם אושרה או שהמתקין נסגר — נשארים במצב "מוכן" לניסיון חוזר.
    }
  }

  function start() {
    void startDownload(info);
  }

  const percent =
    phase.kind === 'downloading' ? Math.round(phase.progress * 100) : phase.kind === 'ready' ? 100 : 0;

  return (
    <Modal transparent animationType="fade" visible onRequestClose={close}>
      <View style={styles.backdrop}>
        <View style={styles.dialog}>
          <Text style={styles.title}>{t('update.availableTitle')}</Text>

          {phase.kind === 'available' ? (
            <>
              <Text style={styles.body}>
                {t('update.availableBody', { version: info.latestVersion })}
              </Text>
              <Button label={t('update.install')} onPress={start} />
              <Button label={t('update.later')} variant="secondary" onPress={close} />
            </>
          ) : null}

          {phase.kind === 'downloading' || phase.kind === 'ready' ? (
            <>
              <Text style={styles.body}>
                {phase.kind === 'downloading'
                  ? t('update.downloading', { percent })
                  : t('update.installing')}
              </Text>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${percent}%` }]} />
              </View>
            </>
          ) : null}

          {phase.kind === 'downloading' ? (
            <>
              <Text style={styles.hint}>
                {t(backgroundDownloads ? 'update.backgroundHint' : 'update.pausedHint')}
              </Text>
              <Button label={t('update.background')} variant="secondary" onPress={() => setHidden(true)} />
            </>
          ) : null}

          {phase.kind === 'ready' ? (
            <>
              <Text style={styles.hint}>{t('update.installHint')}</Text>
              <Button label={t('update.retryInstall')} onPress={() => install(phase.fileUri)} />
              {/* המתקין דיווח על בעיה בקובץ — הורדה מהדפדפן עוקפת את ההורדה שבתוך האפליקציה */}
              <Button
                label={t('update.openBrowser')}
                variant="secondary"
                onPress={() => {
                  void openReleasesPage();
                  setPhase({ kind: 'idle' });
                }}
              />
              <Button label={t('update.later')} variant="secondary" onPress={close} />
            </>
          ) : null}

          {phase.kind === 'error' ? (
            <>
              <Text style={styles.body}>{t('update.downloadFailed')}</Text>
              <Button label={t('update.retry')} onPress={start} />
              <Button
                label={t('update.openBrowser')}
                variant="secondary"
                onPress={() => {
                  void openReleasesPage();
                  setPhase({ kind: 'idle' });
                }}
              />
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

/**
 * אזור "גרסה ועדכונים" לתפריט הצד: שורה קבועה "✓ יש לך את הגרסה העדכנית
 * ביותר". בבדיקה — סמל טעינה ו"בודק…" בכפתור; בסיום הסמל נעלם והשורה
 * מהבהבת לרגע, או מתחלפת ל"גרסה X זמינה" עם כפתור "עדכון".
 */
export function UpdateSection() {
  const { t } = useI18n();
  const styles = useStyles(makeStyles);
  const { offer } = useContext(UpdateContext);
  const [busy, setBusy] = useState(false);
  const [available, setAvailable] = useState<UpdateInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [checks, setChecks] = useState(0);
  const flash = useFade(checks, 500);

  async function handleCheck() {
    setBusy(true);
    setFailed(false);
    try {
      const info = await checkForUpdate();
      setAvailable(info.available ? info : null);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      setChecks((n) => n + 1);
    }
  }

  return (
    <View style={styles.section}>
      <Text style={styles.label}>{t('update.section')}</Text>
      <Text style={styles.text}>
        {t('update.current', { version: currentVersion(), build: currentBuild() })}
      </Text>
      {updatesSupported ? (
        <>
          <Animated.View style={[styles.statusRow, flash]}>
            {available ? (
              <>
                <Text style={[styles.text, styles.statusAvailable]}>גרסה {available.latestVersion} זמינה</Text>
                <View style={styles.statusAction}>
                  <Button label="עדכון" onPress={() => offer(available)} />
                </View>
              </>
            ) : failed ? (
              <Text style={styles.text}>{t('update.failed')}</Text>
            ) : (
              <Text style={[styles.text, styles.statusOk]}>✓ יש לך את הגרסה העדכנית ביותר</Text>
            )}
          </Animated.View>
          <Button
            label={t('update.check')}
            loadingLabel="בודק…"
            variant="secondary"
            onPress={handleCheck}
            loading={busy}
          />
        </>
      ) : (
        <Text style={styles.text}>{t('update.webNote')}</Text>
      )}
    </View>
  );
}

const makeStyles = (c: ColorScheme, layout: StyleLayout) =>
  StyleSheet.create({
    section: {
      gap: spacing.sm,
    },
    label: {
      fontSize: 13,
      fontWeight: '700',
      color: c.textMuted,
      textAlign: layout.textStart,
      letterSpacing: 0.5,
    },
    text: {
      fontSize: 13,
      color: c.text,
      textAlign: layout.textStart,
    },
    statusRow: { flexDirection: layout.rowStart, alignItems: 'center', gap: spacing.sm, minHeight: 24 },
    statusOk: { color: c.success, fontWeight: '700' },
    statusAvailable: { flex: 1, color: c.brand, fontWeight: '700' },
    statusAction: { minWidth: 96 },
    banner: {
      backgroundColor: c.brandLight,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      gap: spacing.sm,
    },
    bannerRow: { flexDirection: layout.rowStart, alignItems: 'center', gap: spacing.sm, minHeight: 36 },
    bannerText: { flex: 1, fontSize: 14, fontWeight: '700', color: c.brandDark, textAlign: layout.textStart },
    bannerAction: { minWidth: 88 },
    menuRow: { marginHorizontal: spacing.md, marginTop: spacing.sm },
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.45)',
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing.lg,
    },
    dialog: {
      width: '100%',
      maxWidth: 420,
      backgroundColor: c.surface,
      borderRadius: radius.md,
      padding: spacing.lg,
      gap: spacing.md,
    },
    title: {
      fontSize: 18,
      fontWeight: '800',
      color: c.text,
      textAlign: layout.textStart,
    },
    body: {
      fontSize: 14,
      lineHeight: 21,
      color: c.text,
      textAlign: layout.textStart,
    },
    hint: {
      fontSize: 12,
      lineHeight: 18,
      color: c.textMuted,
      textAlign: layout.textStart,
    },
    track: {
      height: 10,
      borderRadius: 5,
      backgroundColor: c.brandLight,
      overflow: 'hidden',
    },
    fill: {
      height: '100%',
      backgroundColor: c.brand,
    },
  });
