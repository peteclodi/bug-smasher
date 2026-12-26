import type { Meta, StoryObj } from '@storybook/angular';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { McpConsolePageComponent } from './mcp-console-page.component';

const meta: Meta<McpConsolePageComponent> = {
  title: 'Admin/McpConsolePage',
  component: McpConsolePageComponent,
};

export default meta;
type Story = StoryObj<McpConsolePageComponent>;

export const ScopedKeyAndToolPlayground: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    // Starts on API Keys tab
    await waitFor(async () => {
      await expect(canvas.getByTestId('mcp-tab-api_keys')).toHaveAttribute('aria-selected', 'true');
      await expect(canvas.getByTestId('mcp-key-name-input')).toBeInTheDocument();
    });

    // Create a new multi-project MCP key (Read + Triage selected by default, enable Admin as well)
    const nameInput = canvas.getByTestId('mcp-key-name-input');
    await userEvent.type(nameInput, 'Cursor Live Triage Key');
    await userEvent.click(canvas.getByTestId('scope-checkbox-admin'));
    await userEvent.click(canvas.getByTestId('mcp-scope-mode-selected'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('mcp-scope-project-proj-native-cad')).toBeInTheDocument();
    });
    await userEvent.click(canvas.getByTestId('mcp-scope-project-proj-native-cad'));
    await userEvent.click(canvas.getByTestId('create-mcp-key-btn'));

    // Verify one-time token banner displays raw secret
    await waitFor(async () => {
      await expect(canvas.getByTestId('one-time-mcp-banner')).toBeInTheDocument();
      await expect(canvas.getByTestId('one-time-mcp-token')).toHaveTextContent('bsm_live_');
    });

    // Switch to Tool Playground tab and run search_bugs
    await userEvent.click(canvas.getByTestId('mcp-tab-playground'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('mcp-tab-playground')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(canvas.getByTestId('run-mcp-tool-btn')).toBeInTheDocument();
    });

    await userEvent.click(canvas.getByTestId('run-mcp-tool-btn'));

    await waitFor(async () => {
      await expect(canvas.getByTestId('mcp-exec-status')).toHaveTextContent('STATUS: OK');
      await expect(canvas.getByTestId('mcp-tool-output')).toHaveTextContent('bug-wasm-panic-001');
    });
  },
};

export const ClientConfigsAndKeyRevocation: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    // Revoke an active key on API Keys tab
    await waitFor(async () => {
      await expect(canvas.getByTestId('revoke-mcp-key-mcpk-002')).toBeInTheDocument();
    });
    await userEvent.click(canvas.getByTestId('revoke-mcp-key-mcpk-002'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('mcp-key-row-mcpk-002')).toHaveTextContent('Revoked');
    });

    // Navigate to Client Setup tab via ArrowRight keyboard navigation
    const apiKeysTab = canvas.getByTestId('mcp-tab-api_keys');
    apiKeysTab.focus();
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(async () => {
      await expect(canvas.getByTestId('mcp-tab-client_setup')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(canvas.getByTestId('mcp-client-config-code')).toHaveTextContent('bug-smasher');
    });

    // Switch across Cursor and stdio CLI client config sub-tabs
    await userEvent.click(canvas.getByTestId('mcp-client-tab-cursor'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('mcp-client-config-code')).toHaveTextContent(
        'streamable-http',
      );
    });

    await userEvent.click(canvas.getByTestId('mcp-client-tab-stdio_cli'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('mcp-client-config-code')).toHaveTextContent(
        '@bug-smasher/mcp-stdio',
      );
    });
  },
};
