import globals from 'globals';
import { parse } from 'parse5';

const inlineScripts = {
  preprocess(html) {
    const scripts = [];
    function visit(node) {
      if (node.tagName === 'script' && !node.attrs.some(({ name }) => name === 'src')) {
        const type = node.attrs.find(({ name }) => name === 'type')?.value;
        const location = node.sourceCodeLocation;
        if ((!type || /^(text|application)\/javascript$/i.test(type)) && location?.endTag) {
          scripts.push([location.startTag.endOffset, location.endTag.startOffset]);
        }
      }
      for (const child of node.childNodes ?? []) visit(child);
    }
    visit(parse(html, { sourceCodeLocationInfo: true }));
    if (!scripts.length) throw new Error('No inline classic scripts found');

    // Keep each source location aligned with the original HTML.
    const blank = text => text.replace(/[^\r\n]/g, ' ');
    let source = '';
    let cursor = 0;
    for (const [start, end] of scripts) {
      source += blank(html.slice(cursor, start)) + html.slice(start, end);
      cursor = end;
    }
    return [{ text: source, filename: 'inline.js' }];
  },
  postprocess([messages]) {
    return messages;
  },
};

const noUndefined = { 'no-undef': 'error' };

export default [
  { ignores: ['**/node_modules/', 'server/dist/', 'private-backups/', 'private-fixtures/',
    'book-engine/', 'voice-runtime/', 'mpv/'] },
  { files: ['小手机.html', 'netease-challenge.html'], processor: inlineScripts },
  {
    files: ['小手机.html/*.js', 'netease-challenge.html/*.js', 'ai/*.js', 'frontend/*.js', 'storage/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        ...globals.browser,
        SnowPhoneLegacyStore: 'readonly',
        SnowPhoneSnapshot: 'readonly',
        SnowPhoneModelClient: 'readonly',
      },
    },
    rules: noUndefined,
  },
  { files: ['小手机.html/*.js'], languageOptions: { globals: {
    createPhoneCatalog: 'readonly', createDesktopLayout: 'readonly', createPhoneDock: 'readonly', createPhoneLocalization: 'readonly', createPhoneClock: 'readonly',
    createWalletHelpers: 'readonly', createPhoneFonts: 'readonly',
  } } },
  { files: ['storage/*.js'], languageOptions: { globals: globals.commonjs } },
  {
    files: ['*.cjs', '*.mjs', 'scripts/*.mjs', 'tests/*.cjs', 'server/tests/*.mjs'],
    languageOptions: { globals: globals.node },
    rules: noUndefined,
  },
  {
    // Playwright evaluates these callbacks in the page, where these globals exist.
    files: ['tests/storage-browser.cjs', 'server/tests/b1-browser.mjs','server/tests/b2-browser.mjs','server/tests/core-browser.mjs'],
    languageOptions: {
      globals: {
        document: 'readonly',
        indexedDB: 'readonly',
        window: 'readonly',
        SnowPhoneModelClient: 'readonly',
        SnowPhoneLegacyStore: 'readonly',
        SnowPhoneSnapshot: 'readonly',
      },
    },
  },
  {files:['frontend/chat-document.js'],languageOptions:{sourceType:'module'}},
];
