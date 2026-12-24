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

export const InteractiveLightDarkAndSystem: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByTestId('theme-switcher-toggle'));
    await canvas.findByTestId('theme-switcher-panel');

    // Switch to Light mode
    await userEvent.click(await canvas.findByTestId('theme-mode-light'));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(
      document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.getAttribute('content'),
    ).toBe('light');

    // Switch to Dark mode
    await userEvent.click(await canvas.findByTestId('theme-mode-dark'));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(
      document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.getAttribute('content'),
    ).toBe('dark');

    // Revert cleanly to System default so subsequent tests stay on default state
    await userEvent.click(await canvas.findByTestId('theme-mode-system'));
    expect(
      document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.getAttribute('content'),
    ).toBe('light dark');
    await userEvent.click(await canvas.findByTestId('theme-switcher-close'));
  },
};
