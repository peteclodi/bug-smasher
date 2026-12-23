import type { Meta, StoryObj } from '@storybook/angular';
import { WidgetCorner, WidgetTheme } from '@bug-smasher/shared';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { ProjectsPageComponent } from './projects-page.component';

const meta: Meta<ProjectsPageComponent> = {
  title: 'Admin/ProjectsPage',
  component: ProjectsPageComponent,
};

export default meta;
type Story = StoryObj<ProjectsPageComponent>;

export const WidgetGeneratorAndKeyRotation: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await waitFor(async () => {
      await expect(canvas.getByTestId('generated-snippet-code')).toHaveTextContent(
        'mountBugSmasherWidget',
      );
    });

    // Toggle widget corner, theme, and network collector
    const cornerSelect = canvas.getByTestId('widget-corner-select') as HTMLSelectElement;
    await userEvent.selectOptions(cornerSelect, WidgetCorner.TopLeft);

    const themeSelect = canvas.getByTestId('widget-theme-select') as HTMLSelectElement;
    await userEvent.selectOptions(themeSelect, WidgetTheme.Light);

    const networkToggle = canvas.getByTestId('toggle-capture-network');
    await userEvent.click(networkToggle);

    // Verify Angular/Web snippet updated dynamically
    await waitFor(async () => {
      const webCode = canvas.getByTestId('generated-snippet-code');
      await expect(webCode).toHaveTextContent("corner: 'top_left'");
      await expect(webCode).toHaveTextContent("theme: 'light'");
      await expect(webCode).toHaveTextContent('captureNetwork: false');
    });

    // Switch to Windows Native (Rust/egui) snippet tab and verify Rust/egui snippet updates
    await userEvent.click(canvas.getByTestId('snippet-tab-windows_native'));
    await waitFor(async () => {
      const rustCode = canvas.getByTestId('generated-snippet-code');
      await expect(rustCode).toHaveTextContent('BugSmasherClient::builder');
      await expect(rustCode).toHaveTextContent('Corner::from_wire("top_left")');
      await expect(rustCode).toHaveTextContent('capture_network: false');
    });

    // Rotate project ingest key and verify one-time secret display
    await userEvent.click(canvas.getByTestId('rotate-ingest-key-btn'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('one-time-ingest-banner')).toBeInTheDocument();
      await expect(canvas.getByTestId('one-time-ingest-secret')).toHaveTextContent('bsk_live_rot');
    });
  },
};

export const CreateProjectNativeDialogAndRustWasmSnippet: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await waitFor(async () => {
      await expect(canvas.getByTestId('open-create-project-btn')).toBeInTheDocument();
    });

    // Open native <dialog> modal and create a new project
    await userEvent.click(canvas.getByTestId('open-create-project-btn'));
    const nameInput = canvas.getByTestId('new-project-name');
    await userEvent.type(nameInput, 'Nebula Shader Lab');
    await userEvent.click(canvas.getByTestId('confirm-create-project-btn'));

    await waitFor(async () => {
      await expect(canvas.getByTestId('one-time-ingest-banner')).toBeInTheDocument();
      await expect(canvas.getByTestId('select-project-proj-nebula-shader-lab')).toBeInTheDocument();
    });

    // Switch to Rust WASM snippet tab
    await userEvent.click(canvas.getByTestId('snippet-tab-rust_wasm'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('generated-snippet-code')).toHaveTextContent(
        'WasmTelemetryBridge::builder("nebula-shader-lab")',
      );
    });
  },
};
