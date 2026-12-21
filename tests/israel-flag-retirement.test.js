import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('flag retirement refunds original buyers, removes receipts and is idempotent', async () => {
  const temp = mkdtempSync(path.join(tmpdir(), 'limo-gift-retirement-'));
  process.env.DATA_DIR = temp;
  const { db, q } = await import('../server/db.js');
  const { retireIsraelFlag } = await import('../server/retire-israel-flag.js');
  await import('../server/limited-gifts.js');
  try {
    for (const id of [1, 2, 3]) {
      q('INSERT INTO users(id,google_sub,email,name,created_at,last_seen,coins) VALUES(?,?,?,?,?,?,?)')
        .run(id, 'test:' + id, '', 'Test buyer ' + id, 100, 100, 0);
    }
    q("INSERT INTO chats(id,type,created_at) VALUES(1,'private',100)").run();
    const gift = (id, from, to, price, sold = 0, kind = 'israel-flag') => {
      q('INSERT INTO user_gifts(id,gift_id,from_id,to_id,price,created_at,sold_at) VALUES(?,?,?,?,?,?,?)')
        .run(id, kind, from, to, price, 100, sold);
      if (kind === 'israel-flag') q('INSERT INTO limited_gift_issues(collection,edition,gift_id) VALUES(?,?,?)').run(kind, id, id);
    };
    const receipt = (buyer, edition, price, extra = {}) => {
      q("INSERT INTO messages(chat_id,sender_id,kind,created_at,extra) VALUES(1,?,'gift',100,?)")
        .run(buyer, JSON.stringify({ giftId: 'israel-flag', edition, price, ...extra }));
    };
    gift(1, 2, 3, 300);
    receipt(3, 1, 300, { fwd: { name: 'Test' } });
    receipt(1, 1, 300);
    gift(2, 2, 2, 250, 101);
    receipt(2, 2, 250);
    gift(3, 1, 2, 180, 101);
    receipt(1, 3, 180);
    gift(4, 2, 3, 0);
    gift(5, 1, 2, 70, 0, 'hamam');

    const expected = { removed: 2, refunded: 2, coins: 480, alreadySold: 1, unverified: 0 };
    assert.deepEqual(retireIsraelFlag(), expected);
    assert.deepEqual(retireIsraelFlag(), expected);
    assert.deepEqual(q('SELECT coins FROM users ORDER BY id').all().map(row => row.coins), [480, 0, 0]);
    assert.equal(q("SELECT count(*) n FROM user_gifts WHERE sold_at=0 AND gift_id='israel-flag'").get().n, 0);
    assert.equal(q("SELECT count(*) n FROM user_gifts WHERE sold_at=0 AND gift_id='hamam'").get().n, 1);
    assert.equal(q("SELECT count(*) n FROM messages WHERE kind='gift'").get().n, 0);
    assert.equal(q("SELECT count(*) n FROM audit_log WHERE action='gift_retirement_refund'").get().n, 2);
  } finally {
    db.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
