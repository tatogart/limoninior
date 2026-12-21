import { createHash, randomBytes } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { audit, db, tx } from '../db.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS cloud_invites (
    id INTEGER PRIMARY KEY,
    digest TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    max_uses INTEGER NOT NULL,
    uses INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS cloud_invite_grants (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    invite_id INTEGER NOT NULL REFERENCES cloud_invites(id)
  );
`);

const hash = code => createHash('sha256').update(code).digest('hex');
const query = sql => db.prepare(sql);

export function cloudGrant(userId, time = Date.now()) {
  return query(`SELECT i.expires_at AS expiresAt FROM cloud_invite_grants g
    JOIN cloud_invites i ON i.id=g.invite_id
    WHERE g.user_id=? AND i.revoked_at=0 AND i.expires_at>?`).get(userId, time);
}

export const cloudRedeemLimiter = rateLimit({
  windowMs: 15 * 60_000, limit: 10, keyGenerator: req => String(req.user.id),
  standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'too_many_attempts' },
});

export function redeemCloudInvite(userId, code) {
  const raw = typeof code === 'string' && code.length <= 64 ? code.toUpperCase().replace(/[\s-]/g, '') : '';
  if (!/^CLOUD[A-F0-9]{20}$/.test(raw)) return;
  return tx(() => {
    const time = Date.now();
    const invite = query('SELECT * FROM cloud_invites WHERE digest=? AND revoked_at=0 AND expires_at>?').get(hash(raw), time);
    if (!invite) return;
    const existing = cloudGrant(userId, time);
    if (existing) return existing;
    const used = query('UPDATE cloud_invites SET uses=uses+1 WHERE id=? AND uses<max_uses').run(invite.id);
    if (!used.changes) return;
    query(`INSERT INTO cloud_invite_grants VALUES(?,?)
      ON CONFLICT(user_id) DO UPDATE SET invite_id=excluded.invite_id`).run(userId, invite.id);
    audit(userId, '', 'cloud_invite_redeem', { id: invite.id });
    return { expiresAt: invite.expires_at };
  });
}

export function registerCloudInviteAdmin(admin) {
  admin.get('/cloud/codes', (_req, res) => res.json({ codes: query(`
    SELECT id,label,uses,max_uses AS maxUses,expires_at AS expiresAt,revoked_at AS revokedAt
    FROM cloud_invites ORDER BY id DESC LIMIT 100`).all() }));

  admin.post('/cloud/codes', (req, res) => {
    const { label, maxUses, days } = req.body ?? {};
    if (typeof label !== 'string' || !label.trim() || label.length > 80 ||
        !Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100 ||
        !Number.isInteger(days) || days < 1 || days > 30) {
      return res.status(400).json({ error: 'cloud_bad_invite_settings' });
    }
    const token = randomBytes(10).toString('hex').toUpperCase();
    const expiresAt = Date.now() + days * 86_400_000;
    const id = tx(() => {
      const result = query('INSERT INTO cloud_invites(digest,label,max_uses,expires_at) VALUES(?,?,?,?)')
        .run(hash('CLOUD' + token), label.trim(), maxUses, expiresAt);
      const id = Number(result.lastInsertRowid);
      audit(req.user.id, req.ip, 'cloud_invite_create', { id, maxUses, days });
      return id;
    });
    res.json({ id, code: 'CLOUD-' + token.match(/.{5}/g).join('-'), expiresAt });
  });

  admin.post('/cloud/codes/:id/revoke', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(404).json({ error: 'not_found' });
    const ok = tx(() => {
      const result = query('UPDATE cloud_invites SET revoked_at=? WHERE id=? AND revoked_at=0').run(Date.now(), id);
      if (result.changes) audit(req.user.id, req.ip, 'cloud_invite_revoke', { id });
      return !!result.changes;
    });
    res.json({ ok });
  });
}
