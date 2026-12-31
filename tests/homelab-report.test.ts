import { expect, test } from 'bun:test';
import { join } from 'node:path';

test('the reporter script passes its own Python tests', () => {
  const run = Bun.spawnSync(['python3', join(import.meta.dir, 'homelab_report_test.py')], { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  if (run.exitCode !== 0) console.error(run.stderr.toString());
  expect(run.exitCode).toBe(0);
});
