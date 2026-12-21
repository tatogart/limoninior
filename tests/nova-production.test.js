import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('production honors Nova release settings and retains every access gate', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'limo-nova-production-'));
  try {
    const check = (patch = {}) => {
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import { config } from './server/config.js';
        import { beyondAccess } from './server/beyond/policy.js';
        console.log(JSON.stringify({
          disabled: config.beyond.disabled,
          allowed: beyondAccess('limo_hub_enabled', {
            userId: 1, betaAccess: false,
            features: { limo_hub_enabled: true }, policy: config.beyond,
          }),
        }));
      `], {
        cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8',
        env: { ...process.env, NODE_ENV: 'production', APP_ORIGIN: 'https://chat.example.test', DATA_DIR: directory,
          BEYOND_DISABLED: '0', BEYOND_SCHEMA_ENABLED: '1', BEYOND_BETA_ONLY: '0',
          BEYOND_ROLLOUT_PERCENT: '100', BEYOND_TEST_USER_IDS: '', ...patch },
      });
      assert.equal(child.status, 0, child.stderr);
      return JSON.parse(child.stdout);
    };
    assert.deepEqual(check(), { disabled: false, allowed: true });
    assert.deepEqual(check({ BEYOND_DISABLED: '1' }), { disabled: true, allowed: false });
    assert.equal(check({ BEYOND_SCHEMA_ENABLED: '0' }).allowed, false);
    assert.equal(check({ BEYOND_BETA_ONLY: '1' }).allowed, false);
    assert.equal(check({ BEYOND_ROLLOUT_PERCENT: '0' }).allowed, false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
