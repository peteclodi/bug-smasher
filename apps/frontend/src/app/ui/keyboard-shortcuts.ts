export function isModEnter(event: KeyboardEvent): boolean {
  return (
    !event.isComposing && (event.ctrlKey || event.metaKey) && !event.altKey && event.key === 'Enter'
  );
}

export function isPlainEnter(event: KeyboardEvent): boolean {
  return (
    !event.isComposing &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    event.key === 'Enter'
  );
}

export function isPlainEscape(event: KeyboardEvent): boolean {
  return (
    !event.isComposing &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    event.key === 'Escape'
  );
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest('[role="textbox"]'));
}

export function hasOpenModalDialog(doc?: Document): boolean {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc) {
    return false;
  }
  return Boolean(targetDoc.querySelector('dialog[open]'));
}
