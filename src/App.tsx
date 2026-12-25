import { useCallback, useEffect, useState } from 'react';
import { LiveDesk } from './components/LiveDesk.tsx';
import { ResultsView } from './components/ResultsView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { TrainView } from './components/TrainView.tsx';
import type { AdvisorConfig, AdvisorState, AssetSymbol } from './types.ts';

type TabKey = 'trade' | 'train' | 'results' | 'settings';

export default function App() {
  const [tab, setTab] = useState<TabKey>('trade');
  const [state, setState] = useState<AdvisorState | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [nowSec, setNowSec] = useState<number>(() => Date.now() / 1000);
  const [logging, setLogging] = useState(false);
  const [training, setTraining] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('cajetan-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('cajetan-theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as AdvisorState;
      setState(data);
      setFetchError(null);
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : 'Connection interrupted');
    }
  }, []);

  useEffect(() => {
    void fetchState();
    const poll = setInterval(() => void fetchState(), 1000);
    const clock = setInterval(() => setNowSec(Date.now() / 1000), 250);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [fetchState]);

  const handleUpdateConfig = useCallback(
    async (patch: Partial<AdvisorConfig>) => {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        await fetchState();
      }
    },
    [fetchState]
  );

  const handleTrain = useCallback(
    async (asset?: AssetSymbol) => {
      setTraining(true);
      try {
        await fetch('/api/train', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(asset ? { asset } : {}),
        });
        await fetchState();
      } finally {
        setTraining(false);
      }
    },
    [fetchState]
  );

  const handleLogManualCall = useCallback(
    async (side: 'Up' | 'Down') => {
      if (!state) return;
      const snap = state.assets[state.activeAsset];
      if (!snap.ticker) return;
      setLogging(true);
      try {
        await fetch('/api/calls', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            asset: state.activeAsset,
            ticker: snap.ticker,
            side,
            orderMode: state.config.orderMode,
          }),
        });
        await fetchState();
      } finally {
        setLogging(false);
      }
    },
    [state, fetchState]
  );

  const handleLogSimulated = useCallback(
    async (payload: {
      side: 'Up' | 'Down';
      price: number;
      stakePct: number;
      orderMode: 'maker' | 'taker';
    }) => {
      if (!state) return;
      const snap = state.assets[state.activeAsset];
      if (!snap.ticker) return;
      setLogging(true);
      try {
        await fetch('/api/calls', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            asset: state.activeAsset,
            ticker: snap.ticker,
            side: payload.side,
            price: payload.price,
            stake: payload.stakePct,
            orderMode: payload.orderMode,
          }),
        });
        await fetchState();
      } finally {
        setLogging(false);
      }
    },
    [state, fetchState]
  );

  const navItems: Array<{ key: TabKey; label: string }> = [
    { key: 'trade', label: 'Trade' },
    { key: 'train', label: 'Train' },
    { key: 'results', label: 'Results' },
    { key: 'settings', label: 'Settings' },
  ];

  return (
    <div className="min-h-screen text-[var(--ink)] flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-20 bg-[var(--canvas)]/90 backdrop-blur-md hairline-b">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setTab('trade')}
            className="font-display italic font-semibold text-3xl leading-none tracking-tight text-[var(--gold)] whitespace-nowrap shrink-0 focus-ring rounded"
          >
            Cajetan
          </button>

          <nav className="flex items-center gap-6 sm:gap-8 overflow-x-auto" aria-label="Primary">
            {navItems.map((item) => {
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.key)}
                  className={`py-1.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 focus-ring ${
                    active
                      ? 'border-[var(--gold)] text-[var(--ink)]'
                      : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <a
            href="/api/export/cajetan_trader.py"
            download="cajetan_trader.py"
            className="hidden sm:inline-flex items-center justify-center px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--surface)] border border-[var(--line)] text-[var(--ink)] hover:border-[var(--gold)] transition-colors whitespace-nowrap shrink-0 focus-ring"
          >
            Get bot
          </a>
        </div>
      </header>

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 sm:px-6 py-7">
        {fetchError && !state && (
          <div className="surface-card rounded-2xl p-8 text-center">
            <h1 className="text-lg font-semibold text-[var(--ink)]">Reconnecting to Cajetan</h1>
            <p className="text-sm text-[var(--ink-muted)] mt-1">
              Unable to reach the advisor server ({fetchError}). Retrying automatically.
            </p>
          </div>
        )}

        {!state && !fetchError && (
          <div className="space-y-5">
            <div className="h-16 rounded-2xl bg-[var(--surface-subtle)] animate-pulse" />
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-8 h-96 rounded-2xl bg-[var(--surface-subtle)] animate-pulse" />
              <div className="lg:col-span-4 h-96 rounded-2xl bg-[var(--surface-subtle)] animate-pulse" />
            </div>
          </div>
        )}

        {state && (
          <>
            {fetchError && (
              <div className="mb-4 px-4 py-2.5 rounded-xl border border-[var(--warn)]/40 bg-[var(--warn-soft)] text-xs font-medium text-[var(--warn)]">
                Connection paused ({fetchError}). Showing last live prices.
              </div>
            )}

            {tab === 'trade' && (
              <LiveDesk
                state={state}
                nowSec={nowSec}
                onUpdateConfig={handleUpdateConfig}
                onLogManualCall={handleLogManualCall}
                onLogSimulated={handleLogSimulated}
                onOpenTab={(t) => setTab(t)}
                logging={logging}
              />
            )}

            {tab === 'train' && (
              <TrainView
                state={state}
                training={training}
                onTrain={handleTrain}
                onApplyConfig={handleUpdateConfig}
              />
            )}

            {tab === 'results' && (
              <ResultsView state={state} onCleared={fetchState} />
            )}

            {tab === 'settings' && (
              <SettingsView
                config={state.config}
                theme={theme}
                onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                onSave={handleUpdateConfig}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
