import { Keyboard } from 'lucide-react';
import { useState } from 'react';
import { domKeyToCode, KEY_CODES, keyCodeName } from '../../core/asm/keyboard';

interface KeyboardPadProps {
  activeKey: number;
  onKeyChange: (code: number) => void;
}

const QUICK_KEYS = [
  { label: '←', code: KEY_CODES.LEFT },
  { label: '↑', code: KEY_CODES.UP },
  { label: '→', code: KEY_CODES.RIGHT },
  { label: '↓', code: KEY_CODES.DOWN },
  { label: 'SPACE', code: KEY_CODES.SPACE },
  { label: 'ENTER', code: KEY_CODES.ENTER },
  { label: 'ESC', code: KEY_CODES.ESC },
];

export function KeyboardPad({ activeKey, onKeyChange }: KeyboardPadProps) {
  const [focused, setFocused] = useState(false);

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
          <Keyboard className="h-3.5 w-3.5 text-emerald-400" />
          <span>Keyboard (RAM[24576])</span>
        </div>
        <span className="rounded bg-slate-800 px-2 py-0.5 font-mono-code text-xs text-emerald-300">
          {keyCodeName(activeKey)} ({activeKey})
        </span>
      </div>

      <div
        tabIndex={0}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          onKeyChange(0);
        }}
        onKeyDown={(e) => {
          const code = domKeyToCode(e.key);
          if (code > 0) {
            e.preventDefault();
            onKeyChange(code);
          }
        }}
        onKeyUp={() => onKeyChange(0)}
        className={`mb-2 cursor-pointer rounded border px-3 py-1.5 text-center text-xs transition ${
          focused
            ? 'border-emerald-500 bg-emerald-500/10 text-emerald-200'
            : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-600'
        }`}
      >
        {focused ? 'Capturing keyboard input — press & hold any key' : 'Click here to type live keys'}
      </div>

      <div className="flex flex-wrap gap-1">
        {QUICK_KEYS.map((k) => (
          <button
            key={k.code}
            type="button"
            onMouseDown={() => onKeyChange(k.code)}
            onMouseUp={() => onKeyChange(0)}
            onMouseLeave={() => {
              if (activeKey === k.code) onKeyChange(0);
            }}
            className={`rounded border px-2 py-1 font-mono-code text-[11px] transition ${
              activeKey === k.code
                ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100'
                : 'border-slate-700 bg-slate-800/80 text-slate-300 hover:border-slate-500'
            }`}
          >
            {k.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => onKeyChange(0)}
          className="ml-auto rounded border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200"
        >
          Release
        </button>
      </div>
    </div>
  );
}
