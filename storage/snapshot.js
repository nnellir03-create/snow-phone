(() => {
  'use strict';

  const legacy = typeof module !== 'undefined' && module.exports
    ? require('./legacy-store.js') : globalThis.SnowPhoneLegacyStore;
  const format = 'snow-phone-backup';

  // IndexedDB records can contain explicit undefined properties, which JSON drops.
  function encode(value) {
    if (value === undefined) return ['undefined'];
    if (value === null || ['string', 'boolean'].includes(typeof value)) return value;
    if (typeof value === 'number' && Number.isFinite(value)) {
      return Object.is(value, -0) ? ['negative-zero'] : value;
    }
    if (Array.isArray(value)) return ['array', value.length, Object.entries(value).map(([key, item]) => [key, encode(item)])];
    if (Object.getPrototypeOf(value ?? {}) === Object.prototype) {
      return ['object', Object.entries(value).map(([key, item]) => [key, encode(item)])];
    }
    throw new Error('Unsupported book record value');
  }

  function decode(value) {
    if (value === null || ['string', 'boolean', 'number'].includes(typeof value)) return value;
    const [tag, arg, entries] = value;
    if (tag === 'undefined') return undefined;
    if (tag === 'negative-zero') return -0;
    if (tag === 'object') return Object.fromEntries(arg.map(([key, item]) => [key, decode(item)]));
    if (tag === 'array') {
      const array = new Array(arg);
      for (const [key, item] of entries) {
        if (key === 'length') throw new Error('Invalid array entry');
        Object.defineProperty(array, key, {value: decode(item), writable: true, enumerable: true, configurable: true});
      }
      return array;
    }
    throw new Error('Invalid book record encoding');
  }

  function decodeBooks(encoded) {
    const records = decode(encoded);
    if (!Array.isArray(records)) throw new Error('Invalid bookshelf');
    const ids = new Set();
    for (const record of records) {
      if (typeof record?.id !== 'string' || !record.id || ids.has(record.id)) {
        throw new Error('Invalid or duplicate book ID');
      }
      ids.add(record.id);
    }
    if (JSON.stringify(encode(records)) !== JSON.stringify(encoded)) {
      throw new Error('Invalid or incomplete book encoding');
    }
    return records;
  }

  async function sha256(payload) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function capture(store, source) {
    const raw = store.readRaw();
    const records = await store.books('readonly', shelf => shelf.getAll());
    if (store.readRaw() !== raw) throw new Error('The save changed during backup');
    const archive=Object.create(null);
    const books=[];
    for(const record of records){
      if(record?.recordType!=='model-output'){books.push(record);continue;}
      const days=archive[record.feature]??=Object.create(null);
      (days[record.day]??=[]).push(record);
    }
    for(const days of Object.values(archive)){
      for(const entries of Object.values(days)){
        entries.sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
      }
    }
    const payload = JSON.stringify({source, createdAt: new Date().toISOString(), raw,
      books: encode(books), modelOutputs: Object.keys(archive).length?archive:undefined});
    return {format, version: 1, sha256: await sha256(payload), payload};
  }

  async function verify(snapshot) {
    if (snapshot?.format !== format || snapshot.version !== 1 ||
        typeof snapshot.payload !== 'string' || snapshot.sha256 !== await sha256(snapshot.payload)) {
      throw new Error('Invalid backup version or SHA-256 mismatch');
    }
    const {source, createdAt, raw, books, modelOutputs} = JSON.parse(snapshot.payload);
    if (raw !== null && typeof raw !== 'string') throw new Error('Invalid legacy backup value');
    const records = decodeBooks(books);
    if(modelOutputs!==undefined){
      if(!modelOutputs||typeof modelOutputs!=='object'||Array.isArray(modelOutputs))throw new Error('Invalid model output archive');
      const ids=new Set(records.map(record=>record.id));
      for(const [feature,days] of Object.entries(modelOutputs)){
        if(!/^[a-z0-9-]+$/.test(feature)||!days||typeof days!=='object'||Array.isArray(days))throw new Error('Invalid model output category');
        for(const [day,entries] of Object.entries(days)){
          if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Array.isArray(entries))throw new Error('Invalid model output date');
          for(const entry of entries){
            if(entry?.recordType!=='model-output'||entry.feature!==feature||entry.day!==day||
              typeof entry.id!=='string'||!entry.id.startsWith('model-output:'+feature+':'+day+':')||ids.has(entry.id)||
              typeof entry.createdAt!=='string'||!Number.isFinite(Date.parse(entry.createdAt))||
              !['text','image','audio'].includes(entry.kind)||!Object.hasOwn(entry,'output')){
              throw new Error('Invalid or duplicate model output record');
            }
            ids.add(entry.id);
            records.push(entry);
          }
        }
      }
      records.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    }
    let damaged = false;
    try { legacy.parseState(raw); }
    catch { damaged = true; }
    return {source, createdAt, raw, records, damaged};
  }

  function restore(store, backup, baseline) {
    if (backup.damaged) throw new Error('Repair the damaged source before restoring it');
    return store.withSaveLock(() => restoreLocked(store, backup, baseline));
  }

  function restoreLocked(store, backup, baseline) {
    const expected = baseline.version ?? {generation: null, raw: baseline.raw};
    store.requireVersion(expected);
    let switched = false;
    let writeError;
    return store.books('readwrite', (shelf, tx) => {
      const current = shelf.getAll();
      current.onsuccess = () => {
        try {
          if (store.readRaw() !== baseline.raw ||
              JSON.stringify(encode(current.result)) !== JSON.stringify(encode(baseline.records))) {
            throw new Error('Target changed since its rollback backup');
          }
          shelf.clear();
          for (const record of backup.records) shelf.put(record);
          // Queue this after the writes so quota/clone failures abort before switching localStorage.
          const ready = shelf.count();
          ready.onsuccess = () => {
            try {
              store.requireVersion(expected);
              store.markRestore();
              store.replaceRaw(backup.raw);
              switched = true;
            } catch (error) {
              writeError = error;
              tx.abort();
            }
          };
        } catch (error) {
          writeError = error;
          tx.abort();
        }
      };
    }).catch(error => {
      if (switched) {
        try {
          if (store.readRaw() !== backup.raw) throw new Error('Target changed after switching');
          store.replaceRaw(baseline.raw);
        } catch {
          throw new Error('Rollback incomplete; restore the downloaded rollback backup before opening the app');
        }
      }
      throw writeError || error;
    });
  }

  function mount(root, store) {
    root.innerHTML = '<h1>存档维护 / Save maintenance</h1>' +
      '<p>关闭同一地址下的其他小手机标签。备份含私人数据，请保存到仓库之外。<br>' +
      'Close other Snow Phone tabs at this address. Store the private backup outside the repository.</p>' +
      '<p><button type="button" data-backup>下载当前存档 / Download current backup</button></p>' +
      '<p><label>校验备份 / Verify backup <input type="file" accept=".json,application/json"></label></p>' +
      '<p><button type="button" data-restore disabled>覆盖恢复 / Replace from backup</button></p>' +
      '<p role="status"></p>';
    const download = root.querySelector('[data-backup]');
    const restoreButton = root.querySelector('[data-restore]');
    const input = root.querySelector('input');
    const status = root.querySelector('[role=status]');
    let baseline;
    let selected;
    const source = globalThis.location.protocol === 'file:' ? 'file:' : globalThis.location.origin;

    function updateButtons(busy) {
      download.disabled = input.disabled = busy;
      restoreButton.disabled = busy || !baseline || !selected || selected.damaged;
    }

    async function run(action) {
      updateButtons(true);
      try { await action(); }
      catch (error) {
        const quota = legacy.failureKind(error) === 'quota';
        status.textContent = (quota ? '存储配额不足 / Storage quota exceeded. ' : '操作失败 / Operation failed. ') + error.message;
      } finally {
        updateButtons(false);
      }
    }

    download.onclick = () => run(async () => {
      baseline = undefined;
      const captureVersion = async () => ({
        version: store.readVersion(), snapshot: await capture(store, source)
      });
      const {snapshot, version} = await (store.canLock() ? store.withSaveLock(captureVersion) : captureVersion());
      const saved = await verify(snapshot);
      const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot)], {type: 'application/json'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'snow-phone-backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      baseline = {...saved, version};
      status.textContent = saved.damaged
        ? '已导出损坏存档原文 / Downloaded the damaged source for recovery.'
        : '已发起备份下载，恢复前请确认文件已保存 / Confirm the backup was saved before restoring.';
    });

    input.onchange = () => run(async () => {
      selected = undefined;
      if (!input.files[0]) return;
      selected = await verify(JSON.parse(await input.files[0].text()));
      status.textContent = selected.damaged
        ? '校验通过，但主存档已损坏，请先修复 / Checksum passed, but the main save requires repair.'
        : 'SHA-256 校验通过 / Checksum passed. ' + selected.records.length +
          ' 条阅读记录 / bookshelf records. ' + (selected.raw === null ? '无主存档 / No main save.' : '含主存档 / Includes main save.');
    });

    restoreButton.onclick = async () => {
      if (!await globalThis.SnowPhoneDialogs.confirm('确认目标存档备份已下载，并覆盖当前主存档和书架？\nConfirm the rollback backup was downloaded and replace this save and bookshelf?')) return;
      run(async () => {
        try {
          await restore(store, selected, baseline);
          status.textContent = '恢复已提交。现在可以重新打开小手机 / Restore committed. You can reopen Snow Phone.';
        } finally {
          baseline = undefined;
        }
      });
    };
  }

  const api = {capture, verify, restore, mount, encode, decode};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.SnowPhoneSnapshot = api;
})();
