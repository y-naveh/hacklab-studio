import { useEffect, useRef } from 'react';
import { SCREEN_HEIGHT, SCREEN_WIDTH, SCREEN_WORDS } from '../../core/asm/cpu';

interface ScreenCanvasProps {
  /** 8192 words representing 512x256 monochrome pixels (bit x & 15, LSB = leftmost, 1 = black, 0 = white). */
  buffer: Int16Array | null;
  /** Optional expected screen buffer for Visual Screen Diff overlay. */
  expectedBuffer?: Int16Array | null;
  /** Incremented whenever buffer contents change so canvas repaints. */
  version?: number;
  className?: string;
}

export function ScreenCanvas({
  buffer,
  expectedBuffer = null,
  version = 0,
  className = '',
}: ScreenCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = ctx.createImageData(SCREEN_WIDTH, SCREEN_HEIGHT);
    const data = img.data;

    for (let i = 0; i < SCREEN_WORDS; i++) {
      const actualWord = buffer ? buffer[i] & 0xffff : 0;
      const expWord = expectedBuffer ? expectedBuffer[i] & 0xffff : actualWord;
      const row = i >> 5; // 32 words per row
      const colWord = i & 31;
      const basePixel = (row * SCREEN_WIDTH + colWord * 16) * 4;

      for (let b = 0; b < 16; b++) {
        const aBit = (actualWord >> b) & 1;
        const eBit = (expWord >> b) & 1;
        const off = basePixel + b * 4;

        if (expectedBuffer && aBit !== eBit) {
          if (aBit === 1 && eBit === 0) {
            // Extra pixel drawn (red)
            data[off] = 244;
            data[off + 1] = 63;
            data[off + 2] = 94;
            data[off + 3] = 255;
          } else {
            // Missing expected pixel (cyan)
            data[off] = 6;
            data[off + 1] = 182;
            data[off + 2] = 212;
            data[off + 3] = 255;
          }
        } else if (aBit === 1) {
          // Black pixel
          data[off] = 15;
          data[off + 1] = 23;
          data[off + 2] = 42;
          data[off + 3] = 255;
        } else {
          // White pixel
          data[off] = 248;
          data[off + 1] = 250;
          data[off + 2] = 252;
          data[off + 3] = 255;
        }
      }
    }

    ctx.putImageData(img, 0, 0);
  }, [buffer, expectedBuffer, version]);

  return (
    <canvas
      ref={canvasRef}
      width={SCREEN_WIDTH}
      height={SCREEN_HEIGHT}
      className={`w-full rounded border border-slate-700 bg-white [image-rendering:pixelated] ${className}`}
    />
  );
}
