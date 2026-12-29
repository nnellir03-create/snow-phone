const assert = require('node:assert/strict');
const {createHash, webcrypto} = require('node:crypto');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const {setImmediate: flush} = require('node:timers/promises');
const {runInNewContext} = require('node:vm');

function load(name, context = {}) {
  const filename = require.resolve('../frontend/account-' + name + '.js');
  runInNewContext(readFileSync(filename, 'utf8'), context, {filename});
  return context;
}

function pending(list, body) {
  const request = Promise.withResolvers();
  list.push({...request, body});
  return request.promise;
}

const tr = zh => zh;
const roleOptions = () => [{id:'second', label:'Duplicate · 2'}];
const pluginList = name => ({globalEnabled:true, plugins:[{
  id:'sample', name, enabled:true, kind:'mcp', source:'mock', roles:[], tools:[], warnings:[], origins:[]
}]});
const pushState = enabled => ({enabled, preferences:{types:['chat'], sound:true, vibrate:false, preview:true}});
const submit = {preventDefault() {}};

function settings(accountMode = true) {
  const listeners = {}, route = {page:'home'}, writes = {}, status = {scrollIntoView() {}};
  const plugins = [], notifications = [], renders = [], moves = [], transfers = [];
  const listen = (key, handler) => (listeners[key] ??= []).push(handler);
  const view = {
    addEventListener:listen, querySelectorAll:() => [],
    querySelector:selector => selector === '[data-transfer-status]' ? status : null
  };
  const context = {
    window:{addEventListener:listen, snowAccount:{transfer:(...args) => pending(transfers, args)}},
    location:{hash:'', origin:'https://mock.local'},
    document:{querySelector:q => q.startsWith('meta') ? {content:'synthetic'} : null},
    navigator:{serviceWorker:{addEventListener:listen}}
  };
  for (const name of ['plugins', 'push', 'data', 'settings']) load(name, context);
  const model = {plugins:body => pending(plugins, body), notifications:body => pending(notifications, body)};
  const {settingsHub:hub} = context.createAccountSettings({
    accountMode, route, view, pageWrites:writes, systemLocale:() => 'zh',
    state:{roles:[{id:'first', name:'Duplicate'}, {id:'second', name:'Duplicate'}]},
    name:r => r.name, esc:String, uiIcon:k => k, heading:t => t, headingAction:(t,a) => t+a,
    chatComposerBusy:() => false, go:(...args) => moves.push(args),
    render:() => renders.push(route.page), modelClient:() => model
  });
  function enter(page) {
    // Navigation starts the read before it updates the current page.
    hub.enter(page);
    route.page = page;
  }
  function click(dataset) {
    const target = {dataset, matches:() => false, closest:() => target};
    listeners.click.forEach(handler => handler({target}));
  }
  return {hub, enter, click, plugins, notifications, renders, listeners, writes, moves, status, transfers};
}

test('reopening settings ignores both stale failures and stale successful responses', async () => {
  const f = settings();
  f.enter('plugins');
  f.enter('notifications');
  f.enter('plugins');
  assert.equal(f.plugins.length, 2);
  assert.equal(f.notifications.length, 1);
  f.plugins[1].resolve(pluginList('current'));
  await flush();
  const current = f.hub.plugins();
  assert.match(current, /current/);
  f.plugins[0].resolve(pluginList('stale'));
  f.notifications[0].reject(Error('offline'));
  await flush();
  assert.equal(f.hub.plugins(), current);
  assert.deepEqual(f.renders, ['plugins']);

  f.enter('notifications');
  f.enter('notifications');
  f.notifications[2].reject(Error('offline'));
  await flush();
  const failed = f.hub.notifications();
  assert.match(failed, /data-hub-reload/);
  f.notifications[1].resolve(pushState(false));
  await flush();
  assert.equal(f.hub.notifications(), failed);
  assert.deepEqual(f.renders, ['plugins', 'notifications']);
});

test('push links register once and respect origin, account, pending saves and role access', () => {
  const f = settings();
  f.hub.startPushLinks();
  f.hub.startPushLinks();
  for (const page of ['data', 'plugins', 'notifications', 'plugins', 'data']) f.enter(page);
  for (const name of ['click', 'change', 'toggle', 'message', 'hashchange']) {
    assert.equal(f.listeners[name].length, 1, name);
  }
  const send = (account, role, origin = 'https://mock.local') => f.listeners.message[0]({
    origin, data:{type:'snow-push-open', category:'chat', account, role}
  });
  send('different', 'first');
  send('synthetic', 'first', 'https://elsewhere.local');
  f.writes.pendingStateSave = true;
  send('synthetic', 'first');
  assert.equal(f.moves.length, 0);
  f.writes.pendingStateSave = false;
  send('synthetic', 'second');
  send('synthetic', 'missing');
  assert.deepEqual(f.moves, [['chat','second'], ['messages']]);
});

test('archive export waits for pending writes, stays locked across visits and unlocks on failure', async () => {
  const f = settings();
  f.enter('data');
  assert.match(f.hub.data(), /Duplicate · 1.*Duplicate · 2/);
  for (const key of ['pendingStateSave', 'outstandingSaves', 'pendingMusicShare', 'rolePermissionCommit']) {
    f.writes[key] = true;
    f.click({transfer:'export'});
    f.writes[key] = false;
    assert.match(f.status.textContent, /操作未完成/);
    assert.equal(f.transfers.length, 0, key);
  }
  f.click({transfer:'export'});
  f.enter('home');
  f.enter('data');
  f.click({transfer:'export'});
  assert.equal(f.transfers.length, 1);
  assert.equal((f.hub.data().match(/ disabled/g) || []).length, 4);
  f.transfers[0].reject(Error('offline'));
  await flush();
  assert.match(f.status.textContent, /操作未完成/);
  assert.doesNotMatch(f.hub.data(), / disabled/);
  f.click({transfer:'export'});
  assert.equal(f.transfers.length, 2);
});

test('standalone settings keep local key prompts without registering account listeners', () => {
  const f = settings(false);
  assert.deepEqual(f.listeners, {});
  assert.equal(f.hub.keyPrompt('text', {hasKey:true}, 'fallback'), '已保存，留空保持不变');
});

test('plugin grants can be cancelled and late confirmations cannot replace a new list', async () => {
  const {createAccountPlugins} = load('plugins');
  const dialogs = [], requests = [];
  let current = true, renders = 0;
  function sheet(title, content) {
    dialogs.at(-1)?.close();
    const form = {}, cancel = {}, roleButton = {dataset:{pluginRole:'0'}};
    const dialog = {
      open:true, content, roleButton, form, cancel, close() { this.open = false; },
      querySelector:q => q === 'form' ? form : q === '[data-plugin-cancel]' ? cancel : {},
      querySelectorAll:q => q === '[data-plugin-role]' ? [roleButton] : [],
      hasAttribute:key => key in dialog, setAttribute:(key,value) => { dialog[key] = value; },
      removeAttribute:key => { delete dialog[key]; }
    };
    dialogs.push(dialog);
    return dialog;
  }
  const page = createAccountPlugins({
    tr, esc:String, sheet, header:() => '', ctrl:() => '', icon:() => '', roleOptions,
    request:body => pending(requests, body), render:() => renders++
  });
  const loading = page.load(() => current);
  requests[0].resolve(pluginList('initial'));
  await loading;
  page.click({matches:s => s === '[data-plugin-manage]', dataset:{pluginManage:'0'}});
  dialogs.at(-1).roleButton.onclick();
  dialogs.at(-1).cancel.onclick();
  dialogs.at(-1).roleButton.onclick();
  assert.equal(requests.length, 1);
  const confirmation = dialogs.at(-1);
  assert.match(confirmation.content, /Duplicate · 2/);
  confirmation.form.onsubmit(submit);
  confirmation.form.onsubmit(submit);
  assert.equal(requests.length, 2);
  assert.deepEqual({...requests[1].body}, {action:'grant', role:'second', allowed:true, id:'sample'});

  current = false;
  page.leave();
  const again = page.load(() => true);
  requests[2].resolve(pluginList('reopened'));
  await again;
  requests[1].resolve(pluginList('stale'));
  await flush();
  assert.equal(renders, 0);
  assert.equal(dialogs.at(-1), confirmation);
  assert.match(page.plugins(), /reopened/);
});

test('cancelling plugin import during file reading suppresses the preview request', async () => {
  const {createAccountPlugins} = load('plugins');
  const file = Promise.withResolvers(), requests = [];
  let reads = 0;
  const dialog = {open:true, querySelector:() => ({remove() {}})};
  const page = createAccountPlugins({
    tr, esc:String, sheet:() => dialog, imageDataUrl:() => { reads++; return file.promise; },
    request:async body => { requests.push(body.action); return pluginList('installed'); }
  });
  await page.load(() => true);
  const input = {matches:() => true, files:[{name:'sample.zip', size:3}], value:'sample.zip'};
  page.change(input);
  assert.equal(input.value, '');
  assert.equal(reads, 1);
  dialog.open = false;
  file.resolve('data:application/zip;base64,YWJj');
  await flush();
  assert.deepEqual(requests, ['list']);
});

function pushPage({request, permission = 'granted', requestPermission = () => {}, serviceWorker}) {
  const Notification = {permission, requestPermission}, view = {};
  const {createAccountPush} = load('push', {
    Notification, window:{Notification, isSecureContext:true, PushManager:{}}, document:{},
    navigator:{serviceWorker}, crypto:webcrypto, TextEncoder, btoa
  });
  const page = createAccountPush({
    tr, view, icon:() => '', header:() => '', isActive:() => true, systemLocale:() => 'zh', request
  });
  return {page, view, Notification};
}

for (const result of ['denied', 'granted']) {
  test('push prompts once and stops after ' + (result === 'denied' ? 'denial' : 'leaving during permission prompt'), async () => {
    const access = Promise.withResolvers(), calls = [];
    let prompts = 0, registrations = 0;
    const {page, view, Notification} = pushPage({
      permission:'default', requestPermission:() => { prompts++; return access.promise; },
      serviceWorker:{register:() => { registrations++; }},
      request:body => { calls.push(body.action); return pushState(false); }
    });
    await page.load(() => true);
    const enable = {matches:() => false, dataset:{pushAction:'enable'}};
    page.click(enable);
    page.click(enable);
    assert.equal(prompts, 1);
    if (result === 'granted') page.leave();
    Notification.permission = result;
    access.resolve(result);
    await flush();
    assert.equal(registrations, 0);
    assert.deepEqual(calls, ['state']);
    if (result === 'denied') assert.match(view.innerHTML, /通知权限已被拒绝/);
  });
}

const endpoint = 'https://push.invalid/synthetic';
const subscriptionId = createHash('sha256').update(endpoint).digest('base64url');

test('only a current subscription lookup can save normalized notification preferences', async () => {
  const calls = [], local = Promise.withResolvers();
  const {page} = pushPage({
    serviceWorker:{getRegistration:async () => ({pushManager:{getSubscription:() => local.promise}})},
    request:body => { calls.push(body); return {...pushState(true), subscriptionId}; }
  });
  let current = true;
  const loading = page.load(() => current);
  await flush();
  current = false;
  page.leave();
  local.resolve({endpoint});
  await loading;
  assert.deepEqual(calls.map(call => call.action), ['state']);
  await page.load(() => true);
  assert.deepEqual(calls.map(call => call.action), ['state', 'state', 'save']);
  assert.deepEqual([...calls[2].preferences.types], ['chat', 'proactive']);
  assert.equal(calls[2].preferences.language, 'zh');
});

test('push retry submits the same preferences once and only confirmation changes the switch', async () => {
  const saves = [];
  const preferences = {...pushState(true).preferences, types:['chat','proactive'], language:'zh',
    zone:Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'};
  const {page, view} = pushPage({
    serviceWorker:{getRegistration:async () => ({pushManager:{getSubscription:async () => ({endpoint})}})},
    request:body => body.action === 'state' ? {enabled:true, subscriptionId, preferences} : pending(saves, body)
  });
  await page.load(() => true);
  const click = dataset => page.click({matches:() => false, dataset});
  click({pushPref:'sound'});
  click({pushPref:'sound'});
  assert.equal(saves.length, 1);
  assert.equal(saves[0].body.action, 'save');
  assert.equal(saves[0].body.preferences.sound, false);
  saves[0].reject(Error('offline'));
  await flush();
  assert.match(view.innerHTML, /data-push-action="retry"/);
  assert.match(view.innerHTML, /aria-checked="true" data-push-pref="sound"/);
  click({pushAction:'retry'});
  click({pushAction:'retry'});
  assert.equal(saves.length, 2);
  assert.deepEqual(saves[1].body, saves[0].body);
  saves[1].resolve({enabled:true, subscriptionId, preferences:saves[1].body.preferences});
  await flush();
  assert.doesNotMatch(view.innerHTML, /data-push-action="retry"/);
  assert.match(view.innerHTML, /aria-checked="false" data-push-pref="sound"/);
});

test('character clearing needs account and role confirmation and ignores repeated submits', async () => {
  const {createAccountData} = load('data');
  const transfers = [], dialogs = [];
  const selected = {value:'second', selectedOptions:[{textContent:'Duplicate · 2'}]};
  let active = true;
  const page = createAccountData({
    tr, esc:String, roleOptions, isActive:() => active, hasRole:id => id === 'second', hasRoles:() => true,
    accountName:async () => 'synthetic-account', hasPendingWrites:() => false,
    transferArchive:(...args) => pending(transfers, args),
    sheet(title, content) {
      const form = {addEventListener(type, fn, options) {
        assert.equal(type, 'submit');
        assert.equal(options.once, true);
        dialog.submit = fn;
      }};
      const dialog = {content, querySelector:() => form, close() {}};
      dialogs.push(dialog);
      return dialog;
    },
    view:{querySelector:q => q === '[data-clear-role]' ? selected : null, querySelectorAll:() => []}
  });
  page.click({dataset:{transfer:'clear'}});
  await flush();
  assert.equal(transfers.length, 0);
  assert.match(dialogs[0].content, /synthetic-account/);
  assert.match(dialogs[0].content, /Duplicate · 2/);
  active = false;
  dialogs[0].submit(submit);
  assert.equal(transfers.length, 0);
  active = true;
  page.click({dataset:{transfer:'clear'}});
  await flush();
  dialogs[1].submit(submit);
  dialogs[1].submit(submit);
  assert.deepEqual(transfers.map(t => t.body), [['clear','second',undefined]]);
});
