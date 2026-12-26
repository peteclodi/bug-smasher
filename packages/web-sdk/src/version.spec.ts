import { describe, expect, it } from 'vitest';
import { BUILD_SHA, WIDGET_SDK_VERSION } from './index.js';

describe('@bug-smasher/web-sdk build metadata exports', () => {
  it('exports WIDGET_SDK_VERSION matching semver 0.1.0', () => {
    expect(WIDGET_SDK_VERSION).toBe('0.1.0');
  });

  it('exports a non-empty BUILD_SHA string', () => {
    expect(typeof BUILD_SHA).toBe('string');
    expect(BUILD_SHA.length).toBeGreaterThan(0);
  });
});
