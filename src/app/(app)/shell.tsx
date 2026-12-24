"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { cap, type Location, type Role, type SessionUser, type Settings, DEFAULT_SETTINGS } from "@/lib/model";
import { logout, undoMove, type Result } from "../actions";

export type Tab = "dashboard" | "stock" | "delivery" | "activity" | "manage";

/* ============================ icons ============================ */

const NAV_ICON: Record<Tab, React.ReactNode> = {
  dashboard: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="3" width="8" height="9" rx="1.5" />
      <rect x="13" y="3" width="8" height="5" rx="1.5" />
      <rect x="13" y="11" width="8" height="10" rx="1.5" />
      <rect x="3" y="15" width="8" height="6" rx="1.5" />
    </svg>
  ),
  stock: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
    </svg>
  ),
  delivery: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3 8.5 12 4l9 4.5v7L12 20l-9-4.5z" strokeLinejoin="round" />
      <path d="M3 8.5 12 13l9-4.5M12 13v7" strokeLinejoin="round" />
    </svg>
  ),
  activity: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8v4l3 2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  manage: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z" />
      <path
        d="M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 2h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12a7 7 0 0 0 .1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 22h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6A7 7 0 0 0 19 12z"
        strokeLinejoin="round"
      />
    </svg>
  ),
};

/* ======================= shared action context =======================

   Every tab runs server actions the same way: fire it inside a transition,
   toast what happened, and only then let the caller react to success. That
   state has to outlive a route change, so it lives here in the shell rather
   than in any one page.                                                    */

type Ctx = {
  /** True while any action is in flight — the whole app shares one transition. */
  pending: boolean;
  /** Runs an action, toasts the outcome, and calls onOk only if it succeeded. `undo`
   * puts an Undo button on the toast, for actions that don't log a move. */
  run: (fn: () => Promise<Result>, okMsg: string, onOk?: () => void, undo?: () => Promise<Result>) => void;
  /** Shows a message without running anything. */
  say: (msg: string, error?: boolean) => void;
  /** The current toast. An open modal renders its own copy: the page behind it is inert and covered. */
  toast: React.ReactNode;
};

const ActionCtx = createContext<Ctx | null>(null);
const SettingsCtx = createContext<Settings>(DEFAULT_SETTINGS);
const WastageReasonsCtx = createContext<string[]>([]);
const LocationsCtx = createContext<Location[]>([]);
const RolesCtx = createContext<Role[]>([]);

export function useAction(): Ctx {
  const ctx = useContext(ActionCtx);
  if (!ctx) throw new Error("useAction must be called inside the app shell");
  return ctx;
}

export function useSettings(): Settings {
  return useContext(SettingsCtx);
}

export function useWastageReasons(): string[] {
  return useContext(WastageReasonsCtx);
}

export function useRoles(): Role[] {
  return useContext(RolesCtx);
}

export function useLocations(): Location[] {
  return useContext(LocationsCtx);
}

/* ============================ shell ============================ */

const noSubscribe = () => () => {};

export function Shell({ user, settings, wastageReasons, locations, roles, children }: { user: SessionUser; settings: Settings; wastageReasons: string[]; locations: Location[]; roles: Role[]; children: React.ReactNode }) {
  // Every page buckets moves into bar days and prints times in the viewer's timezone.
  // The server renders in its own zone (UTC on Vercel), so the page body is held back
  // until after hydration - otherwise the first client render disagrees with the server
  // HTML. false on the server and during hydration, true on every render after.
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [toast, setToast] = useState<{ msg: string; error?: boolean; undo?: () => Promise<Result> } | null>(null);
  const [pending, startTransition] = useTransition();
  const pathname = usePathname();

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!toast) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), toast.undo ? 6000 : 3000);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [toast]);

  function run(fn: () => Promise<Result>, okMsg: string, onOk?: () => void, undo?: () => Promise<Result>) {
    startTransition(async () => {
      let r: Result;
      try {
        r = await fn();
      } catch {
        // Network drop / server crash: the action never returned, so say so rather than
        // leaving the user to guess whether it saved.
        setToast({ msg: "Couldn't reach the server — check the connection and try again", error: true });
        return;
      }
      if (r.ok) {
        onOk?.();
        const { moveId } = r;
        setToast({ msg: okMsg, undo: undo ?? (moveId === undefined ? undefined : () => undoMove(moveId)) });
      } else {
        setToast({ msg: r.error, error: true });
      }
    });
  }

  const say = (msg: string, error?: boolean) => setToast({ msg, error });

  // Staff get the Stock tab only — Give / Receive / Transfer on bottles, nothing more.
  // Owners see every tab.
  const tabs: Tab[] = user.role === "owner"
    ? ["dashboard", "stock", "delivery", "activity", "manage"]
    : ["stock"];

  // Link handles the URL, the back button and scroll-to-top; the shell only
  // has to say which one is current.
  const nav = (
    <>
      {tabs.map((t) => (
        <Link key={t} href={`/${t}`} className={pathname === `/${t}` ? "on" : ""}
          aria-current={pathname === `/${t}` ? "page" : undefined}>
          {NAV_ICON[t]}
          {cap(t)}
        </Link>
      ))}
    </>
  );

  const brand = (
    <div className="brand">
      <span className="mark">{settings.bar_name}</span>
      <span className="sub">{settings.app_subtitle}</span>
    </div>
  );

  const toastView = toast && (
    <div className="toast show" role="status" aria-live={toast.error ? "assertive" : "polite"}
      style={toast.error ? { borderColor: "var(--red)" } : undefined}>
      <span className="tx">{toast.msg}</span>
      {toast.undo && (
        <button className="undo" onClick={() => {
          const undo = toast.undo!;
          setToast(null);
          run(undo, "Undone");
        }}>
          Undo
        </button>
      )}
    </div>
  );

  return (
    <SettingsCtx.Provider value={settings}>
    <WastageReasonsCtx.Provider value={wastageReasons}>
    <LocationsCtx.Provider value={locations}>
    <RolesCtx.Provider value={roles}>
    <ActionCtx.Provider value={{ pending, run, say, toast: toastView }}>
      <h2 className="sr-only">{settings.bar_name} {settings.app_subtitle.toLowerCase()}</h2>

      <div className={`app${tabs.length ? "" : " solo"}`} style={Object.fromEntries(locations.flatMap((l) => [[`--${l.slug}`, l.color], ...(l.mark_color ? [[`--${l.slug}-mark`, l.mark_color]] : [])]))}>
        {tabs.length > 0 && (
          <aside className="sidebar">
            {brand}
            <div className="snav">{nav}</div>
            <div className="foot">Store counts whole bottles · bars count partials</div>
          </aside>
        )}

        <div className="content">
          {/* The brand bar is the mobile header; with no sidebar it is the only
              place the app names itself, so a solo view keeps it at every width. */}
          <div className="topbar">{brand}</div>
          <main className="wrap">
            <div className="whoami">
              <span className="nm">Signed in as {user.name}</span>
              <span className="role">{roles.find((r) => r.slug === user.role)?.label ?? user.role}</span>
              <button onClick={() => logout()}>Sign out</button>
            </div>

            {hydrated ? children : <div className="empty">Loading…</div>}
          </main>
        </div>
      </div>

      {tabs.length > 0 && <nav className="mnav"><div className="mnav-in">{nav}</div></nav>}

      {toastView}
    </ActionCtx.Provider>
    </RolesCtx.Provider>
    </LocationsCtx.Provider>
    </WastageReasonsCtx.Provider>
    </SettingsCtx.Provider>
  );
}
