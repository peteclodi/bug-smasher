import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const dir = path.dirname(fileURLToPath(import.meta.url));
const storySource = fs.readFileSync(path.join(dir, 'theme-switcher.stories.ts'), 'utf8');
const componentSource = fs.readFileSync(path.join(dir, 'theme-switcher.component.ts'), 'utf8');

describe('ThemeSwitcher stories contract (AUD-007)', () => {
  it('defines interactive light/dark/system play test without disabling axe color-contrast', () => {
    expect(storySource).toContain('export const InteractiveLightDarkAndSystem');
    expect(storySource).toContain('play: async');
    expect(storySource).not.toMatch(/color-contrast.*false|disable:\s*true/);
  });

  it('targets an OnPush standalone component', () => {
    expect(componentSource).toContain('ChangeDetectionStrategy.OnPush');
  });
});
