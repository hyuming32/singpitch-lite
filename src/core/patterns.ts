import { MAJOR_SEMITONES } from './key';

export interface PatternEvent {
  /** 相對主音的半音數；null 代表休止符 */
  semitone: number | null;
  /** 時值（以四分音符為 1 拍；8 分音符 0.5、附點四分 1.5） */
  beats: number;
  glideToNext: boolean;
  /** 此音後換氣（簡譜記號「v」）：唱短一點、留空隙吸氣，不占拍 */
  breathAfter?: boolean;
  /** 此音後有小節線（簡譜記號「|」，只用於顯示） */
  barAfter?: boolean;
}

/** 拍號：4/4、3/4 以四分音符為一拍；6/8 以附點四分音符為一拍（一小節兩拍） */
export type PatternMeter = '4/4' | '3/4' | '2/4' | '6/8';

export interface ParsedPattern {
  events: PatternEvent[];
  staccato: boolean;
}

export interface PatternDef {
  id: string;
  name: string;
  category: string;
  jianpu: string;
  /** 以空白分隔的羅馬數字和弦，平均分配於整個圖案長度上 */
  chords: string;
  glide?: boolean;
  /** 拍號，預設 4/4 */
  meter?: PatternMeter;
  /** 弱起拍數（以四分音符計），預設 0 */
  pickup?: number;
  /** 教材說明（顯示在圖案卡片上） */
  tip?: string;
  /** 建議速度（選這個圖案時自動套用） */
  suggestedBpm?: number;
}

/** 拍號資訊：barQ＝一小節幾個四分音符；clickQ＝一個「感覺拍」幾個四分音符 */
export function meterInfo(meter: PatternMeter | undefined): {
  barQ: number;
  clickQ: number;
  numerator: number;
  denominator: number;
} {
  switch (meter) {
    case '3/4':
      return { barQ: 3, clickQ: 1, numerator: 3, denominator: 4 };
    case '2/4':
      return { barQ: 2, clickQ: 1, numerator: 2, denominator: 4 };
    case '6/8':
      return { barQ: 3, clickQ: 1.5, numerator: 6, denominator: 8 };
    default:
      return { barQ: 4, clickQ: 1, numerator: 4, denominator: 4 };
  }
}

export class JianpuParseError extends Error {
  readonly index: number;

  constructor(message: string, index: number) {
    super(message);
    this.name = 'JianpuParseError';
    this.index = index;
  }
}

/** 解析時值後綴：每個「_」減半（8 分、16 分），結尾「.」為附點（×1.5） */
function durationFromSuffix(underscores: string, dot: string): number {
  const base = Math.pow(0.5, underscores.length);
  return dot ? base * 1.5 : base;
}

function parseNoteWithDuration(
  token: string,
  tokenIndex: number,
): { semi: number; beats: number } {
  const match = /^([b♭#♯]?)([1-7])([']*|[,]*)(_{0,2})(\.?)$/.exec(token);
  if (!match) {
    if (/^[b♭#♯]?[089]/.test(token) || /^[b♭#♯]?\d+/.test(token)) {
      throw new JianpuParseError(
        `第 ${tokenIndex} 個符號「${token}」無法辨識，請用 1–7`,
        tokenIndex,
      );
    }
    throw new JianpuParseError(
      `第 ${tokenIndex} 個符號「${token}」無法辨識`,
      tokenIndex,
    );
  }

  const [, acc, degStr, octStr, underscores = '', dot = ''] = match;
  const deg = Number(degStr) - 1;
  let semi = MAJOR_SEMITONES[deg] ?? 0;

  if (acc === 'b' || acc === '♭') {
    semi -= 1;
  } else if (acc === '#' || acc === '♯') {
    semi += 1;
  }

  if (octStr) {
    if (octStr.startsWith("'")) {
      semi += octStr.length * 12;
    } else if (octStr.startsWith(',')) {
      semi -= octStr.length * 12;
    }
  }

  return { semi, beats: durationFromSuffix(underscores, dot) };
}

/** 解析簡譜字串為音符事件序列 */
export function parseJianpu(text: string): ParsedPattern {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new JianpuParseError('簡譜不可為空', 1);
  }

  const rawTokens = trimmed.split(/[\s\u3000]+/);
  let staccato = false;
  if (rawTokens[rawTokens.length - 1] === '.') {
    staccato = true;
    rawTokens.pop();
    if (rawTokens.length === 0) {
      throw new JianpuParseError('簡譜不可只有跳音記號「.」', 1);
    }
  }

  const events: PatternEvent[] = [];
  let pendingGlide = false;

  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i]!;
    const tokenIndex = i + 1;

    if (tok === '|') {
      const prev = events[events.length - 1];
      if (prev) {
        prev.barAfter = true;
      }
      continue;
    }

    if (tok === 'v' || tok === 'V') {
      const prev = events[events.length - 1];
      if (!prev || pendingGlide || prev.semitone === null) {
        throw new JianpuParseError(
          `第 ${tokenIndex} 個符號「v」（換氣）前必須為音符`,
          tokenIndex,
        );
      }
      prev.breathAfter = true;
      continue;
    }

    if (tok === '~') {
      const prev = events[events.length - 1];
      if (!prev || pendingGlide || prev.semitone === null) {
        throw new JianpuParseError(
          `第 ${tokenIndex} 個符號「~」前必須為音符`,
          tokenIndex,
        );
      }
      prev.glideToNext = true;
      pendingGlide = true;
      continue;
    }

    if (tok === '-') {
      if (pendingGlide) {
        throw new JianpuParseError(
          `第 ${tokenIndex} 個符號「-」不能接在「~」之後`,
          tokenIndex,
        );
      }
      const prev = events[events.length - 1];
      if (!prev) {
        throw new JianpuParseError('第 1 個符號不能是延長記號「-」', 1);
      }
      prev.beats += 1;
      continue;
    }

    if (tok.includes('~')) {
      if (pendingGlide) {
        throw new JianpuParseError(
          `第 ${tokenIndex} 個符號「${tok}」不能連續使用「~」`,
          tokenIndex,
        );
      }
      const parts = tok.split('~');
      if (parts.some((p) => p === '')) {
        throw new JianpuParseError(
          `第 ${tokenIndex} 個符號「${tok}」滑音格式錯誤`,
          tokenIndex,
        );
      }
      for (let k = 0; k < parts.length; k++) {
        const { semi, beats } = parseNoteWithDuration(parts[k]!, tokenIndex);
        events.push({
          semitone: semi,
          beats,
          glideToNext: k < parts.length - 1,
        });
      }
      pendingGlide = false;
      continue;
    }

    const restMatch = /^0(_{0,2})(\.?)$/.exec(tok);
    if (restMatch) {
      if (pendingGlide) {
        throw new JianpuParseError(
          `第 ${tokenIndex} 個符號「0」不能作為滑音終點`,
          tokenIndex,
        );
      }
      events.push({
        semitone: null,
        beats: durationFromSuffix(restMatch[1] ?? '', restMatch[2] ?? ''),
        glideToNext: false,
      });
      pendingGlide = false;
      continue;
    }

    const { semi, beats } = parseNoteWithDuration(tok, tokenIndex);
    events.push({ semitone: semi, beats, glideToNext: false });
    pendingGlide = false;
  }

  if (pendingGlide) {
    throw new JianpuParseError(
      '簡譜不能以滑音記號「~」結尾',
      rawTokens.length,
    );
  }

  return { events, staccato };
}

/** 內建練唱圖案庫 */
export const BUILTIN_PATTERNS: readonly PatternDef[] = [
  // 五聲
  {
    id: 'five-tone-updown',
    name: '五聲上下行',
    category: '五聲',
    jianpu: '1 2 3 5 6 5 3 2 1',
    chords: 'I',
  },
  {
    id: 'five-note-updown',
    name: '五音上下行',
    category: '五聲',
    jianpu: '1 2 3 4 5 4 3 2 1',
    chords: 'I',
  },
  {
    id: 'three-note',
    name: '三音來回',
    category: '五聲',
    jianpu: '1 2 3 2 1',
    chords: 'I',
  },
  {
    id: 'five-note-desc',
    name: '五音下行',
    category: '五聲',
    jianpu: '5 4 3 2 1 -',
    chords: 'I',
  },
  {
    id: 'five-note-repeat',
    name: '五音高點重複',
    category: '五聲',
    jianpu: '1 2 3 4 5 5 5 5 4 3 2 1',
    chords: 'I',
  },
  {
    id: 'pentatonic-desc-run',
    name: '五聲下行轉音',
    category: '五聲',
    jianpu: "1' 6 5 3 2 1 -",
    chords: 'I',
  },
  // 大調
  {
    id: 'major-scale',
    name: '完整大調上下行',
    category: '大調',
    jianpu: "1 2 3 4 5 6 7 1' 7 6 5 4 3 2 1",
    chords: 'I IV I V I',
  },
  {
    id: 'major-desc',
    name: '大調下行',
    category: '大調',
    jianpu: "1' 7 6 5 4 3 2 1 -",
    chords: 'I',
  },
  {
    id: 'ninth-scale',
    name: '九度音階',
    category: '大調',
    jianpu: "1 3 5 1' 2' 1' 7 6 5 4 3 2 1",
    chords: 'I',
  },
  {
    id: 'tenth-scale',
    name: '十度延伸音階',
    category: '大調',
    jianpu: "1 2 3 4 5 6 7 1' 2' 3' 2' 1' 7 6 5 4 3 2 1",
    chords: 'I',
  },
  {
    id: 'third-sequence',
    name: '三度模進音階',
    category: '大調',
    jianpu: '1 3 2 4 3 5 4 6 5 3 1',
    chords: 'I',
  },
  // 小調
  {
    id: 'natural-minor',
    name: '自然小調',
    category: '小調',
    jianpu: "1 2 b3 4 5 b6 b7 1' b7 b6 5 4 b3 2 1",
    chords: 'i',
  },
  {
    id: 'harmonic-minor',
    name: '和聲小調',
    category: '小調',
    jianpu: "1 2 b3 4 5 b6 7 1' 7 b6 5 4 b3 2 1",
    chords: 'i iv i V i',
  },
  {
    id: 'melodic-minor',
    name: '旋律小調',
    category: '小調',
    jianpu: "1 2 b3 4 5 6 7 1' b7 b6 5 4 b3 2 1",
    chords: 'i',
  },
  {
    id: 'minor-five',
    name: '小調五音',
    category: '小調',
    jianpu: '1 2 b3 4 5 4 b3 2 1',
    chords: 'i',
  },
  {
    id: 'blues-scale',
    name: '藍調音階',
    category: '小調',
    jianpu: "1 b3 4 #4 5 b7 1' b7 5 #4 4 b3 1",
    chords: 'i',
  },
  // 跳音／琶音
  {
    id: 'fifth-leap',
    name: '五度跳躍',
    category: '跳音／琶音',
    jianpu: '1 5 1',
    chords: 'I',
  },
  {
    id: 'octave-leap',
    name: '八度跳躍',
    category: '跳音／琶音',
    jianpu: "1 1' 1",
    chords: 'I',
  },
  {
    id: 'major-arpeggio',
    name: '大三和弦分解',
    category: '跳音／琶音',
    jianpu: "1 3 5 1' 5 3 1",
    chords: 'I',
  },
  {
    id: 'major-triad-desc',
    name: '大三和弦下行',
    category: '跳音／琶音',
    jianpu: "1' 5 3 1 -",
    chords: 'I',
  },
  {
    id: 'major-arp-repeat',
    name: '八度琶音高音維持',
    category: '跳音／琶音',
    jianpu: "1 3 5 1' 1' 1' 5 3 1",
    chords: 'I',
  },
  {
    id: 'rossini-arp',
    name: '十二度羅西尼琶音',
    category: '跳音／琶音',
    jianpu: "1 3 5 1' 3' 1' 5 3 1",
    chords: 'I',
  },
  {
    id: 'minor-arpeggio',
    name: '小三和弦分解',
    category: '跳音／琶音',
    jianpu: "1 b3 5 1' 5 b3 1",
    chords: 'i',
  },
  {
    id: 'triad-return',
    name: '三和弦來回',
    category: '跳音／琶音',
    jianpu: '1 3 5 3 1',
    chords: 'I',
  },
  {
    id: 'dom7-arpeggio',
    name: '屬七和弦分解',
    category: '跳音／琶音',
    jianpu: '1 3 5 b7 5 3 1',
    chords: 'I7',
  },
  // 滑音／警笛
  {
    id: 'fifth-glide',
    name: '五度滑音',
    category: '滑音／警笛',
    jianpu: '1~5~1',
    chords: 'I',
    glide: true,
  },
  {
    id: 'octave-siren',
    name: '八度警笛',
    category: '滑音／警笛',
    jianpu: "1~1'~1",
    chords: 'I',
    glide: true,
  },
  {
    id: 'hold-glide',
    name: '定點滑向',
    category: '滑音／警笛',
    jianpu: '1 - 1~5 - -',
    chords: 'I',
    glide: true,
  },
  // 基礎
  {
    id: 'long-tone',
    name: '單音長音',
    category: '基礎',
    jianpu: '1 - - -',
    chords: 'I',
  },
  {
    id: 'chromatic',
    name: '半音階',
    category: '基礎',
    jianpu: "1 #1 2 #2 3 4 #4 5 #5 6 #6 7 1' 7 b7 6 b6 5 b5 4 3 b3 2 b2 1",
    chords: 'I',
  },
  // 視唱階梯（依《The Singing Companion》36 課的進度：一次只加一個新音或新節奏）
  {
    id: 'ladder-sol-mi',
    name: '1. Sol–Mi 呼喚',
    category: '視唱階梯',
    jianpu: '5 5 3 0 | 5 5 3 0 | 5 3 5 3 | 5 - 3 0',
    chords: 'I',
    tip: '只用 Sol、Mi 兩個音（小三度，像喊人「喂—」）。0 是空一拍，順便吸氣。',
  },
  {
    id: 'ladder-add-la',
    name: '2. 加入 La',
    category: '視唱階梯',
    jianpu: '5 5 6 6 | 5 5 3 0 | 5 6 5 3 | 5 - 3 0',
    chords: 'I',
    tip: 'La 在 Sol 上面一個全音；唱 6 時想著「回到 5」。',
  },
  {
    id: 'ladder-mi-re-do',
    name: '3. Mi–Re–Do 回家',
    category: '視唱階梯',
    jianpu: '3 2 1 0 | 3 2 1 0 | 1 2 3 2 | 1 - - 0',
    chords: 'I',
    tip: 'Do 是家。最後一個 Do 唱滿三拍，第四拍換氣。',
  },
  {
    id: 'ladder-pentatonic',
    name: '4. 五聲音階（Do Re Mi Sol La）',
    category: '視唱階梯',
    jianpu: '1 2 3 5 | 6 - 5 0 | 6 5 3 2 | 1 - - 0',
    chords: 'I',
    tip: '沒有 Fa、Ti 的五個音，最不容易唱走音，暖身首選。',
  },
  {
    id: 'ladder-add-fa',
    name: '5. 加入 Fa＋二分音符',
    category: '視唱階梯',
    jianpu: '1 2 3 4 | 5 - 3 - | 4 3 2 - | 1 - - 0',
    chords: 'I I V I',
    tip: 'Mi–Fa 是半音，Fa 要唱「低一點、靠近 Mi」。「5 -」是兩拍，聲音要撐住不掉。',
  },
  {
    id: 'ladder-low-la',
    name: '6. 低音 La（Do 下面）',
    category: '視唱階梯',
    jianpu: '1 6, 1 2 | 3 - 2 - | 1 2 1 6, | 1 - - 0',
    chords: 'I',
    tip: '6, 是 Do 下面的 La（小三度往下），和 Sol–Mi 一樣的距離。',
  },
  {
    id: 'ladder-high-do',
    name: '7. 高音 Do（八度）',
    category: '視唱階梯',
    jianpu: "1 3 5 1' | 1' 6 5 3 | 2 - 3 2 | 1 - - 0",
    chords: 'I',
    tip: '1 3 5 1\' 是主和弦往上疊，高音 Do 和低音 Do 是「同一個音」只是高八度。',
  },
  {
    id: 'ladder-add-ti',
    name: '8. 加入 Ti（導音）',
    category: '視唱階梯',
    jianpu: "1 2 3 4 | 5 6 7 1' | 7 1' 6 7 | 1' - - 0",
    chords: 'I V V I',
    tip: 'Ti 離高音 Do 只有半音，唱 7 時要有「想往上走」的感覺，不要唱低。',
  },
  {
    id: 'ladder-three-four',
    name: '9. 三拍子＋附點二分音符',
    category: '視唱階梯',
    jianpu: '1 2 3 | 5 - - | 6 5 4 | 3 - - | 2 3 2 | 1 - 0',
    chords: 'I I IV I V I',
    meter: '3/4',
    tip: '3/4 拍：強–弱–弱。「5 - -」唱滿三拍，數「1-2-3」。',
  },
  {
    id: 'ladder-m2-m3-triad',
    name: '10. 二度、三度、主和弦',
    category: '視唱階梯',
    jianpu: '1 2 1 0 | 1 3 1 0 | 1 3 5 3 | 1 - - 0',
    chords: 'I',
    tip: '每次都從 Do 出發再回 Do，先記住 Do–Re、Do–Mi 的距離。',
  },
  {
    id: 'ladder-eighths',
    name: '11. 8 分音符（ti-ti）',
    category: '視唱階梯',
    jianpu: '1_ 2_ 3_ 4_ 5 5 | 6_ 5_ 4_ 3_ 2 0 | 5_ 4_ 3_ 2_ 1_ 2_ 3_ 2_ | 1 - - 0',
    chords: 'I V I I',
    tip: '底線＝8 分音符，一拍唱兩個音（ti-ti）。速度先放慢，音要一顆一顆清楚。',
  },
  {
    id: 'ladder-fourths',
    name: '12. 完全四度',
    category: '視唱階梯',
    jianpu: "1 4 3 2 | 1 4 - 0 | 5 1' 7 6 | 5 - 0 0 | 5 2 3 4 | 1 - - 0",
    chords: 'I IV V V V I',
    tip: 'Do→Fa、Sol→高 Do 都是完全四度（婚禮進行曲開頭）。',
  },
  {
    id: 'ladder-fifths',
    name: '13. 完全五度',
    category: '視唱階梯',
    jianpu: "1 5 5 0 | 1 5 4 3 | 2 6 6 0 | 2 6 5 4 | 3 7 1' 5 | 1 - - 0",
    chords: 'I I ii V I I',
    tip: 'Do→Sol 是完全五度（小星星開頭），之後同樣的距離換 Re→La、Mi→Ti。',
  },
  {
    id: 'ladder-dotted-pickup',
    name: '14. 弱起＋附點四分音符',
    category: '視唱階梯',
    jianpu: '5, | 1. 2_ 3 1 | 3. 4_ 5 0 | 5. 4_ 3 1 | 2. 1_ 1 -',
    chords: 'I',
    pickup: 1,
    tip: '第一個 5, 是弱起（在強拍前一拍）。「1.」附點＝一拍半，後面的 8 分音符要短。',
  },
  {
    id: 'ladder-sixths',
    name: '15. 六度',
    category: '視唱階梯',
    jianpu: "1 6 5 0 | 2 7 1' 0 | 1' 3 4 2 | 1 - - 0",
    chords: 'I V I I',
    tip: 'Do→La 大六度、高 Do→Mi 小六度（往下）。先在心裡唱出中間的音再跳。',
  },
  {
    id: 'ladder-chromatic-neighbor',
    name: '16. 半音鄰音（Di、Fi、Le、Me）',
    category: '視唱階梯',
    jianpu: '1 #1 2 0 | 4 #4 5 0 | 6 b6 5 0 | 3 b3 2 - | 1 - - 0',
    chords: 'I',
    tip: '升記號往上「擠」向下一個音，降記號往下「靠」向下一個音。',
  },
  // 暖聲練習曲（有節奏、有換氣的完整句子）
  {
    id: 'etude-five-note-eighths',
    name: '五音上下（8 分音符）',
    category: '暖聲練習曲',
    jianpu: '1_ 2_ 3_ 4_ 5 0 | 5_ 4_ 3_ 2_ 1 0',
    chords: 'I V I I',
    tip: '兩個 8 分音符一拍，唱到 Sol 停一拍吸氣再下來；換調時「舊調和弦、空、新調和弦、空」，下一拍開唱。',
  },
  {
    id: 'etude-scale-triplets-44',
    name: '音階三音組（4/4 換氣）',
    category: '暖聲練習曲',
    jianpu:
      "1_ 2_ 1 v 2_ 3_ 2 v | 3_ 4_ 3 v 4_ 5_ 4 v | 5_ 6_ 5 v 6_ 7_ 6 v | 7_ 1'_ 7 v 1' v 0 | 1'_ 7_ 1' v 7_ 6_ 7 v | 6_ 5_ 6 v 5_ 4_ 5 v | 4_ 3_ 4 v 3_ 2_ 3 v | 2_ 1_ 2 v 1 v 0",
    chords: 'I IV I I I IV V I',
    tip: '每組「短短長」後面都有換氣記號（簡譜 ∨、五線譜 ’）：四分音符唱短一點，偷半拍吸氣，下一組準時進來。',
  },
  {
    id: 'etude-scale-triplets-68',
    name: '音階三音組（6/8 一口氣）',
    category: '暖聲練習曲',
    jianpu:
      "1_ 2_ 1_ 2_ 3_ 2_ | 3_ 4_ 3_ 4_ 5_ 4_ | 5_ 6_ 5_ 6_ 7_ 6_ | 7_ 1'_ 7_ 1' 0_ | 1'_ 7_ 1'_ 7_ 6_ 7_ | 6_ 5_ 6_ 5_ 4_ 5_ | 4_ 3_ 4_ 3_ 2_ 3_ | 2_ 1_ 2_ 1 0_",
    chords: 'I IV I I I IV V I',
    meter: '6/8',
    tip: '同樣的音換成 6/8：每小節兩大拍（BPM 以附點四分音符計），四小節一口氣圓滑唱完，句尾 8 分休止換氣。',
  },
  {
    id: 'etude-major-intervals',
    name: '大調音程往返',
    category: '暖聲練習曲',
    jianpu:
      "1_ 2_ 1 v 1_ 3_ 1 v | 1_ 4_ 1 v 1_ 5_ 1 v | 1_ 6_ 1 v 1_ 7_ 1 v | 1_ 1'_ 1 v 0 - | 1'_ 7_ 1' v 1'_ 6_ 1' v | 1'_ 5_ 1' v 1'_ 4_ 1' v | 1'_ 3_ 1' v 1'_ 2_ 1' v | 1'_ 1_ 1' v 0 -",
    chords: 'I',
    tip: 'Do 當基準，每組音程跳出去一定回到 Do；下半段改從高音 Do 往下量。',
  },
  {
    id: 'etude-how-low',
    name: '往下探低音',
    category: '暖聲練習曲',
    jianpu: '5 5 5_ 4_ 3_ 2_ | 1 - 0 -',
    chords: 'I V I I',
    tip: '最後的 Do 是最低音，放鬆下巴讓它沉下去。練熟後把起始音一次降半音再試。',
  },
  {
    id: 'etude-scale-warmup',
    name: '音階暖聲（可二部輪唱）',
    category: '暖聲練習曲',
    jianpu: "1 2 3 4 | 5 6 7 1' | 7 6 5 4 | 3 2 1 - | 0 - - -",
    chords: 'I I V I I',
    tip: '兩人一起練時，第二人晚兩拍從 Do 進來，就是二部輪唱。',
  },
];
