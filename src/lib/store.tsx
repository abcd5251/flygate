"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { sleep, type LiveSession } from "./chain";
import { defaultMandate, defaultPassenger } from "./mandate";
import type { Booking, ChainTx, EncryptedPassenger, HeldFlight, Mandate, PassengerInput, SignedMandate } from "./types";

/** The trip the owner approved from the review link: its held flight and the token that showed it. */
export type ApprovedTrip = { id: string; token: string; held: HeldFlight };

export type AppState = {
  /** The qor1 account of the connected QoreX wallet. Starting a new trip keeps it. */
  wallet?: string;
  /** The trip request on the home page. Once a trip is approved, the held flight's narrowed mandate. */
  draft: Mandate;
  intentText: string;
  email: string;
  /** The trip the agent is working on in the background (ADR-0005). */
  tripId?: string;
  /** The held flight the owner is approving on /mandate and paying on /checkout. */
  trip?: ApprovedTrip;
  passengerInput: PassengerInput;
  signed?: SignedMandate;
  passenger?: EncryptedPassenger;
  booking?: Booking;
  spentUsd: number;
  revoked: boolean;
  txs: ChainTx[];
};

/** v4: trips the agent holds in the background (ADR-0005). Earlier sessions are not restored. */
const STORAGE_KEY = "flygate-v4";

function initialState(): AppState {
  return {
    draft: defaultMandate(),
    intentText: "",
    email: "",
    passengerInput: defaultPassenger(),
    spentUsd: 0,
    revoked: false,
    txs: [],
  };
}

/** Fills defaults for fields an older saved session of this version lacks. */
function restoreState(saved: Partial<AppState>): AppState {
  const base = { ...initialState(), ...saved };
  return { ...base, signed: base.signed?.live ? base.signed : undefined, txs: Array.isArray(base.txs) ? base.txs : [] };
}

type Ctx = {
  state: AppState;
  ready: boolean;
  update: (fn: (s: AppState) => AppState) => void;
  latest: () => AppState;
  wait: (ms: number) => Promise<void>;
  addTx: (tx: ChainTx) => void;
  reset: () => void;
};

const AppContext = createContext<Ctx | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AppState>(initialState);
  const [ready, setReady] = useState(false);
  const ref = useRef(state);

  useEffect(() => {
    ref.current = state;
  }, [state]);

  useEffect(() => {
    let restored: AppState | undefined;
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (raw) restored = restoreState(JSON.parse(raw) as Partial<AppState>);
    } catch {
      restored = undefined;
    }
    // Restoring from sessionStorage has to happen after hydration to avoid a server/client mismatch.
    if (restored) {
      ref.current = restored;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setState(restored);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* storage can be unavailable; the session still works in memory */
    }
  }, [state, ready]);

  // Apply updates to the ref synchronously so async runners that call latest()
  // right after update() see the new state, not the last rendered one.
  const update = useCallback((fn: (s: AppState) => AppState) => {
    const next = fn(ref.current);
    ref.current = next;
    setState(next);
  }, []);

  const latest = useCallback(() => ref.current, []);
  const wait = useCallback((ms: number) => sleep(ms), []);
  const addTx = useCallback((tx: ChainTx) => update((s) => ({ ...s, txs: [tx, ...s.txs].slice(0, 40) })), [update]);
  const reset = useCallback(() => {
    const fresh = { ...initialState(), wallet: ref.current.wallet, email: ref.current.email };
    ref.current = fresh;
    setState(fresh);
  }, []);

  const value = useMemo(
    () => ({ state, ready, update, latest, wait, addTx, reset }),
    [state, ready, update, latest, wait, addTx, reset],
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}

/** Live: the owner session the current mandate was signed with, for checkout requests. */
export function liveSession(s: AppState): LiveSession | undefined {
  const live = s.signed?.live;
  return live ? { owner: live.owner, sessionKey: live.sessionKey } : undefined;
}
