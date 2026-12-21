import { audit, now, q, tx } from './db.js';

const giftId = 'israel-flag';
const migrationKey = 'gifts:israel-flag:retired-v1';

export function retireIsraelFlag() {
  const prior = q('SELECT value FROM kv WHERE key=?').get(migrationKey);
  if (prior) return JSON.parse(prior.value);

  const result = tx(() => {
    const committed = q('SELECT value FROM kv WHERE key=?').get(migrationKey);
    if (committed) return JSON.parse(committed.value);

    const purchases = q(`SELECT sender_id, json_extract(extra,'$.edition') AS edition,
        json_extract(extra,'$.price') AS price
      FROM messages
      WHERE kind='gift' AND json_valid(extra)
        AND json_extract(extra,'$.giftId')=? AND json_extract(extra,'$.fwd') IS NULL
      ORDER BY id`).all(giftId);
    const byEdition = new Map();
    for (const purchase of purchases) {
      if (!Number.isSafeInteger(purchase.edition)) continue;
      if (!byEdition.has(purchase.edition)) byEdition.set(purchase.edition, purchase);
    }
    const transferred = new Set(q(`SELECT json_extract(extra,'$.collectibleTransfer.item.serial') AS id
      FROM messages WHERE kind='system' AND json_valid(extra)
        AND json_extract(extra,'$.collectibleTransfer.regular')=1
        AND json_extract(extra,'$.collectibleTransfer.item.id')=?
      UNION
      SELECT json_extract(details,'$.serial') FROM audit_log
      WHERE action='admin_gift_transfer' AND json_valid(details) AND json_extract(details,'$.regular')=1`).all(giftId).map(row => row.id));

    const summary = { removed: 0, refunded: 0, coins: 0, alreadySold: 0, unverified: 0 };
    const gifts = q(`SELECT g.id, g.from_id, g.to_id, g.price, g.sold_at, i.edition
      FROM user_gifts g LEFT JOIN limited_gift_issues i
      ON i.gift_id=g.id AND i.collection=g.gift_id WHERE g.gift_id=?`).all(giftId);
    for (const gift of gifts) {
      if (!gift.sold_at) {
        q('UPDATE user_gifts SET sold_at=?, profile_hidden=1 WHERE id=?').run(now(), gift.id);
        summary.removed++;
      }
      const recorded = byEdition.get(gift.edition);
      const buyer = recorded ? recorded.sender_id : transferred.has(gift.id) ? null : gift.from_id;
      if (!Number.isSafeInteger(gift.price) || gift.price <= 0) continue;
      if (gift.sold_at && buyer === gift.to_id && (!recorded || recorded.price === gift.price)) {
        summary.alreadySold++;
        continue;
      }
      if (!buyer || (recorded && recorded.price !== gift.price) ||
          !q("UPDATE users SET coins=coins+? WHERE id=? AND google_sub NOT LIKE 'deleted:%'").run(gift.price, buyer).changes) {
        summary.unverified++;
        continue;
      }
      audit(buyer, null, 'gift_retirement_refund', { giftId, serial: gift.id, edition: gift.edition, coins: gift.price });
      summary.refunded++;
      summary.coins += gift.price;
    }

    q(`UPDATE messages SET kind='system', text='Подарок снят с продажи', extra=NULL
      WHERE json_valid(extra) AND (
        (kind='gift' AND json_extract(extra,'$.giftId')=?) OR
        (kind='system' AND json_extract(extra,'$.collectibleTransfer.regular')=1
          AND json_extract(extra,'$.collectibleTransfer.item.id')=?))`).run(giftId, giftId);

    q('INSERT INTO kv(key,value) VALUES(?,?)').run(migrationKey, JSON.stringify(summary));
    audit(null, null, 'gift_retirement', { giftId, ...summary });
    return summary;
  });
  console.log('Israel flag retirement:', JSON.stringify(result));
  return result;
}
