import type { JianpuDisplayToken } from './miniStaffData';

interface JianpuLineProps {
  tokens: JianpuDisplayToken[];
  className?: string;
}

/** 渲染含高低音點、升降記號、延長線與滑音記號的簡譜列 */
export function JianpuLine({ tokens, className = '' }: JianpuLineProps) {
  return (
    <span className={`jianpu-line ${className}`.trim()}>
      {tokens.map((tok, idx) => {
        const upDots = tok.note.octave > 0 ? tok.note.octave : 0;
        const downDots = tok.note.octave < 0 ? Math.abs(tok.note.octave) : 0;
        const eps = 1e-3;
        const near = (b: number) => Math.abs(tok.beats - b) < eps;
        const dashes =
          tok.beats >= 2 - eps
            ? Array.from({ length: Math.max(0, Math.round(tok.beats) - 1) })
            : [];
        const underlines = tok.beats < 0.5 - eps ? 2 : tok.beats < 1 - eps ? 1 : 0;
        const augDot = near(0.375) || near(0.75) || near(1.5);

        return (
          <span key={idx} className="jianpu-token-group">
            <span className="jianpu-note">
              {upDots > 0 && (
                <span className="jianpu-dots jianpu-dots-up" aria-hidden="true">
                  {'•'.repeat(upDots)}
                </span>
              )}
              <span className="jianpu-core">
                {tok.note.accidental && (
                  <span className="jianpu-acc">{tok.note.accidental}</span>
                )}
                <span className="jianpu-digit">{tok.note.digit}</span>
                {augDot && <span className="jianpu-aug-dot">·</span>}
              </span>
              {underlines > 0 && (
                <span className={`jianpu-underlines has-${underlines}`} aria-hidden="true">
                  <span className="jianpu-ul" />
                  {underlines >= 2 && <span className="jianpu-ul" />}
                </span>
              )}
              {downDots > 0 && (
                <span className="jianpu-dots jianpu-dots-down" aria-hidden="true">
                  {'•'.repeat(downDots)}
                </span>
              )}
            </span>
            {dashes.map((_, di) => (
              <span key={`dash-${di}`} className="jianpu-dash">
                -
              </span>
            ))}
            {tok.glideToNext && <span className="jianpu-glide">~</span>}
            {tok.breathAfter && (
              <span className="jianpu-breath" aria-label="換氣">
                ’
              </span>
            )}
            {tok.barAfter && idx < tokens.length - 1 && (
              <span className="jianpu-bar" aria-hidden="true">
                |
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}
