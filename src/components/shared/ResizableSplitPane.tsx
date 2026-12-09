import { PanelRightOpen } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';

const MIN_LEFT_PERCENT = 25;
const MAX_LEFT_PERCENT = 80;
const DEFAULT_STORAGE_KEY = 'hacklab.studio.splitRatio';

function clampPercent(val: number): number {
  return Math.min(MAX_LEFT_PERCENT, Math.max(MIN_LEFT_PERCENT, val));
}

function readStoredRatio(storageKey: string, fallback: number): number {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return clampPercent(parsed);
      }
    }
  } catch {
    // ignore storage access issues
  }
  return clampPercent(fallback);
}

export function useStoredCollapsed(storageKey: string, defaultValue = false): [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
  const [collapsed, setCollapsedState] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw === '1' || raw === 'true') return true;
      if (raw === '0' || raw === 'false') return false;
    } catch {
      // ignore storage errors
    }
    return defaultValue;
  });

  const setCollapsed = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setCollapsedState((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        try {
          localStorage.setItem(storageKey, resolved ? '1' : '0');
        } catch {
          // ignore storage errors
        }
        return resolved;
      });
    },
    [storageKey]
  );

  return [collapsed, setCollapsed];
}

export interface ResizableSplitPaneProps {
  left: React.ReactNode;
  right: React.ReactNode;
  rightCollapsed: boolean;
  onToggleRightCollapsed: () => void;
  storageKey?: string;
  defaultLeftPercent?: number;
  collapsedLabel?: string;
}

export function ResizableSplitPane({
  left,
  right,
  rightCollapsed,
  onToggleRightCollapsed,
  storageKey = DEFAULT_STORAGE_KEY,
  defaultLeftPercent = 50,
  collapsedLabel = 'Tests & Results',
}: ResizableSplitPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [leftPercent, setLeftPercent] = useState<number>(() =>
    readStoredRatio(storageKey, defaultLeftPercent)
  );
  const leftPercentRef = useRef<number>(leftPercent);
  leftPercentRef.current = leftPercent;

  const [isDragging, setIsDragging] = useState(false);
  const draggingRef = useRef(false);

  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
    return window.matchMedia('(min-width: 1024px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Re-sync ratio if storageKey changes
  useEffect(() => {
    const next = readStoredRatio(storageKey, defaultLeftPercent);
    leftPercentRef.current = next;
    setLeftPercent(next);
  }, [storageKey, defaultLeftPercent]);

  const persistRatio = useCallback(
    (pct: number) => {
      try {
        localStorage.setItem(storageKey, String(pct));
      } catch {
        // ignore storage access issues
      }
    },
    [storageKey]
  );

  // Window-level pointer listeners for smooth, glitch-free divider resizing
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!draggingRef.current) return;
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const raw = ((e.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.round(clampPercent(raw) * 10) / 10;
      leftPercentRef.current = clamped;
      setLeftPercent(clamped);
    };

    const stopDragging = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      setIsDragging(false);
      persistRatio(leftPercentRef.current);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopDragging);
    window.addEventListener('pointercancel', stopDragging);
    window.addEventListener('blur', stopDragging);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopDragging);
      window.removeEventListener('pointercancel', stopDragging);
      window.removeEventListener('blur', stopDragging);
    };
  }, [persistRatio]);

  const handleDividerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    draggingRef.current = true;
    setIsDragging(true);
  };

  const handleDividerDoubleClick = () => {
    const resetVal = 50;
    leftPercentRef.current = resetVal;
    setLeftPercent(resetVal);
    persistRatio(resetVal);
  };

  const handleDividerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (e.key === 'ArrowLeft') next = clampPercent(leftPercentRef.current - 2);
    else if (e.key === 'ArrowRight') next = clampPercent(leftPercentRef.current + 2);
    else if (e.key === 'Home') next = MIN_LEFT_PERCENT;
    else if (e.key === 'End') next = MAX_LEFT_PERCENT;
    else if (e.key === 'Enter' || e.key === ' ') next = clampPercent(defaultLeftPercent);

    if (next !== null) {
      e.preventDefault();
      leftPercentRef.current = next;
      setLeftPercent(next);
      persistRatio(next);
    }
  };

  if (isDesktop) {
    return (
      <div
        ref={containerRef}
        className={`flex h-full min-h-0 w-full min-w-0 flex-row overflow-hidden ${
          isDragging ? 'cursor-col-resize select-none' : ''
        }`}
      >
        {/* Left Pane (Code / Schematic Editor) */}
        <div
          className={`flex min-h-0 min-w-0 flex-col overflow-hidden ${
            rightCollapsed ? 'flex-1' : 'shrink-0'
          }`}
          style={rightCollapsed ? { width: '100%' } : { width: `${leftPercent}%` }}
        >
          {left}
        </div>

        {/* Interactive Vertical Divider OR Docked Collapsed Edge Strip */}
        {!rightCollapsed ? (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize editor and side panel"
              aria-valuemin={MIN_LEFT_PERCENT}
              aria-valuemax={MAX_LEFT_PERCENT}
              aria-valuenow={Math.round(leftPercent)}
              tabIndex={0}
              title="Drag to resize · Double-click to reset (50%)"
              onPointerDown={handleDividerPointerDown}
              onDoubleClick={handleDividerDoubleClick}
              onKeyDown={handleDividerKeyDown}
              style={{ touchAction: 'none' }}
              className={`group relative z-10 flex w-1.5 shrink-0 cursor-col-resize items-center justify-center border-x border-slate-800/90 transition-colors focus:outline-none ${
                isDragging
                  ? 'bg-emerald-500/55'
                  : 'bg-slate-900 hover:bg-emerald-500/35 focus:bg-emerald-500/40'
              }`}
            >
              {/* Wider invisible hit target for easy grabbing */}
              <div className="absolute inset-y-0 -right-1.5 -left-1.5 cursor-col-resize" />
              {/* Center subtle grip indicator */}
              <div
                className={`pointer-events-none h-9 w-0.5 rounded-full transition-colors ${
                  isDragging
                    ? 'bg-emerald-300'
                    : 'bg-slate-600/80 group-hover:bg-emerald-300'
                }`}
              />
            </div>

            {/* Right Pane (Tests / Results / Specification / Debugger / Sandbox) */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {right}
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={onToggleRightCollapsed}
            title={`Show ${collapsedLabel}`}
            aria-label={`Show ${collapsedLabel}`}
            className="flex w-9 shrink-0 flex-col items-center justify-start gap-3 border-l border-slate-800 bg-slate-900/90 pt-3 text-slate-400 transition hover:bg-slate-800 hover:text-emerald-300"
          >
            <PanelRightOpen className="h-4 w-4 shrink-0" />
            <span
              className="text-[11px] font-medium tracking-wide whitespace-nowrap"
              style={{ writingMode: 'vertical-rl', textOrientation: 'mixed' }}
            >
              {collapsedLabel}
            </span>
          </button>
        )}
      </div>
    );
  }

  // Mobile / Narrow screens (< 1024px): clean vertical stack with bottom reopen bar when collapsed
  return (
    <div
      ref={containerRef}
      className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden"
    >
      <div
        className={`flex min-h-[260px] min-w-0 flex-1 flex-col overflow-hidden ${
          !rightCollapsed ? 'border-b border-slate-800' : ''
        }`}
      >
        {left}
      </div>

      {!rightCollapsed ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {right}
        </div>
      ) : (
        <button
          type="button"
          onClick={onToggleRightCollapsed}
          title={`Show ${collapsedLabel}`}
          aria-label={`Show ${collapsedLabel}`}
          className="flex shrink-0 items-center justify-center gap-1.5 border-t border-slate-800 bg-slate-900/90 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-emerald-300"
        >
          <PanelRightOpen className="h-3.5 w-3.5" />
          <span>Show {collapsedLabel}</span>
        </button>
      )}
    </div>
  );
}
