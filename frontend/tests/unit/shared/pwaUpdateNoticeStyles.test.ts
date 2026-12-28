import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('PWA update notice styles', () => {
  it('keeps the mobile update action content-sized', () => {
    const css = readFileSync('src/styles/react.css', 'utf8').replace(/\r\n/g, '\n');

    expect(css).toContain(`
  .pwa-update-notice button.secondary {
    flex: 0 0 auto;
    width: 100%;
  }
`);
    expect(css).not.toMatch(
      /\.pwa-update-notice button(?:\.secondary)?\s*\{[^}]*flex:\s*1 1 160px/,
    );
  });
});
