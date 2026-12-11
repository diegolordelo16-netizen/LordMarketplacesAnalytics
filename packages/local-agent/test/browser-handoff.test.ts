import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('Chrome browser-agent handoff', () => {
  it('pauses before passing the tab and rejects unverified transfers', () => {
    const script = fileURLToPath(new URL('../../../scripts/check-browser-handoff.cjs', import.meta.url));
    const output = execFileSync(process.execPath, [script], { encoding: 'utf8', timeout: 10_000 });
    expect(output).toContain('19 cenários: 2 positivos, 17 recusas');
  });
});
