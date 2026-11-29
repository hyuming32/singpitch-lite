import { act, createElement, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { LyricLine } from '../../core/lyrics';
import {
  KaraokeSeekBar,
  type KaraokeSeekBarHandle,
} from '../karaoke/KaraokeSeekBar';

const SAMPLE_LINES: LyricLine[] = [
  {
    time: 10,
    text: '第一句歌詞',
    tokens: [
      { text: '第', start: 10, end: 12 },
      { text: '一', start: 12, end: 15 },
    ],
  },
  {
    time: 60,
    text: '第二句歌詞',
    tokens: [
      { text: '第', start: 60, end: 65 },
      { text: '二', start: 65, end: 95 },
    ],
  },
];

interface ListenerMap {
  [type: string]: Array<(ev: unknown) => void>;
}

/** 建立僅供 Node 測試 React 事件流程使用的極簡 DOM 模擬 */
function createMinimalDom() {
  class MockNode {
    nodeType = 1;
    parentNode: MockNode | null = null;
    childNodes: MockNode[] = [];
    ownerDocument: MockDocument | null = null;

    appendChild(child: MockNode) {
      if (child.parentNode) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }

    insertBefore(newNode: MockNode, refNode: MockNode | null) {
      if (!refNode) return this.appendChild(newNode);
      if (newNode.parentNode) {
        newNode.parentNode.removeChild(newNode);
      }
      const idx = this.childNodes.indexOf(refNode);
      if (idx === -1) return this.appendChild(newNode);
      newNode.parentNode = this;
      this.childNodes.splice(idx, 0, newNode);
      return newNode;
    }

    removeChild(child: MockNode) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
  }

  class MockText extends MockNode {
    nodeType = 3;
    data: string;
    constructor(data: string) {
      super();
      this.data = data;
    }
    set nodeValue(v: string) {
      this.data = v;
    }
    get nodeValue() {
      return this.data;
    }
    get textContent() {
      return this.data;
    }
    set textContent(v: string) {
      this.data = v;
    }
  }

  class MockElement extends MockNode {
    tagName: string;
    attributes: Record<string, string> = {};
    style: Record<string, string> = {};
    listeners: ListenerMap = {};
    className = '';
    tabIndex = -1;

    constructor(tagName: string) {
      super();
      this.tagName = tagName.toUpperCase();
    }

    get textContent(): string {
      return this.childNodes
        .map((c) => (c instanceof MockText ? c.data : (c as MockElement).textContent))
        .join('');
    }

    set textContent(v: string) {
      this.childNodes = v ? [new MockText(v)] : [];
    }

    setAttribute(k: string, v: string) {
      this.attributes[k] = String(v);
      if (k === 'class') this.className = String(v);
    }

    getAttribute(k: string) {
      if (k === 'class') return this.className;
      return this.attributes[k] ?? null;
    }

    removeAttribute(k: string) {
      delete this.attributes[k];
    }

    addEventListener(type: string, fn: (ev: unknown) => void) {
      (this.listeners[type] ??= []).push(fn);
    }

    removeEventListener(type: string, fn: (ev: unknown) => void) {
      const arr = this.listeners[type];
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    }

    dispatchEvent(ev: {
      type: string;
      target?: unknown;
      currentTarget?: unknown;
      bubbles?: boolean;
    }) {
      ev.target ??= this;
      let cur: MockNode | null = this;
      while (cur) {
        if (cur instanceof MockElement) {
          ev.currentTarget = cur;
          const arr = cur.listeners[ev.type] ?? [];
          for (const fn of [...arr]) {
            fn(ev);
          }
        }
        if (ev.bubbles === false) break;
        cur = cur.parentNode;
      }
      return true;
    }

    getBoundingClientRect() {
      return { left: 0, width: 200, top: 0, height: 44, right: 200, bottom: 44 };
    }

    setPointerCapture() {}
  }

  class MockDocument extends MockNode {
    nodeType = 9;
    body = new MockElement('body');
    listeners: ListenerMap = {};
    activeElement: MockNode | null = null;

    createElement(tag: string) {
      const el = new MockElement(tag);
      el.ownerDocument = this;
      return el;
    }

    createTextNode(text: string) {
      const t = new MockText(text);
      t.ownerDocument = this;
      return t;
    }

    addEventListener(type: string, fn: (ev: unknown) => void) {
      (this.listeners[type] ??= []).push(fn);
    }

    removeEventListener(type: string, fn: (ev: unknown) => void) {
      const arr = this.listeners[type];
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    }
  }

  const doc = new MockDocument();
  doc.body.ownerDocument = doc;

  function findByRole(node: MockNode, role: string): MockElement | null {
    if (node instanceof MockElement && node.getAttribute('role') === role) {
      return node;
    }
    for (const child of node.childNodes) {
      const found = findByRole(child, role);
      if (found) return found;
    }
    return null;
  }

  function findByClass(node: MockNode, cls: string): MockElement | null {
    if (
      node instanceof MockElement &&
      node.className.split(/\s+/).includes(cls)
    ) {
      return node;
    }
    for (const child of node.childNodes) {
      const found = findByClass(child, cls);
      if (found) return found;
    }
    return null;
  }

  return { doc, MockElement, MockText, MockNode, findByRole, findByClass };
}

describe('KaraokeSeekBar 元件', () => {
  it('靜態渲染包含 slider 角色、歌詞刻度與變速後總時間', () => {
    const html = renderToStaticMarkup(
      createElement(KaraokeSeekBar, {
        durationSec: 180,
        timeSec: 0,
        speedPercent: 80,
        lyricsOffsetSec: 0,
        lines: SAMPLE_LINES,
        onSeek: () => {},
      }),
    );

    expect(html).toContain('role="slider"');
    expect(html).toContain('3:45');
    expect(html).toContain('karaoke-seek-lyric-tick');
    expect(html).toContain('aria-hidden="true"');
  });

  it('(d) 拖動中不呼叫 player.seek、顯示預覽歌詞且不被 setLiveTime 回拉，放手才 seek 一次；pointercancel 不 seek', async () => {
    const { doc, MockElement, MockText, MockNode, findByRole, findByClass } =
      createMinimalDom();
    const g = globalThis as Record<string, unknown>;
    const prev = {
      document: g.document,
      window: g.window,
      Node: g.Node,
      Element: g.Element,
      HTMLElement: g.HTMLElement,
      HTMLIFrameElement: g.HTMLIFrameElement,
      Text: g.Text,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };

    g.document = doc;
    g.window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      HTMLIFrameElement: class MockIFrame extends MockElement {},
    };
    g.Node = MockNode;
    g.Element = MockElement;
    g.HTMLElement = MockElement;
    g.HTMLIFrameElement = class MockIFrame extends MockElement {};
    g.Text = MockText;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const mockPlayer = {
      time: 10,
      duration: 180,
      seek: vi.fn((sec: number) => {
        mockPlayer.time = sec;
      }),
    };

    const container = doc.createElement('div');
    doc.body.appendChild(container);
    const seekBarRef = createRef<KaraokeSeekBarHandle>();
    const root = createRoot(container as unknown as HTMLElement);

    try {
      await act(async () => {
        root.render(
          createElement(KaraokeSeekBar, {
            ref: seekBarRef,
            durationSec: mockPlayer.duration,
            timeSec: mockPlayer.time,
            speedPercent: 100,
            lyricsOffsetSec: 0,
            lines: SAMPLE_LINES,
            onSeek: (sec) => mockPlayer.seek(sec),
          }),
        );
      });

      const slider = findByRole(container, 'slider');
      expect(slider).not.toBeNull();

      // 1. 按下（25% 位置 = 45s）
      act(() => {
        slider!.dispatchEvent({
          type: 'pointerdown',
          pointerId: 1,
          clientX: 50,
          bubbles: true,
          preventDefault: () => {},
        } as unknown as { type: string });
      });
      expect(mockPlayer.seek).not.toHaveBeenCalled();

      // 2. 拖動（50% 位置 = 90s，對應第二句歌詞）
      act(() => {
        slider!.dispatchEvent({
          type: 'pointermove',
          pointerId: 1,
          clientX: 100,
          bubbles: true,
        } as unknown as { type: string });
      });
      expect(mockPlayer.seek).not.toHaveBeenCalled();

      const tooltip = findByClass(container, 'karaoke-seek-tooltip');
      expect(tooltip).not.toBeNull();
      expect(tooltip!.textContent).toContain('1:30');
      expect(tooltip!.textContent).toContain('第二句歌詞');

      // 3. 拖動期間 drawFrame 呼叫 setLiveTime 不應把拇指拉回 10s
      seekBarRef.current?.setLiveTime(15);
      const thumb = findByClass(container, 'karaoke-seek-thumb');
      expect(thumb!.style.left).toBe('50.00%');

      // 4. 放手才呼叫一次 player.seek(90)
      act(() => {
        slider!.dispatchEvent({
          type: 'pointerup',
          pointerId: 1,
          clientX: 100,
          bubbles: true,
        } as unknown as { type: string });
      });
      expect(mockPlayer.seek).toHaveBeenCalledTimes(1);
      expect(mockPlayer.seek).toHaveBeenCalledWith(90);
      expect(findByClass(container, 'karaoke-seek-tooltip')).toBeNull();

      // 5. pointercancel 不應呼叫 seek
      act(() => {
        slider!.dispatchEvent({
          type: 'pointerdown',
          pointerId: 2,
          clientX: 20,
          bubbles: true,
          preventDefault: () => {},
        } as unknown as { type: string });
      });
      act(() => {
        slider!.dispatchEvent({
          type: 'pointercancel',
          pointerId: 2,
          bubbles: true,
        } as unknown as { type: string });
      });
      expect(mockPlayer.seek).toHaveBeenCalledTimes(1);
    } finally {
      try {
        act(() => {
          root.unmount();
        });
      } catch {
        // 忽略失敗時重複卸載
      }
      g.document = prev.document;
      g.window = prev.window;
      g.Node = prev.Node;
      g.Element = prev.Element;
      g.HTMLElement = prev.HTMLElement;
      g.HTMLIFrameElement = prev.HTMLIFrameElement;
      g.Text = prev.Text;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    }
  });
});
