import {
  computeCountdownDots,
  computeKaraokeSwitchTimes,
  computeTokenProgress,
  splitZhuyinReading,
} from '../../core/karaokeLyrics';
import type { LyricLine, LyricToken } from '../../core/lyrics';

export interface DrawKaraokeOptions {
  lines: readonly LyricLine[];
  timeSec: number;
  offsetSec: number;
  showZhuyin: boolean;
  showNeutral: boolean;
  lyricColor?: string;
  sungColor?: string;
  nextColor?: string;
}

interface TokenBox {
  x: number;
  w: number;
  zw: number;
}

function layoutTokens(
  tokens: readonly LyricToken[],
  measure: (text: string, px: number) => number,
  size: number,
  showZhuyin: boolean,
): { boxes: TokenBox[]; total: number } {
  const zpx = Math.max(8, Math.round(size * 0.32));
  const gap = size * 0.06;
  const boxes: TokenBox[] = [];
  let x = 0;
  for (const tok of tokens) {
    const w = tok.text.trim() ? measure(tok.text, size) : size * 0.3;
    const zw =
      showZhuyin && tok.reading && splitZhuyinReading(tok.reading)
        ? measure('ㄨ', zpx) * 1.45
        : 0;
    boxes.push({ x, w, zw });
    x += w + zw + gap;
  }
  return { boxes, total: Math.max(0, x - gap) };
}

function splitTokensToWidth(
  tokens: readonly LyricToken[],
  maxWidth: number,
  measure: (text: string, px: number) => number,
  size: number,
  showZhuyin: boolean,
): { first: number; tokens: LyricToken[] }[] {
  const parts: { first: number; tokens: LyricToken[] }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const last = parts[parts.length - 1];
    if (
      !last ||
      layoutTokens([...last.tokens, tok], measure, size, showZhuyin).total >
        Math.max(1, maxWidth)
    ) {
      parts.push({ first: i, tokens: [tok] });
    } else {
      last.tokens.push(tok);
    }
  }
  return parts;
}

export class KaraokeLyricsCanvas {
  private ctx: CanvasRenderingContext2D;
  private lastSignature = '';
  private resizeObserver: ResizeObserver | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    onResize?: () => void,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('無法取得 2D 畫布內容');
    }
    this.ctx = ctx;
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.invalidate();
        onResize?.();
      });
      this.resizeObserver.observe(canvas);
    }
  }

  invalidate(): void {
    this.lastSignature = '';
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  draw(opts: DrawKaraokeOptions): void {
    const {
      lines,
      timeSec,
      offsetSec,
      showZhuyin,
      showNeutral,
      lyricColor = '#f1f1f4',
      sungColor = '#6ee7b7',
      nextColor = '#9ca3af',
    } = opts;

    const t = Math.max(0, timeSec + offsetSec);
    const switches = computeKaraokeSwitchTimes(lines);
    let cur = -1;
    for (let i = 0; i < switches.length; i++) {
      if (switches[i]! <= t) cur = i;
      else break;
    }

    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w <= 0 || h <= 0) return;

    const signature = `${Math.floor(t * 60)}:${offsetSec}:${cur}:${showZhuyin}:${showNeutral}:${w}:${h}:${lines.length}`;
    if (signature === this.lastSignature) return;
    this.lastSignature = signature;

    const dpr = typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1;
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    c.textAlign = 'center';
    c.textBaseline = 'middle';

    if (lines.length === 0) {
      c.font = '600 16px sans-serif';
      c.fillStyle = nextColor;
      c.fillText('此歌曲沒有字幕', w / 2, h / 2);
      return;
    }

    if (cur < 0) {
      const first = lines[0];
      const count = computeCountdownDots(first, t);
      if (count > 0) {
        c.font = `700 ${Math.min(h * 0.28, 64)}px sans-serif`;
        c.fillStyle = sungColor;
        c.fillText('●'.repeat(count), w / 2, h * 0.42);
      }
      if (first) {
        const previewSize = Math.min(h * 0.14, w * 0.08, 36);
        c.font = `600 ${previewSize}px sans-serif`;
        c.fillStyle = nextColor;
        c.fillText(first.text, w / 2, h * 0.72);
      }
      return;
    }

    const source = lines[cur];
    if (!source) return;

    const count = computeCountdownDots(source, t);
    if (count > 0) {
      c.font = `700 ${Math.min(h * 0.28, 64)}px sans-serif`;
      c.fillStyle = sungColor;
      c.fillText('●'.repeat(count), w / 2, h * 0.45);
      return;
    }

    const horizontal = w > h;
    const size = Math.min(
      horizontal ? h * 0.19 : Math.min(h * 0.16, w * 0.1),
      56,
    );
    const measure = (text: string, px: number) => {
      c.font = `700 ${px}px sans-serif`;
      return c.measureText(text).width;
    };

    // 無逐字時間標記的行：整行顯示即可
    if (source.tokens.length === 0) {
      c.font = `700 ${size}px sans-serif`;
      c.fillStyle = t >= source.time ? sungColor : lyricColor;
      c.textAlign = 'center';
      c.fillText(source.text, w / 2, h * 0.4, Math.max(1, w - 32));
      const next = lines[cur + 1];
      if (next) {
        c.font = `600 ${Math.round(size * 0.72)}px sans-serif`;
        c.fillStyle = nextColor;
        c.fillText(next.text, w / 2, h * 0.7, Math.max(1, w - 32));
      }
      return;
    }

    const parts = splitTokensToWidth(
      source.tokens,
      Math.max(1, w - 32),
      measure,
      size,
      showZhuyin,
    );
    let partIndex = 0;
    const lineEnd = lines[cur + 1]?.time ?? source.time + 4;
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i]!;
      const firstTok = part.tokens[0];
      const partStart =
        firstTok && typeof firstTok.start === 'number'
          ? firstTok.start
          : source.time +
            ((lineEnd - source.time) * part.first) / source.tokens.length;
      if (t < partStart) break;
      partIndex = i;
    }

    const visibleTokens = parts[partIndex]?.tokens ?? [];
    const lay = layoutTokens(visibleTokens, measure, size, showZhuyin);
    const x0 = (w - lay.total) / 2;
    const y = h * 0.4;

    visibleTokens.forEach((tok, i) => {
      const b = lay.boxes[i]!;
      const p = computeTokenProgress(tok, t) ?? (t >= source.time ? 1 : 0);
      c.save();
      c.translate(x0 + b.x, y);
      c.font = `700 ${size}px sans-serif`;
      c.textAlign = 'left';
      c.fillStyle = lyricColor;
      c.fillText(tok.text, 0, 0);
      if (p > 0) {
        c.save();
        c.beginPath();
        c.rect(0, -size, b.w * p, size * 2);
        c.clip();
        c.fillStyle = sungColor;
        c.fillText(tok.text, 0, 0);
        c.restore();
      }

      const r = showZhuyin && tok.reading ? splitZhuyinReading(tok.reading) : null;
      if (r && b.zw > 0) {
        const fz = Math.max(8, Math.round(size * 0.32));
        const drawReading = (color: string) => {
          c.fillStyle = color;
          c.font = `600 ${fz}px sans-serif`;
          const totalH = r.symbols.length * fz * 1.04;
          const top = -totalH / 2;
          for (let k = 0; k < r.symbols.length; k++) {
            c.fillText(r.symbols[k]!, b.w + 3, top + k * fz * 1.04);
            if (k === r.symbols.length - 1 && r.tone) {
              c.font = `600 ${fz * 0.72}px sans-serif`;
              c.fillText(r.tone, b.w + fz * 0.6, top + k * fz * 1.04 - fz * 0.34);
              c.font = `600 ${fz}px sans-serif`;
            }
          }
          if (r.neutral && showNeutral) {
            c.font = `600 ${fz}px sans-serif`;
            c.fillText('˙', b.w + 3, top - fz * 0.42);
          }
        };
        drawReading(lyricColor);
        if (p > 0) {
          c.save();
          c.beginPath();
          c.rect(b.w, -size, b.zw * p, size * 2);
          c.clip();
          drawReading(sungColor);
          c.restore();
        }
      }
      c.restore();
    });

    const nextText =
      parts[partIndex + 1]?.tokens.map((tok) => tok.text).join('') ??
      lines[cur + 1]?.text ??
      '';
    if (nextText) {
      c.font = `600 ${Math.round(size * 0.72)}px sans-serif`;
      c.fillStyle = nextColor;
      c.textAlign = 'center';
      c.fillText(nextText, w / 2, h * 0.72, Math.max(1, w - 32));
    }
  }
}
