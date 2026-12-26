(() => {
  'use strict';

  const stateKey = 'xiaoshouji-demo-v1';
  const restoreKey = stateKey + ':restore-generation';
  const bookDatabase = 'snow-phone-books';
  const bookStore = 'books';

  function parseState(raw) {
    if (raw === null) return null;
    let state;
    try {
      state = JSON.parse(raw);
    } catch {
      throw new Error('Invalid legacy save', {cause: 'corrupt'});
    }
    if (!state || typeof state !== 'object' || Array.isArray(state) ||
        ('settings' in state && (!state.settings || typeof state.settings !== 'object' ||
          Array.isArray(state.settings))) ||
        ['roles', 'messages', 'posts', 'cards'].some(key => key in state && !Array.isArray(state[key]))) {
      throw new Error('Invalid legacy save', {cause: 'corrupt'});
    }
    return state;
  }

  function failureKind(error) {
    if (error?.cause === 'corrupt') return 'corrupt';
    if (error?.cause === 'conflict') return 'conflict';
    if (error?.name === 'QuotaExceededError' || error?.name === 'NS_ERROR_DOM_QUOTA_REACHED') return 'quota';
    return 'unavailable';
  }

  function createStore(environment = globalThis) {
    let databasePromise;
    const readRaw = () => environment.localStorage.getItem(stateKey);
    const readVersion = () => ({generation: environment.localStorage.getItem(restoreKey), raw: readRaw()});
    const canLock = () => Boolean(environment.navigator?.locks);
    const withSaveLock = async action => {
      const locks = environment.navigator?.locks;
      if (!locks) throw new Error('Cross-tab save locking is unavailable');
      return locks.request(stateKey, action);
    };

    const frozenPrefix = 'migration-frozen:';
    function requireWritable() {
      if (environment.localStorage.getItem(restoreKey)?.startsWith(frozenPrefix)) {
        throw new Error('Legacy save is frozen for migration', {cause: 'conflict'});
      }
    }
    function freezeMigration(expected) {
      return withSaveLock(() => {
        requireWritable();
        requireVersion(expected);
        const token = environment.crypto.randomUUID();
        environment.localStorage.setItem(restoreKey, frozenPrefix + token);
        return token;
      });
    }
    function releaseMigration(token) {
      return withSaveLock(() => {
        if (!token || environment.localStorage.getItem(restoreKey) !== frozenPrefix + token) {
          throw new Error('Migration freeze mismatch', {cause: 'conflict'});
        }
        environment.localStorage.setItem(restoreKey, environment.crypto.randomUUID());
      });
    }

    function requireVersion(expected) {
      const current = readVersion();
      if (current.generation !== expected?.generation || current.raw !== expected?.raw) {
        throw new Error('存档已在其他标签页更新，请重新加载。 / Save changed in another tab. Reload this page.', {cause: 'conflict'});
      }
    }

    function replaceRaw(raw) {
      requireWritable();
      if (raw === null) environment.localStorage.removeItem(stateKey);
      else environment.localStorage.setItem(stateKey, raw);
    }

    function writeState(state) {
      parseState(readRaw()); // Keep an unreadable original available for backup.
      const raw = JSON.stringify(state);
      parseState(raw);
      replaceRaw(raw);
    }

    function commitRaw(raw, expected) {
      requireVersion(expected);
      parseState(expected.raw); // Keep a damaged original available for recovery.
      parseState(raw);
      replaceRaw(raw);
      return {generation: expected.generation, raw};
    }

    async function openBooks(create) {
      const {indexedDB} = environment;
      if (!create && !databasePromise && indexedDB.databases &&
          !(await indexedDB.databases()).some(db => db.name === bookDatabase)) return;
      databasePromise ??= new Promise((resolve, reject) => {
        const request = indexedDB.open(bookDatabase, 1);
        let blocked = false;
        let missing = false;
        request.onupgradeneeded = () => {
          if (create) request.result.createObjectStore(bookStore, {keyPath: 'id'});
          else {
            missing = true;
            request.transaction.abort();
          }
        };
        request.onblocked = () => {
          blocked = true;
          reject(new Error('Close other Snow Phone tabs'));
        };
        request.onerror = () => {
          if (!missing) return reject(request.error);
          databasePromise = undefined;
          resolve();
        };
        request.onsuccess = () => {
          const db = request.result;
          if (blocked) {
            db.close();
            return;
          }
          db.onversionchange = db.onclose = () => {
            db.close();
            databasePromise = undefined;
          };
          resolve(db);
        };
      }).catch(error => {
        databasePromise = undefined;
        throw error;
      });
      return databasePromise;
    }

    async function books(mode, action) {
      if (mode !== 'readonly') requireWritable();
      let db = await openBooks(mode !== 'readonly');
      // A first import can overlap an aborted read on browsers without databases().
      if (!db && mode !== 'readonly') db = await openBooks(true);
      if (!db) return action({get: () => ({}), getAll: () => ({result: []})})?.result;
      if (mode !== 'readonly') requireWritable();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(bookStore, mode);
        tx.onabort = () => reject(tx.error || new Error('Book transaction aborted'));
        try {
          const request = action(tx.objectStore(bookStore), tx);
          tx.oncomplete = () => resolve(request?.result);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      });
    }

    return {
      readRaw,
      readVersion,
      canLock,
      withSaveLock,
      requireVersion,
      commitRaw,
      freezeMigration,
      releaseMigration,
      markRestore() {
        requireWritable();
        environment.localStorage.setItem(restoreKey, environment.crypto.randomUUID());
      },
      readState: () => parseState(readRaw()),
      replaceRaw,
      writeState,
      books
    };
  }

  const api = {createStore, parseState, failureKind};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.SnowPhoneLegacyStore = api;
})();
