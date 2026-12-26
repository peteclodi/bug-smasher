import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular';
import { of } from 'rxjs';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { BugDetailPageComponent } from './bug-detail-page.component';

const meta: Meta<BugDetailPageComponent> = {
  title: 'Admin/BugDetailPage',
  component: BugDetailPageComponent,
  decorators: [
    applicationConfig({
      providers: [
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ id: 'bug-wasm-panic-001' })),
          },
        },
      ],
    }),
  ],
};

export default meta;
type Story = StoryObj<BugDetailPageComponent>;

export const InteractiveOverlayAndTabs: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    // Verify bug detail and initial captured object selection
    await waitFor(async () => {
      await expect(canvas.getByTestId('bug-detail-title')).toHaveTextContent(
        'Rust WASM panic in voxel_mesher',
      );
      await expect(canvas.getByTestId('inspector-object-id')).toHaveTextContent('obj-voxel-canvas');
    });

    await expect(canvas.getByTestId('inspector-attributes')).toHaveTextContent(
      'pbr_voxel_instanced_wgsl',
    );
    await expect(canvas.getByTestId('inspector-canvas-context')).toHaveTextContent('webgpu');
    await expect(canvas.getByTestId('host-profile-card')).toHaveTextContent('WebGPU 3D');
    await expect(canvas.getByTestId('detail-report-type-badge')).toHaveTextContent('Bug');

    // Click second captured object bounding-box overlay on screenshot
    const shaderOverlayBox = canvas.getByTestId('overlay-box-obj-shader-panel');
    await userEvent.click(shaderOverlayBox);

    await waitFor(async () => {
      await expect(shaderOverlayBox).toHaveAttribute('aria-pressed', 'true');
      await expect(canvas.getByTestId('inspector-object-id')).toHaveTextContent('obj-shader-panel');
      await expect(canvas.getByTestId('inspector-attributes')).toHaveTextContent(
        'greedy_meshing_cs',
      );
      await expect(canvas.getByTestId('inspector-computed-styles')).toHaveTextContent('flex');
    });

    // Switch to App Logs tab
    await userEvent.click(canvas.getByTestId('tab-app_logs'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('app-logs-list')).toHaveTextContent(
        'index out of bounds: the len is 65536',
      );
    });

    // Switch to Network tab and verify redaction
    await userEvent.click(canvas.getByTestId('tab-network'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('network-timeline')).toHaveTextContent('[REDACTED]');
    });

    // Switch to WASM Diagnostics tab
    await userEvent.click(canvas.getByTestId('tab-wasm'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('wasm-diagnostics-panel')).toHaveTextContent(
        'voxel_mesher.wasm',
      );
      await expect(canvas.getByTestId('wasm-diagnostics-panel')).toHaveTextContent('32.00 MB');
    });

    // Switch to Comments & AI Notes tab and submit a new triage comment
    await userEvent.click(canvas.getByTestId('tab-comments'));
    await waitFor(async () => {
      await expect(canvas.getByTestId('comments-panel')).toHaveTextContent(
        'Antigravity Triage Agent (MCP)',
      );
    });

    const commentInput = canvas.getByTestId('comment-input');
    await userEvent.type(
      commentInput,
      'Confirmed u32 vertex index patch resolves the chunk (14, -3) panic.',
    );
    await userEvent.click(canvas.getByTestId('comment-submit-btn'));

    await waitFor(async () => {
      await expect(canvas.getByTestId('comments-panel')).toHaveTextContent(
        'Confirmed u32 vertex index patch resolves the chunk (14, -3) panic.',
      );
    });
  },
};
