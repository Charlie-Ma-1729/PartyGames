// 公開大廳／私人大廳：列表只含公開房間、房主可切換、存檔還原保留
import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.mjs';

const fakeConn = () => ({ sent: [], send(m) { this.sent.push(m); }, close() {}, last(t) { return [...this.sent].reverse().find((m) => m.t === t); } });
function mk() {
  const room = new Room('ABCD');
  const c1 = fakeConn(); const c2 = fakeConn();
  const p1 = room.join(c1, { nick: '房主' }).player;
  const p2 = room.join(c2, { nick: '路人' }).player;
  return { room, c1, c2, p1, p2 };
}

test('房間預設私人：不出現在列表，hub 訊息標示 isPublic=false', () => {
  const { room, c1 } = mk();
  assert.equal(room.listing(), null);
  assert.equal(c1.last('hub').isPublic, false);
});

test('只有房主能切換公開；公開後列表有摘要且不含玩家 id', () => {
  const { room, c1, c2 } = mk();
  room.handle(c2, { t: 'visibility', public: true });
  assert.equal(room.isPublic, false, '非房主不能切換');
  room.handle(c1, { t: 'visibility', public: true });
  assert.equal(room.isPublic, true);
  assert.equal(c2.last('hub').isPublic, true);
  const l = room.listing();
  assert.equal(l.code, 'ABCD'); assert.equal(l.host, '房主'); assert.equal(l.players, 2); assert.equal(l.joinable, true); assert.equal(l.phase, 'lobby');
  assert.equal(JSON.stringify(l).includes(room.hostId), false);
  room.handle(c1, { t: 'visibility', public: false });
  assert.equal(room.listing(), null);
});

test('公開旗標會存檔並還原', () => {
  const { room, c1 } = mk();
  room.handle(c1, { t: 'visibility', public: true });
  const r2 = Room.restore(JSON.parse(JSON.stringify(room.serialize())));
  assert.equal(r2.isPublic, true);
});
