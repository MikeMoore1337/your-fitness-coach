import type { KeyboardEvent } from 'react';

export function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
  const vertical =
    event.currentTarget.parentElement?.getAttribute('aria-orientation') === 'vertical';
  const key =
    vertical && event.key === 'ArrowUp'
      ? 'ArrowLeft'
      : vertical && event.key === 'ArrowDown'
        ? 'ArrowRight'
        : event.key;
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
  const tabs = [
    ...(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
      '[role="tab"]:not([disabled])',
    ) ?? []),
  ];
  const currentIndex = tabs.indexOf(event.currentTarget);
  if (currentIndex < 0 || !tabs.length) return;
  event.preventDefault();
  let nextIndex = currentIndex;
  if (key === 'Home') nextIndex = 0;
  if (key === 'End') nextIndex = tabs.length - 1;
  if (key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
  if (key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
  tabs[nextIndex]?.focus();
  tabs[nextIndex]?.click();
}
