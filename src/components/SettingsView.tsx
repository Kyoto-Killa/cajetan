import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import type { AdvisorConfig, OrderMode } from '../types.ts';

interface SettingsViewProps {
  config: AdvisorConfig;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onSave: (patch: Partial<AdvisorConfig>) => Promise<void>;
}

const PRESETS: Array<{
  id: string;
  title: string;
  desc: string;
  patch: Partial<AdvisorConfig>;
}> = [
  {
    id: 'conservative',
    title: 'Conservative',
    desc: 'Fewer bets, stronger edge required (2.5¢), gentle sizing.',
    patch: { minEdge: 0.025, maxStake: 0.015, dailyStop: 0.04, confirmSeconds: 25, orderMode: 'maker' },
  },
  {
    id: 'balanced',
    title: 'Balanced',
    desc: 'Best mix of fill rate and profit discipline (1.5¢, low-fee maker).',
    patch: { minEdge: 0.015, maxStake: 0.02, dailyStop: 0.05, confirmSeconds: 15, orderMode: 'maker' },
  },
  {
    id: 'active',
    title: 'Active',
    desc: 'Catches smaller edges faster (1.0¢, 10s check) for faster learning.',
    patch: { minEdge: 0.01, maxStake: 0.02, dailyStop: 0.06, confirmSeconds: 10, orderMode: 'maker' },
  },
];

export function SettingsView({ config, theme, onToggleTheme, onSave }: SettingsViewProps) {
  const [draft, setDraft] = useState<AdvisorConfig>(config);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  async function handleSave() {
    setSaving(true);
    setSavedMsg(null);
    try {
      await onSave(draft);
      setSavedMsg('Saved');
      setTimeout(() => setSavedMsg(null), 2500);
    } finally {
      setSaving(false);
    }
  }

  async function applyPreset(patch: Partial<AdvisorConfig>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    await onSave(patch);
    setSavedMsg('Preset applied');
    setTimeout(() => setSavedMsg(null), 2500);
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display italic text-3xl sm:text-4xl font-semibold text-[var(--ink)] tracking-tight leading-none">
            Settings
          </h1>
          <p className="text-sm text-[var(--ink-muted)] mt-2">
            Pick a preset or tune your bankroll, ML blending, and risk limits.
          </p>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-[var(--surface)] border border-[var(--line)] text-[var(--ink)] hover:border-[var(--gold)] transition-colors focus-ring"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="w-3.5 h-3.5 text-[var(--gold)]" aria-hidden="true" />
              Light linen
            </>
          ) : (
            <>
              <Moon className="w-3.5 h-3.5 text-[var(--gold)]" aria-hidden="true" />
              Dark obsidian
            </>
          )}
        </button>
      </div>

      {/* Style Presets */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {PRESETS.map((p) => {
          const active = Math.abs(draft.minEdge - (p.patch.minEdge ?? 0)) < 0.001;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => void applyPreset(p.patch)}
              className={`rounded-2xl p-4 border text-left transition-colors focus-ring ${
                active
                  ? 'bg-[var(--surface)] border-[var(--gold)]'
                  : 'bg-[var(--surface)]/70 border-[var(--line)] hover:border-[var(--line-strong)]'
              }`}
            >
              <div className="text-sm font-semibold text-[var(--ink)]">{p.title}</div>
              <p className="text-xs text-[var(--ink-muted)] mt-1 leading-relaxed">{p.desc}</p>
            </button>
          );
        })}
      </section>

      {/* Core Controls */}
      <section className="surface-card rounded-2xl p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label htmlFor="s-bankroll" className="block text-xs text-[var(--ink-muted)] mb-1.5">
              Paper bankroll ($)
            </label>
            <input
              id="s-bankroll"
              type="number"
              min={50}
              step={50}
              value={draft.bankroll}
              onChange={(e) => setDraft({ ...draft, bankroll: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg text-sm font-mono-num bg-[var(--surface-subtle)] border border-[var(--line)] text-[var(--ink)] focus-ring"
            />
          </div>

          <div>
            <label htmlFor="s-order" className="block text-xs text-[var(--ink-muted)] mb-1.5">
              Default order type
            </label>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)]">
              {(['maker', 'taker'] as OrderMode[]).map((m) => (
                <button
                  key={m}
                  id={m === 'maker' ? 's-order' : undefined}
                  type="button"
                  onClick={() => setDraft({ ...draft, orderMode: m })}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors focus-ring ${
                    draft.orderMode === m
                      ? 'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)]'
                      : 'text-[var(--ink-muted)] border border-transparent'
                  }`}
                >
                  {m === 'maker' ? 'Maker (low fee)' : 'Taker (instant)'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs text-[var(--ink-muted)] mb-1.5">
              <label htmlFor="s-edge">Min edge to trigger</label>
              <span className="font-mono-num text-[var(--ink)] font-medium">
                {(draft.minEdge * 100).toFixed(1)}¢
              </span>
            </div>
            <input
              id="s-edge"
              type="range"
              min={0.5}
              max={6}
              step={0.5}
              value={draft.minEdge * 100}
              onChange={(e) => setDraft({ ...draft, minEdge: Number(e.target.value) / 100 })}
              className="w-full accent-[var(--gold)]"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs text-[var(--ink-muted)] mb-1.5">
              <label htmlFor="s-stake">Max bet per round</label>
              <span className="font-mono-num text-[var(--ink)] font-medium">
                {(draft.maxStake * 100).toFixed(1)}% (${Math.round(draft.bankroll * draft.maxStake)})
              </span>
            </div>
            <input
              id="s-stake"
              type="range"
              min={0.5}
              max={10}
              step={0.5}
              value={draft.maxStake * 100}
              onChange={(e) => setDraft({ ...draft, maxStake: Number(e.target.value) / 100 })}
              className="w-full accent-[var(--gold)]"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs text-[var(--ink-muted)] mb-1.5">
              <label htmlFor="s-stop">Daily loss stop</label>
              <span className="font-mono-num text-[var(--ink)] font-medium">
                {(draft.dailyStop * 100).toFixed(0)}% (−${Math.round(draft.bankroll * draft.dailyStop)})
              </span>
            </div>
            <input
              id="s-stop"
              type="range"
              min={2}
              max={20}
              step={1}
              value={draft.dailyStop * 100}
              onChange={(e) => setDraft({ ...draft, dailyStop: Number(e.target.value) / 100 })}
              className="w-full accent-[var(--gold)]"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs text-[var(--ink-muted)] mb-1.5">
              <label htmlFor="s-ml">Trained ML blend weight</label>
              <span className="font-mono-num text-[var(--ink)] font-medium">
                {draft.useMLHybrid ? `${Math.round(draft.mlWeight * 100)}%` : 'Off'}
              </span>
            </div>
            <input
              id="s-ml"
              type="range"
              min={0}
              max={60}
              step={5}
              value={draft.mlWeight * 100}
              onChange={(e) => setDraft({ ...draft, mlWeight: Number(e.target.value) / 100 })}
              className="w-full accent-[var(--gold)]"
            />
          </div>
        </div>

        <div className="pt-4 hairline-t grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {(
            [
              ['useMLHybrid', 'Use trained ML hybrid (with safety gate)'],
              ['autoRecord', 'Auto-log paper bets when edge holds'],
              ['useAutoCalibration', 'Auto-calibrate win odds over time'],
              ['useDrawdownGuard', 'Shrink bet sizes during drawdowns'],
            ] as Array<[keyof AdvisorConfig, string]>
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2.5 cursor-pointer text-[var(--ink-muted)] hover:text-[var(--ink)]">
              <input
                type="checkbox"
                checked={Boolean(draft[key])}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
                className="accent-[var(--gold)] w-4 h-4 rounded"
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        <div className="pt-4 hairline-t flex items-center justify-between gap-3">
          <span className="text-xs text-[var(--up)] font-medium">{savedMsg || ''}</span>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-5 py-2.5 rounded-lg text-xs font-semibold bg-[var(--gold)] text-[#14110c] hover:opacity-90 disabled:opacity-50 transition-opacity focus-ring"
          >
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </section>
    </div>
  );
}
