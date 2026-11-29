import { describe, expect, it } from 'vitest';
import { formatAppVersion } from '../swUpdate';
import { UpdateBannerView } from '../../ui/UpdateBanner';
import { renderToStaticMarkup } from 'react-dom/server';

describe('formatAppVersion', () => {
  it('x.y.0 顯示 Vx.y，其餘顯示完整', () => {
    expect(formatAppVersion('1.0.0-abcdef123456')).toBe('V1.0');
    expect(formatAppVersion('1.0.3-abcdef123456')).toBe('V1.0.3');
    expect(formatAppVersion('1.2.0')).toBe('V1.2');
    expect(formatAppVersion('')).toBe('');
    expect(formatAppVersion(undefined)).toBe('');
    expect(formatAppVersion('dev')).toBe('dev');
  });
  it('更新提示列顯示新版本號', () => {
    const html = renderToStaticMarkup(
      UpdateBannerView({ visible: true, onUpdate: () => {}, nextRelease: '1.0.1-abc' })!,
    );
    expect(html).toContain('有新版本 V1.0.1');
    const plain = renderToStaticMarkup(UpdateBannerView({ visible: true, onUpdate: () => {} })!);
    expect(plain).toContain('有新版本');
  });
});
