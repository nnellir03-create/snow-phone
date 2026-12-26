const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const {runInNewContext} = require('node:vm');

const source = readFileSync(require.resolve('../frontend/desktop.js'), 'utf8');
const createLayout = runInNewContext(source + '\ncreateDesktopLayout');
const habits = ['water', 'meals', 'steps'];
const apps = [['chat'], ['notes']];
const {desktopPageStart, desktopPageFor, desktopLayout} = createLayout(apps, habits);

test('desktop pages reserve three home slots then seven rows of four', () => {
  assert.deepEqual([0, 1, 2, 3].map(desktopPageStart), [0, 3, 31, 59]);
  assert.deepEqual([0, 2, 3, 30, 31, 58, 59].map(desktopPageFor), [0, 0, 1, 1, 2, 2, 3]);
  const {slots, count} = desktopLayout({appOrder:['notes', 'unknown', 'notes'], desktopPageCount:2.5});
  assert.equal(count, 2);
  assert.deepEqual([...slots.slice(0, 5)], [...habits, 'notes', 'chat']);
});

test('v4 keeps old page boundaries and never rewrites saved slots', () => {
  const order = [...habits, ...Array(15).fill(null), 'notes', 'chat'];
  const {slots, count} = desktopLayout({desktopLayoutVersion:4, appOrder:Object.freeze(order)});
  assert.equal(count, 3);
  assert.equal(slots[18], 'notes');
  assert.equal(slots[31], 'chat');
  assert.equal(order[19], 'chat');
});

test('v5 keeps empty pages, removes duplicates and fills a missing account shortcut off home', () => {
  const state = {desktopLayoutVersion:5, desktopPageCount:4, appOrder:[null, 'chat', 'chat', ...habits, 'notes']};
  const {desktopLayout: accountLayout} = createLayout([...apps, ['感知']], habits);
  const {slots, count} = accountLayout(state);
  assert.equal(count, 4);
  assert.deepEqual([...slots.slice(0, 8)], [null, 'chat', null, ...habits, 'notes', '感知']);
  slots[1] = '感知';
  assert.equal(state.appOrder[1], 'chat');
  assert.equal(desktopLayout({...state, appOrder:slots}).slots.includes('感知'), false);
});

test('archive labels reuse a minute and keep local day and quarter-hour separators', () => {
  const code = readFileSync(require.resolve('../frontend/clock.js'), 'utf8');
  let formats = 0;
  class CountingFormat extends Intl.DateTimeFormat {
    get format() {
      const format = super.format;
      return date => { formats++; return format(date); };
    }
  }
  const createClock = runInNewContext(code + '\ncreatePhoneClock', {Intl:{DateTimeFormat:CountingFormat}});
  const {archiveClock} = createClock(date => date.toDateString());
  for (const locale of ['zh-CN', 'en']) {
    const stamp = archiveClock(locale);
    const midnight = new Date(2026, 6, 1).getTime();
    const previous = stamp(midnight - 5000);
    assert.equal(previous.separator, true);
    const before = formats;
    const same = stamp(midnight - 3000);
    assert.equal(same.label, previous.label);
    assert.equal(same.separator, false);
    assert.equal(formats, before);
    const next = stamp(midnight);
    assert.equal(next.separator, true);
    assert.equal(next.label, new Intl.DateTimeFormat(locale, {dateStyle:'medium',timeStyle:'short'}).format(midnight));
    assert.equal(stamp(midnight + 899999).separator, false);
    assert.equal(stamp(midnight + 1799999).separator, true);
    assert.equal(stamp(undefined).label, '');
    assert.equal(stamp(midnight + 1800000).separator, true);
  }
});
