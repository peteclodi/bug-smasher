import { type Meta, type StoryObj } from '@storybook/angular';
import { expect, userEvent, within } from 'storybook/test';
import { ThemeSwitcherComponent } from './theme-switcher.component';

const meta: Meta<ThemeSwitcherComponent> = {
  title: 'Components/ThemeSwitcher',
  component: ThemeSwitcherComponent,
  render: () => ({
    props: {},
  }),
};

export default meta;
type Story = StoryObj<ThemeSwitcherComponent>;

export const InteractiveLightDarkAndPresets: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByTestId('theme-switcher-toggle'));
    await canvas.findByTestId('theme-switcher-panel');

    // Switch to Light mode
    await userEvent.click(await canvas.findByTestId('theme-mode-light'));
    expect(document.documentElement.classList.contains('bs-dark')).toBe(false);
    expect(
      document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.getAttribute('content'),
    ).toBe('light');

    // Switch to Dark mode
    await userEvent.click(await canvas.findByTestId('theme-mode-dark'));
    expect(document.documentElement.classList.contains('bs-dark')).toBe(true);
    expect(
      document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.getAttribute('content'),
    ).toBe('dark');

    // Switch presets (Lara, Nora, back to Aura) & accent (Indigo -> Teal)
    await userEvent.click(await canvas.findByTestId('theme-preset-lara'));
    expect(canvas.getByTestId('theme-preset-lara').getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(await canvas.findByTestId('theme-preset-nora'));
    expect(canvas.getByTestId('theme-preset-nora').getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(await canvas.findByTestId('theme-accent-indigo'));
    expect(canvas.getByTestId('theme-accent-indigo').getAttribute('aria-pressed')).toBe('true');

    // Revert cleanly to defaults so subsequent tests stay on default state
    await userEvent.click(await canvas.findByTestId('theme-preset-aura'));
    await userEvent.click(await canvas.findByTestId('theme-accent-teal'));
    await userEvent.click(await canvas.findByTestId('theme-mode-system'));
    await userEvent.click(await canvas.findByTestId('theme-switcher-close'));
  },
};
