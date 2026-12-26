// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  hasOpenModalDialog,
  isEditableTarget,
  isModEnter,
  isPlainEnter,
  isPlainEscape,
} from './keyboard-shortcuts';

describe('keyboard-shortcuts helpers', () => {
  it('detects Ctrl+Enter and Cmd+Enter while ignoring IME composition and Alt', () => {
    expect(isModEnter(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }))).toBe(true);
    expect(isModEnter(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true }))).toBe(true);
    expect(isModEnter(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(false);
    expect(
      isModEnter(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, altKey: true })),
    ).toBe(false);
    expect(
      isModEnter(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true })),
    ).toBe(false);
  });

  it('detects plain Enter and plain Escape safely', () => {
    expect(isPlainEnter(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true);
    expect(isPlainEnter(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }))).toBe(
      false,
    );
    expect(isPlainEnter(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }))).toBe(false);
    expect(isPlainEnter(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }))).toBe(
      false,
    );

    expect(isPlainEscape(new KeyboardEvent('keydown', { key: 'Escape' }))).toBe(true);
    expect(isPlainEscape(new KeyboardEvent('keydown', { key: 'Escape', ctrlKey: true }))).toBe(
      false,
    );
    expect(isPlainEscape(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }))).toBe(
      false,
    );
  });

  it('identifies editable targets and open modal dialogs', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const div = document.createElement('div');
    const textbox = document.createElement('div');
    textbox.setAttribute('role', 'textbox');
    const inner = document.createElement('span');
    textbox.appendChild(inner);

    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(textarea)).toBe(true);
    expect(isEditableTarget(select)).toBe(true);
    expect(isEditableTarget(inner)).toBe(true);
    expect(isEditableTarget(div)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);

    const dlg = document.createElement('dialog');
    document.body.appendChild(dlg);
    expect(hasOpenModalDialog(document)).toBe(false);
    dlg.setAttribute('open', '');
    expect(hasOpenModalDialog(document)).toBe(true);
    dlg.remove();
  });
});
