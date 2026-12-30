import type { KeyboardEvent } from 'react';

// Move through a chronological list without wrapping past its first or last item.
export function moveListFocus(
  event: KeyboardEvent<HTMLButtonElement>,
  list: HTMLOListElement | null,
  index: number,
) {
  const buttons = list?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
  if (!buttons?.length || index < 0) return;
  let next: number;
  switch (event.key) {
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = buttons.length - 1;
      break;
    case 'ArrowLeft':
    case 'ArrowUp':
      next = index - 1;
      break;
    case 'ArrowRight':
    case 'ArrowDown':
      next = index + 1;
      break;
    default:
      return;
  }
  event.preventDefault();
  const button = buttons[next];
  if (button && (next !== index || button.getAttribute('aria-pressed') !== 'true')) {
    button.focus();
    button.click();
  }
}
