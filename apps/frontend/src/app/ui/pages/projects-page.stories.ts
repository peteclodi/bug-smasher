import type { Meta, StoryObj } from '@storybook/angular';
import { WidgetCorner, WidgetTheme } from '@bug-smasher/shared/core';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { ProjectsPageComponent } from './projects-page.component';

const meta: Meta<ProjectsPageComponent> = {
  title: 'Admin/ProjectsPage',
  component: ProjectsPageComponent,
};

export default meta;
type Story = StoryObj<ProjectsPageComponent>;

export const TabbedCredentialsTargetsConfiguratorAndSnippets: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    // Default tab: Credentials & Origins with Project.targets chip editor
    await waitFor(async () => {
      await expect(canvas.getByTestId('projects-tab-credentials')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(canvas.getByTestId('project-targets-card')).toBeInTheDocument();
      await expect(canvas.getByTestId('allowed-origins-list')).toBeInTheDocument();
    });

    // Verify grouped origins list supports filtering and clearing
    const filterInput = canvas.queryByTestId('filter-origins-input');
    if (filterInput) {
      await userEvent.type(filterInput, 'no-such-origin-xyz');
      await waitFor(async () => {
        await expect(canvas.getByTestId('allowed-origins-empty')).toBeInTheDocument();
      });
      await userEvent.click(canvas.getByTestId('clear-origin-filter-btn'));
      await waitFor(async () => {
        await expect(canvas.getByTestId('allowed-origins-list')).toBeInTheDocument();
      });
    }

    // Add a new report target chip and persist via store.updateProjectTargets
    const targetInput = canvas.getByTestId('new-target-input');
    await userEvent.type(targetInput, 'Shader Pipeline{Enter}');
    await waitFor(async () => {
      await expect(canvas.getByTestId('project-targets-list')).toHaveTextContent('Shader Pipeline');
    });
    await userEvent.click(canvas.getByTestId('save-targets-btn'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('projects-status-banner')).toHaveTextContent(
        'Project report targets saved.',
      );
    });

    // Rotate project ingest key and verify one-time secret display
    await userEvent.click(canvas.getByTestId('rotate-ingest-key-btn'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('one-time-ingest-banner')).toBeInTheDocument();
      await expect(canvas.getByTestId('one-time-ingest-secret')).toHaveTextContent('bsk_live_rot');
    });

    // Switch to Widget Configurator tab via ArrowRight keyboard navigation
    const credTab = canvas.getByTestId('projects-tab-credentials');
    credTab.focus();
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(async () => {
      await expect(canvas.getByTestId('projects-tab-configurator')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(canvas.getByTestId('widget-corner-select')).toBeInTheDocument();
    });

    // Toggle widget corner, theme, and network collector
    const cornerSelect = canvas.getByTestId('widget-corner-select') as HTMLSelectElement;
    await userEvent.selectOptions(cornerSelect, WidgetCorner.TopLeft);

    const themeSelect = canvas.getByTestId('widget-theme-select') as HTMLSelectElement;
    await userEvent.selectOptions(themeSelect, WidgetTheme.Light);

    const networkToggle = canvas.getByTestId('toggle-capture-network');
    await userEvent.click(networkToggle);

    // Switch to SDK Snippets tab and verify hosted bundle URL + reactive snippet
    await userEvent.click(canvas.getByTestId('projects-tab-snippets'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('hosted-sdk-bundle-url')).toHaveTextContent(
        '/sdk/bug-smasher-widget.mjs',
      );
      const webCode = canvas.getByTestId('generated-snippet-code');
      await expect(webCode).toHaveTextContent('mountBugSmasherWidget');
      await expect(webCode).toHaveTextContent("corner: 'top_left'");
      await expect(webCode).toHaveTextContent("theme: 'light'");
      await expect(webCode).toHaveTextContent('captureNetwork: false');
    });

    // Switch to Windows Native (Rust/egui) snippet sub-tab
    await userEvent.click(canvas.getByTestId('snippet-tab-windows_native'));
    await waitFor(async () => {
      const rustCode = canvas.getByTestId('generated-snippet-code');
      await expect(rustCode).toHaveTextContent('BugSmasherClient::builder');
      await expect(rustCode).toHaveTextContent('Corner::from_wire("top_left")');
      await expect(rustCode).toHaveTextContent('capture_network: false');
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

    // Switch to SDK Snippets tab -> Rust WASM sub-tab
    await userEvent.click(canvas.getByTestId('projects-tab-snippets'));
    await userEvent.click(canvas.getByTestId('snippet-tab-rust_wasm'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('generated-snippet-code')).toHaveTextContent(
        'WasmTelemetryBridge::builder("nebula-shader-lab")',
      );
    });
  },
};
