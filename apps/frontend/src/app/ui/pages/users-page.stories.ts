import { type Meta, type StoryObj } from '@storybook/angular';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { UserRole } from '@bug-smasher/shared/core';
import { UsersPageComponent } from './users-page.component';

const meta: Meta<UsersPageComponent> = {
  title: 'Pages/UsersPage',
  component: UsersPageComponent,
  render: () => ({
    props: {},
  }),
};

export default meta;
type Story = StoryObj<UsersPageComponent>;

export const ApprovePendingAndManageMembers: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    // Default tab: Pending Requests with count badge
    await expect(await canvas.findByTestId('users-tab-pending')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(await canvas.findByTestId('users-pending-tab-badge')).toHaveTextContent('1');

    // Pending request for harry.clodi@gmail.com should be visible
    await canvas.findByTestId('pending-user-row-usr-pending-harry');

    // Approve Harry as Triager
    const roleSelect = await canvas.findByTestId('approve-role-usr-pending-harry');
    await userEvent.selectOptions(roleSelect, UserRole.Triager);
    await userEvent.click(await canvas.findByTestId('approve-user-usr-pending-harry'));

    await expect(await canvas.findByTestId('users-notice')).toHaveTextContent(
      'Approved harry.clodi@gmail.com as triager.',
    );

    // Navigate to Members tab via ArrowRight keyboard navigation and suspend Sam Rivera
    const pendingTab = canvas.getByTestId('users-tab-pending');
    pendingTab.focus();
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(async () => {
      await expect(canvas.getByTestId('users-tab-members')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(canvas.getByTestId('users-table')).toBeInTheDocument();
    });

    await userEvent.click(await canvas.findByTestId('suspend-user-usr-triager-sam'));
    await expect(await canvas.findByTestId('users-notice')).toHaveTextContent(
      'Suspended sam@voxelforge.dev and revoked active sessions.',
    );

    // Switch to Pre-Approve tab and pre-add a new Viewer member
    await userEvent.click(await canvas.findByTestId('users-tab-pre_approve'));
    await userEvent.type(await canvas.findByTestId('invite-email-input'), 'qa@voxelforge.dev');
    await userEvent.selectOptions(await canvas.findByTestId('invite-role-select'), UserRole.Viewer);
    await userEvent.click(await canvas.findByTestId('invite-submit-btn'));
    await expect(await canvas.findByTestId('users-notice')).toHaveTextContent(
      'Pre-approved qa@voxelforge.dev as viewer.',
    );
  },
};
