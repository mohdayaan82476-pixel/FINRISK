import React, { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Loader2, RotateCcw, Sliders } from 'lucide-react';
import { DEFAULT_WHAT_IF_CONFIG, WhatIfConfig } from '../../utils/whatIfRiskEngine';

interface WhatIfPanelProps {
  config: WhatIfConfig;
  baselineConfig?: WhatIfConfig;
  onChange: (next: WhatIfConfig) => void;
  onReset: () => void;
  onApplyToLive?: () => void;
  isAdmin?: boolean;
  applyingLive?: boolean;
  baselineFlagged: number;
  simulatedFlagged: number;
  simulatedHigh: number;
  hasStreamedData: boolean;
}

export const WhatIfPanel: React.FC<WhatIfPanelProps> = ({
  config,
  baselineConfig = DEFAULT_WHAT_IF_CONFIG,
  onChange,
  onReset,
  onApplyToLive,
  isAdmin = false,
  applyingLive = false,
  baselineFlagged,
  simulatedFlagged,
  simulatedHigh,
  hasStreamedData,
}) => {
  const [expanded, setExpanded] = useState(false);

  const isModified =
    config.highAmountThreshold !== baselineConfig.highAmountThreshold ||
    config.alertScoreCutoff !== baselineConfig.alertScoreCutoff ||
    config.highRiskCutoff !== baselineConfig.highRiskCutoff;

  const delta = simulatedFlagged - baselineFlagged;

  return (
    <section
      aria-label="What-If risk threshold simulation"
      className={`rounded-xl border transition-colors ${
        isModified
          ? 'border-amber-500/40 bg-amber-500/5'
          : 'border-fintech-border bg-fintech-card'
      } shadow-fintech-sm`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
        <button
          type="button"
          onClick={() => setExpanded((open) => !open)}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
              isModified
                ? 'border-amber-500/35 bg-amber-500/15 text-amber-500 dark:text-amber-300'
                : 'border-fintech-border bg-fintech-bg text-fintech-accent'
            }`}
          >
            <Sliders className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-fintech-text">Risk Rules / What-If</h3>
              {isModified ? (
                <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  Simulation Active (In-Memory Only)
                </span>
              ) : (
                <span className="rounded-full border border-fintech-border bg-fintech-bg px-2 py-0.5 text-[10px] font-medium text-fintech-muted">
                  Interactive Thresholds
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-fintech-muted">
              Test threshold changes on KPI cards &amp; charts in real time without modifying saved database records.
            </p>
          </div>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {(isModified || hasStreamedData) && (
            <span className="hidden font-mono text-[11px] text-fintech-muted sm:inline">
              Flagged: <strong className="text-fintech-text">{simulatedFlagged}</strong>
              {isModified && delta !== 0 && (
                <span className={delta > 0 ? 'ml-1 text-rose-500' : 'ml-1 text-emerald-500'}>
                  ({delta > 0 ? `+${delta}` : delta} vs baseline)
                </span>
              )}
            </span>
          )}
          {isModified && isAdmin && onApplyToLive && (
            <button
              type="button"
              onClick={onApplyToLive}
              disabled={applyingLive}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-60"
              title="Persist these What-If thresholds to live backend rules and re-analyze ledger"
            >
              {applyingLive ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              {applyingLive ? 'Applying...' : 'Apply to Live Rules'}
            </button>
          )}
          {isModified && (
            <button
              type="button"
              onClick={onReset}
              disabled={applyingLive}
              className="inline-flex items-center gap-1.5 rounded-lg border border-fintech-border bg-fintech-card px-2.5 py-1.5 text-xs font-semibold text-fintech-text transition-colors hover:bg-fintech-bg disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((open) => !open)}
            aria-label={expanded ? 'Collapse Risk Rules / What-If panel' : 'Expand Risk Rules / What-If panel'}
            className="inline-flex items-center gap-1 rounded-lg border border-fintech-border bg-fintech-card px-2.5 py-1.5 text-xs font-semibold text-fintech-text transition-colors hover:bg-fintech-bg"
          >
            {expanded ? 'Hide Sliders' : 'Adjust Sliders'}
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-fintech-border px-4 py-4">
          <div className="grid gap-5 md:grid-cols-3">
            {/* High-Value Amount Threshold */}
            <div className="rounded-lg border border-fintech-border bg-fintech-bg p-3.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="whatif-high-amount" className="text-xs font-semibold text-fintech-text">
                  High-Value Amount Threshold
                </label>
                <span className="font-mono text-xs font-bold text-fintech-accent">
                  ₹{config.highAmountThreshold.toLocaleString('en-IN')}
                </span>
              </div>
              <input
                id="whatif-high-amount"
                type="range"
                min={10000}
                max={200000}
                step={5000}
                value={config.highAmountThreshold}
                onChange={(event) =>
                  onChange({ ...config, highAmountThreshold: Number(event.target.value) })
                }
                className="mt-3 h-1.5 w-full cursor-pointer accent-blue-500"
              />
              <div className="mt-1.5 flex justify-between font-mono text-[10px] text-fintech-muted">
                <span>₹10,000</span>
                <span>Live: ₹{baselineConfig.highAmountThreshold.toLocaleString('en-IN')}</span>
                <span>₹2,00,000</span>
              </div>
            </div>

            {/* Alert Score Cutoff */}
            <div className="rounded-lg border border-fintech-border bg-fintech-bg p-3.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="whatif-alert-cutoff" className="text-xs font-semibold text-fintech-text">
                  Risk Score Alert Cutoff
                </label>
                <span className="font-mono text-xs font-bold text-amber-500">
                  {config.alertScoreCutoff} / 100
                </span>
              </div>
              <input
                id="whatif-alert-cutoff"
                type="range"
                min={15}
                max={80}
                step={5}
                value={config.alertScoreCutoff}
                onChange={(event) =>
                  onChange({ ...config, alertScoreCutoff: Number(event.target.value) })
                }
                className="mt-3 h-1.5 w-full cursor-pointer accent-amber-500"
              />
              <div className="mt-1.5 flex justify-between font-mono text-[10px] text-fintech-muted">
                <span>15</span>
                <span>Live: {baselineConfig.alertScoreCutoff}</span>
                <span>80</span>
              </div>
            </div>

            {/* High-Risk Classification Cutoff */}
            <div className="rounded-lg border border-fintech-border bg-fintech-bg p-3.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="whatif-high-cutoff" className="text-xs font-semibold text-fintech-text">
                  High-Risk Tier Cutoff
                </label>
                <span className="font-mono text-xs font-bold text-rose-500">
                  {config.highRiskCutoff} / 100
                </span>
              </div>
              <input
                id="whatif-high-cutoff"
                type="range"
                min={40}
                max={95}
                step={5}
                value={config.highRiskCutoff}
                onChange={(event) =>
                  onChange({ ...config, highRiskCutoff: Number(event.target.value) })
                }
                className="mt-3 h-1.5 w-full cursor-pointer accent-rose-500"
              />
              <div className="mt-1.5 flex justify-between font-mono text-[10px] text-fintech-muted">
                <span>40</span>
                <span>Live: {baselineConfig.highRiskCutoff}</span>
                <span>95</span>
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-fintech-muted">
            <span>
              Simulated totals: <strong className="font-mono text-fintech-text">{simulatedFlagged}</strong> flagged alerts ·{' '}
              <strong className="font-mono text-rose-500">{simulatedHigh}</strong> high-risk transactions
            </span>
            <span>
              {isAdmin
                ? 'Simulation is in-memory until you click "Apply to Live Rules".'
                : 'Read-only simulation — only administrators can promote thresholds to live rules.'}
            </span>
          </div>
        </div>
      )}
    </section>
  );
};
