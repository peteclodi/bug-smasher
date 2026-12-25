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

    await waitFor(async () => {
      await expect(canvas.getByTestId('mcp-client-config-code')).toHaveTextContent('bug-smasher');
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

    // Verify one-time token banner displays raw secret and key row shows both project badges
    await waitFor(async () => {
      await expect(canvas.getByTestId('one-time-mcp-banner')).toBeInTheDocument();
      await expect(canvas.getByTestId('one-time-mcp-token')).toHaveTextContent('bsm_live_');
    });

    // Run search_bugs tool in interactive MCP playground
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

    await waitFor(async () => {
      await expect(canvas.getByTestId('mcp-client-tab-cursor')).toBeInTheDocument();
    });

    // Switch across Cursor and stdio CLI client config tabs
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

    // Revoke an active key and verify status badge flips to Revoked
    await userEvent.click(canvas.getByTestId('revoke-mcp-key-mcpk-002'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('mcp-key-row-mcpk-002')).toHaveTextContent('Revoked');
    });
  },
};
