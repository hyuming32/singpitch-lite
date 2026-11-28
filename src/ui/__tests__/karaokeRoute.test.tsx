import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MemoryLyricsStore } from '../../state/lyricsStore';
import { MemoryMidiStore } from '../../state/midiLibrary';
import { MemorySongPackStore } from '../../state/songPackStore';
import { DEFAULT_SETTINGS } from '../../state/settings';
import { AudioProvider } from '../AudioContext';
import { AppShell, parseHashRoute } from '../AppShell';
import { KaraokePage } from '../karaoke/KaraokePage';
import { MidiPage } from '../midi/MidiPage';

describe('AppShell karaoke 路由與頁面渲染', () => {
  it('parseHashRoute 支援 #/karaoke 並可在 AppShell 顯示卡拉OK 導覽頁籤', () => {
    expect(parseHashRoute('#/karaoke')).toBe('karaoke');
    expect(parseHashRoute('#/midi')).toBe('midi');
    expect(parseHashRoute('#/')).toBe('scale');

    (globalThis as { window?: unknown }).window = {
      location: { hash: '#/karaoke' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    try {
      const html = renderToStaticMarkup(createElement(AppShell));
      expect(html).toContain('卡拉OK');
      expect(html).toContain('卡拉OK 曲庫');
      expect(html).toContain('nav-tab is-active">卡拉OK');
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });

  it('KaraokePage 與 MidiPage 可於無瀏覽器環境獨立渲染', () => {
    const karaokeHtml = renderToStaticMarkup(
      createElement(
        AudioProvider,
        null,
        createElement(KaraokePage, {
          songPackStore: new MemorySongPackStore(),
          midiStore: new MemoryMidiStore(),
          lyricsStore: new MemoryLyricsStore(),
        }),
      ),
    );
    expect(karaokeHtml).toContain('卡拉OK 曲庫');
    expect(karaokeHtml).toContain('匯入歌曲包');

    const midiHtml = renderToStaticMarkup(
      createElement(MidiPage, {
        settings: DEFAULT_SETTINGS,
        onUpdateSettings: () => {},
        onStartMidiPractice: () => {},
        store: new MemoryMidiStore(),
        lyricsStore: new MemoryLyricsStore(),
        songPackStore: new MemorySongPackStore(),
        onOpenKaraoke: () => {},
      }),
    );
    expect(midiHtml).toContain('我的 MIDI');
  });
});
