import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const dir = path.dirname(fileURLToPath(import.meta.url));
const storySource = fs.readFileSync(path.join(dir, 'priority-badge.stories.ts'), 'utf8');
const componentSource = fs.readFileSync(path.join(dir, 'priority-badge.component.ts'), 'utf8');

describe('PriorityBadge stories contract (AUD-007)', () => {
  it('covers critical and all-levels states without disabling axe color-contrast', () => {
    expect(storySource).toContain('export const CriticalP1');
    expect(storySource).toContain('export const AllLevelsGuide');
    expect(storySource).not.toMatch(/color-contrast.*false|disable:\s*true/);
  });

  it('targets an OnPush standalone component', () => {
    expect(componentSource).toContain('ChangeDetectionStrategy.OnPush');
  });
});
