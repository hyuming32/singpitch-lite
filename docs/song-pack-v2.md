# SingPitch 歌曲包 v2 規格（`.f2y`）

版本：2026-11-29 草案 2
適用：VocalMIDI 1.2（產生端）、SingPitch-Lite（讀取端）。舊的 Karoke-Fun2young 只讀 v1，不支援 v2。

## 1. 檔案

- 副檔名：**`.f2y`**；建議檔名 `歌名－歌手.f2y`（`safe_name` 處理過，最長 60 字）。
- 容器：標準 zip，**所有成員一律 STORED（不壓縮）**，UTF-8 檔名，沒有子資料夾。
- 讀取端**不看副檔名**，用內容判斷：
  1. 開頭 4 bytes 是 `PK\x03\x04`。
  2. 有 `song.json`，並且 `format === "karaoke-pack"`。
  3. 依 `version` 分流：1 走舊規則，2 走本規格，大於 2 時提示「歌曲包版本較新，請更新 App」。
- 讀取端照樣接受 `.karaoke.zip`（v1），也接受被改名的檔案（加了 `(1)`、多了 `.zip` 等）。
- 大小上限 1 GB（沿用 v1）。

## 2. 成員

| 檔名 | 必要 | 內容 |
|---|---|---|
| `song.json` | 是 | 歌曲資訊（第 3 節） |
| `vocal.mp3` | 是 | 分離後的人聲 |
| `music.mp3` | 是 | 伴奏 |
| `original.mp3` | 是 | 原曲（沒有原曲時用人聲加伴奏混出來） |
| `lyrics.json` | 是 | VocalMIDI `lyrics_detail` version 1（第 4 節） |
| `melody.mid` | 否 | 人聲旋律 MIDI（第 5 節）。**沒設定 BPM 時不放** |
| `cover.jpg` | 否 | 封面 512×512 |

音訊規則（沿用 v1）：MP3 320 kbps CBR、48 kHz、立體聲；三軌長度相同、取樣點對齊；三軌共用同一個音量縮放（峰值 ≤ -1 dBFS），所以 gain 一律是 1.0。

## 3. song.json

```json
{
  "format": "karaoke-pack",
  "version": 2,
  "id": "uuid5(歌名.casefold + \"\\n\" + 歌手.casefold)",
  "title": "夢一場",
  "artist": "那英",
  "duration_sec": 245.123,
  "sample_rate": 48000,
  "audio": {
    "vocal":    {"file": "vocal.mp3",    "gain": 1.0},
    "music":    {"file": "music.mp3",    "gain": 1.0},
    "original": {"file": "original.mp3", "gain": 1.0}
  },
  "lyrics": "lyrics.json",
  "cover": "cover.jpg",
  "midi": "melody.mid",
  "tempo": {"bpm": 72.0, "first_beat": 0.84, "beats_per_bar": 4},
  "key": {"tonic": 2, "minor": false, "sharps": 2, "name": "D 大調"},
  "created": "2026-11-29T10:00:00+08:00",
  "made_by": "VocalMIDI 1.2"
}
```

- 和 v1 一樣的欄位，規則也一樣。`cover` 沒有封面時是 `null`。
- **新增**欄位：
  - `midi`：字串或 `null`。有值時，該檔案一定要在 zip 裡。
  - `tempo`：有 MIDI 時必填，否則是 `null`。`bpm` 範圍 30–300（和 .singproj 相同）；`first_beat` 是第一個拍點在音訊中的秒數，必須 ≥ 0；`beats_per_bar` 目前固定是 4。
  - `key`：可省略，對應 VocalMIDI 的 `key.Key`：`tonic` 0–11（0＝C）、`minor` 布林值、`sharps` -7～7（負數代表降記號）、`name` 給顯示用。讀取端還是以 MIDI 的調號事件為準。
- 讀取端遇到不認得的欄位要忽略，不能報錯。
- `id` 就是曲庫的主鍵。同一個 id 再次匯入時，詢問「是否取代」；個人設定（移調、混音、A–B 區間、字幕偏移）要保留。

## 4. lyrics.json（lyrics_detail v1）

```json
{"version": 1,
 "display": {"zhuyin": true, "neutral_tone": true, "rare_only": false, "rare_level": "elementary_high"},
 "source": {...},
 "lines": [{"time": 12.3, "text": "夢一場", "sung": true,
            "tokens": [{"t": "夢", "kind": "han", "reading": "ㄇㄥˋ", "reading_user": null,
                        "choices": [], "start": 12.3, "end": 12.8, "timing": "auto"}]}]}
```

- 時間單位是**秒**，以音訊第 0 個取樣點為 0。
- `kind`：`han`、`latin` 或 `punct`。**`punct` 的 token 可以沒有 `start`／`end`**，讀取端不能因此報錯（Lite 現在的 `parseKarokeJson` 會報錯，要修）。
- 注音：顯示時 `reading_user` 優先，其次才是 `reading`。格式驗證沿用 Karoke `validReading`；輕聲用 `˙` 開頭。
- 限制：最多 5000 行，每行最多 500 字，時間範圍 0–1800 秒。
- 字幕邏輯有三份實作，要一起改：VocalMIDI `karaoke.py`、Studio `lyrics_karaoke.py`、Lite `src/core/lyrics.ts`。

## 5. melody.mid

由 VocalMIDI `midi_writer.write_midi` 產生，規則如下：
- SMF type 1，PPQ 480。
  - 軌 0（Tempo）：拍號（有弱起小節時先 n/4、再 4/4；否則 4/4）、調號（有偵測到調性時才放），以及 1 或 2 個 set_tempo。
  - 軌 1（`Vocal Melody`）：channel 1，program 0，單音、音符不重疊。
- **時間對齊**：MIDI 時間 0 秒＝音訊第 0 個取樣點。
- **弱起小節（2026-11-29 修正）**：`first_beat` 是某個小節第一拍（重拍）的秒數。設 `bar = 4 × 60/bpm`、`phase = first_beat mod bar`：
  - `phase < 50 ms`：沒有弱起小節，從 tick 0 開始就是 4/4、`bpm`。
  - 否則第 1 小節是**弱起小節**：`n = max(1, round(phase / 拍長))` 拍，拍號 `n/4`，這 n 拍平均分攤 `phase` 秒（tempo = phase/n 秒/拍）；從 tick `n × PPQ` 起換回 4/4、`bpm`。
  - 結果：**MIDI 第 2 小節起的每條小節線＝歌曲的重拍**，拍點也都和歌曲拍點對齊。讀取端照 tempo map 與拍號換算即可，不必特別處理。
  - 舊版 VocalMIDI 1.1／1.2 草案用「拍」取餘數，小節線會差 1–3 拍；1.2 正式版起改成上面規則。
- 不放歌詞事件（0x05）；兩種模式都只用 `lyrics.json` 的歌詞。
- 音符已經量化（建議 1/16）；放不進格子的音符會保留原本時間。

## 6. 讀取端（Lite）行為

| 歌曲包 | 卡拉OK | MIDI 練唱 |
|---|---|---|
| v2，有 `midi` | 可以 | 可以（旋律用 melody.mid，背景播 music.mp3） |
| v2，`midi` 是 null | 可以 | 不行（顯示「這首沒有旋律 MIDI，請在 VocalMIDI 設定 BPM 後重新匯出」） |
| v1 `.karaoke.zip` | 可以 | 不行 |
| 單獨的 `.mid`／`.kar` | 不行 | 可以（現有功能） |

- 卡拉OK 模式不開麥克風。
- MIDI 練唱模式的變速（50–150%）和移調（±12）也要套用到 music.mp3；背景伴奏和 MIDI 時間軸用同一個取樣計數器同步。
- iOS 選檔時不設 `accept` 限制。

## 7. 產生端（VocalMIDI 1.2）要改的地方

1. `mobile_pack.py`：`VERSION = 2`、`SUFFIX = ".f2y"`；在 `Pack` 加上 `midi_bytes`、`tempo`、`key`；`song.json` 加入 `midi`、`tempo`、`key` 欄位；驗證函式改成 v2。
2. 有 BPM 時：用 `midi_writer.write_midi`（傳入 bpm、first_beat、key）寫成 `melody.mid` 放進包裡；沒 BPM 時 `midi: null`，並在匯出對話框提示「沒設定 BPM，手機只能用卡拉OK 模式」。
3. 從 Studio 專案匯出時，從 `.singproj` 讀取 BPM、第一拍和旋律。
4. 測試：`tests/test_mobile_pack.py` 要涵蓋 v2 song.json、全部 STORED、有／沒有 melody.mid、弱起拍的 tempo map、副檔名。
5. 產生 3 個測試包，給 Lite 的 fixture 和實機驗收用：有弱起拍、沒有弱起拍、沒設定 BPM。
