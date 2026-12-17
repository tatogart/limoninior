import { createHash } from 'node:crypto';

export const BEYOND_FEATURES = Object.freeze({
  limo_hub_enabled: 'Limo Hub',
  limo_cloud_enabled: 'Limo Cloud',
  limo_dev_enabled: 'Limo Dev',
  limo_translate_enabled: 'Limo Translate',
});

// Rollouts are an intersection with platform flags, never a way around an emergency stop.
export function readBeyondPolicy(env = process.env) {
  const percent = Number(env.BEYOND_ROLLOUT_PERCENT ?? 0);
  const userIds = new Set((env.BEYOND_TEST_USER_IDS || '').split(',')
    .filter(s => /^[1-9]\d*$/.test(s.trim())).map(Number).filter(Number.isSafeInteger));
  return Object.freeze({
    disabled: env.BEYOND_DISABLED === '1',
    schemaEnabled: env.BEYOND_SCHEMA_ENABLED === '1',
    betaOnly: env.BEYOND_BETA_ONLY !== '0',
    percent: Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0,
    userIds,
  });
}

export function rolloutBucket(userId) {
  return createHash('sha256').update(`limochat:beyond:v1:${userId}`).digest().readUInt32BE(0) % 10000;
}

export function beyondAccess(feature, { userId, betaAccess = false, features = {}, policy }) {
  if (!Object.hasOwn(BEYOND_FEATURES, feature) || !Number.isSafeInteger(userId) || userId < 1) return false;
  if (policy.disabled || !policy.schemaEnabled || features[feature] !== true) return false;
  if (policy.betaOnly && !betaAccess) return false;
  return policy.userIds.has(userId) || rolloutBucket(userId) < policy.percent * 100;
}
