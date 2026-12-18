import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '../i18n';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog';

describe('ConfirmDeleteDialog', () => {
  it('enables delete only when the exact name is typed', async () => {
    const onConfirm = vi.fn();
    render(<ConfirmDeleteDialog open name="example.com" onConfirm={onConfirm} onCancel={() => {}} />);
    const btn = screen.getByRole('button', { name: 'Delete' });
    expect(btn).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox'), 'example.co');
    expect(btn).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox'), 'm');
    expect(btn).toBeEnabled();
    await userEvent.click(btn);
    expect(onConfirm).toHaveBeenCalledWith('example.com');
  });
});
