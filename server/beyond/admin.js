import { BEYOND_FEATURES } from './policy.js';
import { beyondSchemaReady } from './migrations.js';

// Mounted after the existing admin identity, IP and elevated-session guards.
export function registerNovaAdmin(admin, { db, policy, platform }) {
  admin.get('/nova/status', (_req, res) => {
    let schemaReady = false, schemaError = false;
    try { schemaReady = beyondSchemaReady(db, 4); }
    catch { schemaError = true; }
    res.set('Cache-Control', 'no-store').json({
      policy: {
        disabled: policy.disabled, schemaEnabled: policy.schemaEnabled,
        betaOnly: policy.betaOnly, percent: policy.percent,
      },
      schemaReady, schemaError,
      modules: Object.entries(BEYOND_FEATURES).map(([key, label]) => ({
        key, label, enabled: platform().features[key] === true,
      })),
    });
  });
}
