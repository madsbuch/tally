import { useEffect, useRef, useSyncExternalStore } from "react";
import type { JSX } from "react";
import { Link, Outlet } from "react-router-dom";
import { getDb } from "../lib/db";
import { resyncFastNotification } from "../lib/fasting";
import {
  installCaptureLifecycle,
  onDiaryChanged,
  resumePendingCaptures,
} from "../lib/agent";
import { installAppLifecycle, onAppResume } from "../lib/appLifecycle";
import { clearStaleBackgroundTask } from "../lib/background";
import { installDocumentLifecycle, resumePendingDocuments } from "../lib/documents";
import { installTaggingLifecycle, resumePendingTags } from "../lib/observationTags";
import { convertSupplementLogs } from "../lib/supplementConversion";
import {
  closeAssistantChat,
  getAssistantState,
  installAssistantLifecycle,
  subscribeAssistant,
} from "../lib/assistantRunner";
import { STALE_CHAT_MS, chatIdOf, chatPath, useCurrentTab, useGo } from "../lib/navigation";
import type { TabRoot } from "../lib/navigation";
import { syncHealthConnect, syncHealthConnectIfStale } from "../lib/healthConnect";
import { syncGarminIfStale } from "../lib/garmin";
import { scanAchievements } from "../lib/achievements";
import { onSyncChanged, startSync } from "../lib/sync";
import { notifyTablesChanged, onTablesChanged } from "../lib/live";
import { openAssistantChat } from "../lib/assistantRunner";
import AchievementToast from "../components/AchievementToast";
import ConfirmHost from "../components/ConfirmHost";
import PullToRefresh from "../components/PullToRefresh";
import { refreshEverything } from "../lib/refresh";

/**
 * Bottom tab bar. `to` is one of the tab roots in lib/navigation.ts, which are
 * checked against generouted's typed Path, so a dead link is a type error.
 *
 * A tab bar is not a trail: pushing meant that after a few minutes of moving
 * between tabs, leaving the app took a dozen presses of back, replaying every
 * tab you had looked at. So a tab goes through `go`, which unwinds to the
 * bottom of the history and puts the tab there — back from a tab leaves the
 * app, even when you left from one of another tab's pages.
 */
const TABS: { to: TabRoot; label: string; icon: JSX.Element }[] = [
  {
    to: "/",
    label: "Diary",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="12" cy="12" r="8.5" />
        <circle cx="12" cy="12" r="4" />
      </svg>
    ),
  },
  {
    to: "/nutrients",
    label: "Summary",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M5 20V11M12 20V4M19 20v-6" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    to: "/savings",
    label: "Savings",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <ellipse cx="12" cy="6" rx="7" ry="2.8" />
        <path d="M5 6v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6M5 12v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-6" />
      </svg>
    ),
  },
  {
    to: "/body",
    label: "Body",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="12" cy="4.6" r="2.3" />
        <path
          d="M5 9.2c2.3.8 4.6 1.2 7 1.2s4.7-.4 7-1.2M12 10.4v4.6M8.6 21.5l3.4-6.5 3.4 6.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    to: "/assistant",
    label: "Coach",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path
          d="M12 3.5c.7 3.8 2.7 5.8 6.5 6.5-3.8.7-5.8 2.7-6.5 6.5-.7-3.8-2.7-5.8-6.5-6.5 3.8-.7 5.8-2.7 6.5-6.5Z"
          strokeLinejoin="round"
        />
        <path
          d="M18.5 14.5c.35 1.9 1.35 2.9 3.25 3.25-1.9.35-2.9 1.35-3.25 3.25-.35-1.9-1.35-2.9-3.25-3.25 1.9-.35 2.9-1.35 3.25-3.25Z"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    to: "/settings",
    label: "Settings",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="12" cy="12" r="3.2" />
        <path
          d="M19.4 13.5a7.8 7.8 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.8 7.8 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5a7.8 7.8 0 0 0-2.6 1.5l-2.4-1-2 3.4 2 1.6a7.8 7.8 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.8 7.8 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.8 7.8 0 0 0 2.6-1.5l2.4 1 2-3.4Z"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
];

export default function App() {
  const currentTab = useCurrentTab();
  const go = useGo();
  const assistant = useSyncExternalStore(subscribeAssistant, getAssistantState);
  // The assistant keeps working after you leave its tab, so say so — otherwise
  // a turn running in the background is invisible.
  const assistantBusy = assistant.status === "running";
  /** The page's scroller, where a pull to refresh starts. */
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    // Clear a "working…" notification stranded by a previous process before
    // anything new starts holding one.
    void clearStaleBackgroundTask();

    // Warm the DB (runs migrations), re-sync the fasting notification, resume
    // any captures whose background analysis was interrupted, and pull new
    // Garmin/Health Connect data (no-op unless connected in Settings).
    getDb()
      .then(() =>
        Promise.all([
          // Sync with the vault's other devices (src-tauri/src/sync). Needs
          // the database migrated, which getDb has just made sure of.
          startSync().catch((e) => console.warn("Sync didn't start", e)),
          resyncFastNotification(),
          resumePendingCaptures(),
          resumePendingDocuments(),
          resumePendingTags(),
          // Old supplement logs become diary entries (supplements are food).
          // Retries on every start until each one could be converted.
          convertSupplementLogs().catch((e) =>
            console.warn("Supplement conversion failed", e),
          ),
          // Garmin Connect after Health Connect — it attaches to the rows
          // Health Connect wrote, so it should see them first, and a new
          // workout there sends it straight away — but not waited for: a
          // first sync's backfill takes a minute.
          syncHealthConnect()
            .catch((e) => {
              console.warn("Health Connect sync failed", e);
              return null;
            })
            .then((hc) => {
              void syncGarminIfStale(hc).catch((e) => console.warn("Garmin Connect sync failed", e));
            }),
        ]),
      )
      // After sync: fresh Garmin data may complete achievements.
      .then(() => scanAchievements())
      .catch((e) => console.error("Startup failed", e));

    // Everything that talks to OpenRouter runs outside the pages, so it keeps
    // going across tab switches and survives the OS suspending the app. Track
    // foreground/background transitions once, then let the capture agent and
    // the assistant pick up whatever was interrupted on the way back.
    const offLifecycle = installAppLifecycle();
    const offCaptures = installCaptureLifecycle();
    const offAssistant = installAssistantLifecycle();
    const offDocuments = installDocumentLifecycle();
    const offTagging = installTaggingLifecycle();
    // A running fast crosses its 16/24/48h marks while the app sits in the
    // background, with no diary change to notice it — check on the way back.
    const offScan = onAppResume(() => void scanAchievements().catch(() => {}));
    // The watch kept counting while the app was away; read it again.
    const offHealth = onAppResume(
      () =>
        void syncHealthConnectIfStale()
          .catch((e) => {
            console.warn("Health Connect sync failed", e);
            return null;
          })
          .then((hc) => syncGarminIfStale(hc))
          .catch((e) => console.warn("Garmin Connect sync failed", e)),
    );
    return () => {
      offHealth();
      offScan();
      offDocuments();
      offTagging();
      offAssistant();
      offCaptures();
      offLifecycle();
    };
  }, []);

  // A fast started or ended on another device: the phone's ongoing fasting
  // notification follows (a no-op elsewhere).
  useEffect(() => onTablesChanged(["fasts"], () => void resyncFastNotification()), []);

  // Back in front: background sync may have written while the app was away,
  // so every screen re-reads what it shows.
  useEffect(() => onAppResume(() => notifyTablesChanged("all")), []);

  // Another device's data arrived: every screen reloads what it shows, and
  // an open conversation picks up turns written elsewhere.
  useEffect(
    () =>
      onSyncChanged(() => {
        notifyTablesChanged("all");
        const a = getAssistantState();
        if (a.status !== "running" && a.chatId) void openAssistantChat(a.chatId);
      }),
    [],
  );

  // Re-scan achievements when diary data changes, debounced — agent captures
  // often log several entries back-to-back.
  useEffect(() => {
    let timer: number | undefined;
    const off = onDiaryChanged(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        scanAchievements().catch(() => {});
      }, 2500);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, []);

  // Long enough away that the open conversation isn't where you are any more.
  // Nothing is lost: the transcript is saved after every turn and the chat
  // stays at the top of the list.
  useEffect(
    () =>
      onAppResume((awayMs) => {
        if (awayMs < STALE_CHAT_MS) return;
        if (getAssistantState().status !== "idle") return;
        if (chatIdOf(window.location.pathname) !== null) go("/assistant");
        else closeAssistantChat();
      }),
    [go],
  );

  return (
    <div className="app">
      <div className="statusbar-scrim" aria-hidden="true" />
      <main className="app-main" ref={mainRef}>
        <Outlet />
      </main>
      <PullToRefresh scroller={mainRef} onRefresh={refreshEverything} />
      <nav className="tabbar">
        {/* Shown only on a wide window, where the tab bar is a sidebar. */}
        <div className="tabbar-brand" aria-hidden="true">
          Tally
        </div>
        {TABS.map((t) => {
          // The Coach tab goes back to the conversation you left open. The
          // tab you're already in goes back to its top.
          const to =
            t.to === "/assistant" && currentTab !== t.to && assistant.chatId !== null
              ? chatPath(assistant.chatId)
              : t.to;
          return (
            <Link
              key={t.to}
              to={to}
              onClick={(e) => {
                e.preventDefault();
                // A tab starts its stack afresh; the Coach's open conversation
                // goes on top of it, with the list beneath.
                go(to, { jump: true });
              }}
              className={`tab ${currentTab === t.to ? "tab-active" : ""}`}
            >
              <span className="tab-icon">
                {t.icon}
                {t.to === "/assistant" && assistantBusy && (
                  <span className="tab-dot" aria-label="Coach is working" />
                )}
              </span>
              <span className="tab-label">{t.label}</span>
            </Link>
          );
        })}
      </nav>
      <AchievementToast />
      <ConfirmHost />
    </div>
  );
}
