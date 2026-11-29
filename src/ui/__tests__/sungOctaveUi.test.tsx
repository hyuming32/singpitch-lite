import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../state/settings';
import { AudioProvider } from '../AudioContext';
import { PracticePage } from '../practice/PracticePage';
import { TransportBar } from '../practice/TransportBar';

describe('黃線演唱八度切換按鈕（MIDI 模式專屬）', () => {
  it('MIDI 模式顯示「黃線：原高／8va／8vb」按鈕，音階模式不顯示', () => {
    const baseProps = {
      playing: false,
      canPrevKey: false,
      canNextKey: false,
      hasExercise: true,
      patternName: '測試曲目',
      repeatsPerKey: 1 as const,
      currentPass: 1,
      bpm: 100,
      metronome: true,
      firstBeat: 0,
      transposeOffset: 0,
      canTransposeDown: true,
      canTransposeUp: true,
      boundaryToast: false,
      pianoDuringSing: true,
      isTablet: false,
      getSec: () => 0,
      canScreenshot: false,
      onPrevKey: () => {},
      onPlayPause: () => {},
      onScreenshot: () => {},
      onNextKey: () => {},
      onCycleRepeats: () => {},
      onToggleMetronome: () => {},
      onBpmStep: () => {},
      onBpmChange: () => {},
      onBpmReset: () => {},
      onTransposeStep: () => {},
      onTogglePiano: () => {},
      onCycleSungOctave: () => {},
    };

    const html8va = renderToStaticMarkup(
      <TransportBar
        {...baseProps}
        showSungOctaveButton
        sungOctaveShift={12}
      />,
    );
    expect(html8va).toContain('黃線：8va');

    const html8vb = renderToStaticMarkup(
      <TransportBar
        {...baseProps}
        showSungOctaveButton
        sungOctaveShift={-12}
      />,
    );
    expect(html8vb).toContain('黃線：8vb');

    const htmlNormal = renderToStaticMarkup(
      <TransportBar
        {...baseProps}
        showSungOctaveButton
        sungOctaveShift={0}
      />,
    );
    expect(htmlNormal).toContain('黃線：原高');

    const scaleHtml = renderToStaticMarkup(
      <TransportBar {...baseProps} showSungOctaveButton={false} />,
    );
    expect(scaleHtml).not.toContain('黃線：');
  });

  it('音階練習模式即使為男聲設定也不顯示黃線八度按鈕', () => {
    const html = renderToStaticMarkup(
      <AudioProvider>
        <PracticePage
          settings={{ ...DEFAULT_SETTINGS, voice: 'male' }}
          onUpdateSettings={() => {}}
          onBack={() => {}}
        />
      </AudioProvider>,
    );
    expect(html).not.toContain('黃線：');
  });
});
