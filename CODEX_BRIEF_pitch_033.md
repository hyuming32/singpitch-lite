# 任務：把 vocal-midi 0.3.3 的音準判斷方式移植進 SingPitch-Lite，提高判斷成功率

## 背景
- SingPitch-Lite（Vite+React+TypeScript+vitest）是手機網頁版練唱 App，工作目錄就是這個 git worktree（分支 gpt-pitch-0.3.3，從 main 2c51f90 分出）。
- vocal-midi 0.3.3（純 JS）的音準判斷較穩。參考原始碼已複製到 `_ref_vocalmidi_0.3.3/`（唯讀參考，不是專案程式，不要 import、不要修改、不要提交）：`yin.js`、`pitchConfig.js`、`pitchTracker.js`、`tuningMode.js`、`transcribe.js`（看 `stablePitch`、`estimateTuning`、`quantizeNote` 呼叫處）、`util.js`、`test-tuning-modes.mjs`。
- 我已比對過即時偵測部分，Lite 與 vocal-midi 0.3.3 的差異只有：
  1. `src/core/pitchConfig.ts`：`YIN_THRESHOLD` 0.15（Lite）→ 0.18（0.3.3）。
  2. `src/core/yin.ts`：起音能量比寫死 `rms*rms*0.05`，0.3.3 是可設定、預設 0.02（`firstPowerRatio`）。
  3. `src/core/yin.ts`：降採樣為 24 kHz 前，0.3.3 先做雙極低通防折疊（`antiAlias`，`alpha = 1 - exp(-2π·0.38/factor)`，兩級串聯後再方塊平均）；Lite 直接方塊平均。
  4. 0.3.3 的 `YIN` 建構子為 `{ antiAlias = true, firstPowerRatio = 0.02, threshold = YIN_THRESHOLD }`，Lite 無此選項。

## 要做
### A. 即時偵測（`src/core/yin.ts`、`src/core/pitchConfig.ts`）
- 照 0.3.3 加入上述三個建構子選項與預設值（TypeScript 型別完整，`new YIN()` 呼叫處行為即為 0.3.3 預設）。其餘演算法不要動。
- 更新 `src/core/__tests__/yin.test.ts` 與 fixtures 期望值（若因門檻/低通造成微小差異）。**先確認差異合理**（頻率誤差仍須在原測試容許範圍內），不要放寬測試容差來湊過關；若不得不放寬請在回覆中說明。
- `src/audio/__tests__/{piano,voice,instruments}.test.ts` 也使用 `new YIN()`，必須仍通過。

### B. 影子練習判定（`src/core/analysis.ts` 的 `analyzeShadowNotes`，不動 `analyzeNotes`）
目前做法：空拍窗內所有有效幀的 cents 取中位數，與 ±25 cents 比較。移植 0.3.3 的「穩定段」概念以減少起音、尾端滑音、顫音造成的誤判：
- 新增純函式（例如 `stableCentsMedian`），仿 `transcribe.js` 的 `stablePitch`：有效幀夠多時取中段（頭尾各去掉 `min(8, floor(n*0.2))` 幀，Lite 的幀間隔與 0.3.3 不同，請依 Lite 實際幀率換算成合理的比例並說明），回傳中位數 cents 與標準差 deviation；幀數太少時退回現行做法。
- 沿用 0.3.3 `tuningMode.js` 的 `uncertain` 概念：|cents| ≥ 35 或 deviation ≥ 30 cents 視為不確定。`ShadowNoteResult` 新增**選用**欄位 `uncertain?: boolean`（舊欄位與型別不得破壞）。判定規則：|穩定中位數| ≤ 25 仍為 ok；超過 25 時仍判高/低（不要放水改變既有定義），但在 uncertain 時不要硬給「八度錯誤」以外的強烈紅色結論——僅在結果資料帶 `uncertain`，UI 若已有簡單位置可淡化顯示（例如徽章用較淡樣式），沒有就只留資料，不要大改 UI。
- 滑音目標（`target.endMidi !== undefined`）維持現行 ±50 cents 規則與行為。
- 不引入「跟隨飄移」的整體 tuning 偏移（Lite 練唱要判絕對音準，這點不同於 vocal-midi 的轉譜）；若你認為值得加，請只在回覆中提出建議，不要實作。

### C. 測試
- 新增/更新 vitest：
  - YIN：新選項預設值、`antiAlias:false` 可還原舊行為、`firstPowerRatio` 影響起音門檻。
  - `analyzeShadowNotes`：(1) 前段起音偏高+中段準的合成幀 → 舊法判高、新法判 ok；(2) 尾端滑音不影響；(3) 邊界 24/25/26 cents；(4) uncertain 邊界（34/35 cents、deviation 29/30）；(5) 幀數不足退回舊行為；(6) 滑音目標行為不變；(7) 八度錯誤徽章不變。
- 現有測試全數通過。

## 限制
- 只改 `src/core/yin.ts`、`src/core/pitchConfig.ts`、`src/core/analysis.ts`、相關測試與（必要時極小的）使用處型別修正。不動 `package.json` 版本、手冊、docs、`public/`、`_ref_vocalmidi_0.3.3/`。
- 不 git commit / push，不新增依賴，不做網路請求。
- 註解用繁體中文。公開函式簽名只能新增選用參數/欄位。

## 驗收（我會自己重跑）
```
export PATH=/Users/corn/pinokio/bin/miniconda/bin:$PATH
./node_modules/.bin/tsc --noEmit -p tsconfig.json
./node_modules/.bin/vitest run
```
（node_modules 是指向主工作樹的連結，macOS 版，可直接用。）

## 回覆請列
改了哪些檔案與函式、Lite 幀率與修剪比例的換算依據、測試輸出（tsc/vitest 結果）、有放寬任何容差與否、不確定之處、對「跟隨飄移」的建議（若有）。
