/** MIDI 練唱與卡拉OK 共用的變速範圍（%） */
export const MIDI_SPEED_MIN = 25;
export const MIDI_SPEED_MAX = 200;
/** 建議範圍（%）：超出時只提醒，不擋、不自動靜音 */
export const SPEED_RECOMMENDED_MIN = 50;
export const SPEED_RECOMMENDED_MAX = 125;

export function isSpeedOutsideRecommended(speedPercent: number): boolean {
  return (
    speedPercent < SPEED_RECOMMENDED_MIN - 1e-6 ||
    speedPercent > SPEED_RECOMMENDED_MAX + 1e-6
  );
}

export const SPEED_RECOMMEND_TEXT =
  '建議 50%–125%，超出這個範圍音質可能變差';
