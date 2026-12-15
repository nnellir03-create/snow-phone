const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {createStore, failureKind} = require('../storage/legacy-store.js');
const snapshot = require('../storage/snapshot.js');
const raw = readFileSync(path.join(__dirname, 'fixtures', 'legacy-save.json'), 'utf8');

function localStorage(initial) {
  const data = new Map();
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key)
  };
  if (initial !== null) storage.setItem('xiaoshouji-demo-v1', initial);
  return storage;
}

test('E3 freeze blocks old and new tabs, restore and IDB writes until explicit release', async () => {
  const storage = localStorage(raw);
  const env = {localStorage: storage, crypto, navigator: {locks: {request: (_, run) => run()}}};
  const old = createStore(env);
  const initial = old.readVersion();
  const owner = createStore(env);
  const token = await owner.freezeMigration(initial);
  const fresh = createStore(env);
  assert.throws(() => old.commitRaw(raw, initial));
  assert.throws(() => fresh.writeState({}));
  assert.throws(() => fresh.markRestore());
  await assert.rejects(fresh.books('readwrite', () => {}), /frozen/);
  await assert.rejects(owner.releaseMigration('wrong'));
  assert.equal(fresh.readRaw(), raw);
  await owner.releaseMigration(token);
  assert.throws(() => old.commitRaw(raw, initial));
  fresh.commitRaw(raw, fresh.readVersion());
});

test('legacy reads and writes preserve duplicate messages, Data URLs, missing IDs and unknown fields', () => {
  const storage = localStorage(raw);
  const store = createStore({localStorage: storage});
  const initial = store.readState();
  assert.equal(store.readRaw(), raw);
  assert.equal(initial.messages[0].text, initial.messages[1].text);
  assert.equal(Object.hasOwn(initial.messages[0], 'id'), false);
  assert.match(initial.messages[1].photo, /^data:image\/png;base64,/);
  store.writeState(initial);
  assert.deepEqual(store.readState(), JSON.parse(raw));
  assert.equal(store.readState().wallet.ledger[1].cents, -100);
  assert.equal(store.readState().deliveryOrders['order-test'].status, 'delivered');
});

test('corrupt raw JSON and malformed roots stay untouched', () => {
  for (const damaged of ['{', 'null', '[]', '{"settings":[]}']) {
    const store = createStore({localStorage: localStorage(damaged)});
    assert.throws(() => store.readState(), error => failureKind(error) === 'corrupt');
    assert.throws(() => store.writeState({settings: {}}), error => failureKind(error) === 'corrupt');
    assert.equal(store.readRaw(), damaged);
  }
});

test('quota and denied storage failures are distinct', () => {
  const storage = localStorage(raw);
  const store = createStore({localStorage: storage});
  storage.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
  assert.throws(() => store.writeState({settings: {}}), error => failureKind(error) === 'quota');
  assert.equal(store.readRaw(), raw);
  const denied = createStore({get localStorage() { throw new DOMException('denied', 'SecurityError'); }});
  assert.throws(() => denied.readState(), error => failureKind(error) === 'unavailable');
});

test('backup validates checksum and preserves original serialization and legacy book fields', async () => {
  const records = [{id: 'a', cover: '', text: '读📖'}, {
    id: 'progress:a', readingState: {anchor: 3, finished: undefined, discussion: []}
  }];
  const archived={id:'model-output:voice-call-text:2026-12-09:fixture',recordType:'model-output',feature:'voice-call-text',
    day:'2026-12-09',createdAt:'2026-12-09T03:00:00.000Z',kind:'text',output:'合成通话回复'};
  const store = {readRaw: () => raw, books: async () => [records[0],archived,records[1]]};
  const backup = await snapshot.capture(store, 'synthetic');
  const verified = await snapshot.verify(JSON.parse(JSON.stringify(backup)));
  assert.equal(verified.raw, raw);
  assert.deepEqual(JSON.parse(backup.payload).modelOutputs['voice-call-text']['2026-12-09'],[archived]);
  assert.deepEqual(verified.records,[records[0],archived,records[1]]);
  await assert.rejects(snapshot.verify({...backup, payload: backup.payload + ' '}), /SHA-256/);
  let calls = 0;
  await assert.rejects(snapshot.capture({...store, readRaw: () => String(++calls)}, 'synthetic'), /changed/);
});

test('backup can preserve a damaged save for offline recovery', async () => {
  const store = {readRaw: () => '{broken', books: async () => []};
  const verified = await snapshot.verify(await snapshot.capture(store, 'synthetic'));
  assert.equal(verified.raw, '{broken');
  assert.equal(verified.damaged, true);
  assert.throws(() => snapshot.restore(store, verified, verified), /damaged/);
});
