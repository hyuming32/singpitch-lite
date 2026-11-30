/**
 * 簡譜鍵盤：用按鍵一步一步改簡譜文字（和文字框共用同一段文字）。
 * 都是純函式：輸入目前文字，回傳新文字。
 */

const NOTE_RE = /^([b♭#♯]?)([0-7])('*|,*)(_{0,2})(\.?)$/;

interface NoteParts {
  acc: string;
  digit: string;
  oct: string;
  under: string;
  dot: string;
}

function split(text: string): string[] {
  return text.trim().split(/[\s　]+/).filter(Boolean);
}

function join(tokens: string[]): string {
  return tokens.join(' ');
}

function parse(tok: string): NoteParts | null {
  const m = NOTE_RE.exec(tok);
  if (!m) {
    return null;
  }
  return {
    acc: m[1] ?? '',
    digit: m[2]!,
    oct: m[3] ?? '',
    under: m[4] ?? '',
    dot: m[5] ?? '',
  };
}

function build(p: NoteParts): string {
  return `${p.acc}${p.digit}${p.oct}${p.under}${p.dot}`;
}

/** 找最後一個音符或休止符的位置 */
function lastNoteIndex(tokens: string[]): number {
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (parse(tokens[i]!)) {
      return i;
    }
  }
  return -1;
}

function editLast(
  text: string,
  fn: (p: NoteParts) => NoteParts | null,
): string {
  const tokens = split(text);
  const idx = lastNoteIndex(tokens);
  if (idx < 0) {
    return text;
  }
  const p = parse(tokens[idx]!)!;
  const next = fn(p);
  if (!next) {
    return text;
  }
  tokens[idx] = build(next);
  return join(tokens);
}

export type KeypadKey =
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '0'
  | 'octUp'
  | 'octDown'
  | 'sharp'
  | 'flat'
  | 'eighth'
  | 'dot'
  | 'extend'
  | 'breath'
  | 'bar'
  | 'backspace';

/** 按一個鍵 */
export function applyKeypadKey(text: string, key: KeypadKey): string {
  const tokens = split(text);
  switch (key) {
    case '1':
    case '2':
    case '3':
    case '4':
    case '5':
    case '6':
    case '7':
    case '0':
      return join([...tokens, key]);
    case 'octUp':
      return editLast(text, (p) => {
        if (p.digit === '0') return null;
        if (p.oct.startsWith(',')) return { ...p, oct: p.oct.slice(1) };
        if (p.oct.length >= 2) return null;
        return { ...p, oct: `${p.oct}'` };
      });
    case 'octDown':
      return editLast(text, (p) => {
        if (p.digit === '0') return null;
        if (p.oct.startsWith("'")) return { ...p, oct: p.oct.slice(1) };
        if (p.oct.length >= 2) return null;
        return { ...p, oct: `${p.oct},` };
      });
    case 'sharp':
      return editLast(text, (p) =>
        p.digit === '0' ? null : { ...p, acc: p.acc === '#' || p.acc === '♯' ? '' : '#' },
      );
    case 'flat':
      return editLast(text, (p) =>
        p.digit === '0' ? null : { ...p, acc: p.acc === 'b' || p.acc === '♭' ? '' : 'b' },
      );
    case 'eighth':
      // 四分 → 8 分 → 16 分 → 四分
      return editLast(text, (p) => ({
        ...p,
        under: p.under === '' ? '_' : p.under === '_' ? '__' : '',
      }));
    case 'dot':
      return editLast(text, (p) => ({ ...p, dot: p.dot ? '' : '.' }));
    case 'extend': {
      if (tokens.length === 0) return text;
      const last = tokens[tokens.length - 1]!;
      if (last === '|' || last === 'v') return text;
      return join([...tokens, '-']);
    }
    case 'breath': {
      const last = tokens[tokens.length - 1];
      if (!last) return text;
      const p = parse(last);
      // 換氣接在音符（或延長線）後面；休止符本來就在換氣
      if ((p && p.digit !== '0') || last === '-') {
        return join([...tokens, 'v']);
      }
      return text;
    }
    case 'bar': {
      const last = tokens[tokens.length - 1];
      if (!last || last === '|') return text;
      return join([...tokens, '|']);
    }
    case 'backspace':
      return join(tokens.slice(0, -1));
    default:
      return text;
  }
}

/** 目前最後一個音的狀態（給鍵盤按鈕亮燈用） */
export function lastNoteState(text: string): {
  eighth: 0 | 1 | 2;
  dotted: boolean;
  sharp: boolean;
  flat: boolean;
} | null {
  const tokens = split(text);
  const idx = lastNoteIndex(tokens);
  if (idx < 0) return null;
  const p = parse(tokens[idx]!)!;
  return {
    eighth: p.under.length as 0 | 1 | 2,
    dotted: p.dot === '.',
    sharp: p.acc === '#' || p.acc === '♯',
    flat: p.acc === 'b' || p.acc === '♭',
  };
}
