const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {parse}=require('acorn');

// Locate the real factory and its statements without assuming indentation,
// line numbers, or the position of neighboring declarations.
function factoryBody(source){
  const declarations=parse(source,{ecmaVersion:'latest'}).body.filter(node=>node.type==='FunctionDeclaration');
  assert.equal(declarations.length,1,'Expected one page factory');
  return declarations[0].body;
}
exports.factoryBody=factoryBody;

// Only instrument the requested closures in a synthetic response. Other scripts,
// including storage, keep their actual URLs, order and independent scopes.
// '!' marks a test that replaces a value, e.g. the synthetic text provider.
const probes = {
  'persistence.js': 'state saveState! saveVersion! commitAppToolFields!',
  'model-requests.js': 'requestGlobalText!',
  'tool-binding.js': 'roleAppScopes appToolRequest! ensureAppToolClientId appToolBinding!',
  'desktop-notes.js': 'desktopPlanBusy! createDesktopNote',
  'calls.js': 'canReceiveAgentCall',
  'ledger.js': 'walletSalaryPending',
  'timed-work.js': 'pollAccount',
  'weather.js': 'prepareCharacterWeather!',
  'garden.js': 'writeGardenText gardenDailyTasks growGarden generateGardenEntry',
  'delivery.js': 'refreshDeliveryShops',
  'inspection.js': 'syncPhone phoneContext phoneSnapshot phoneImageKey',
  'shopping.js': 'shopRecommend shopGenerateImage shopRole',
  'toys.js': 'toys',
  'reader.js': 'bookShelf! bookPagination! bookCurrent! renderBookView showBookDiscussion loadBookShelf saveCurrentBook closeBookDiscussion',
  'habits.js': 'lastHabitActivity! recordHabit',
  'player.js': 'musicInviteRole! neteaseQueue! sharedMusicQueue! musicIndex! musicAudio! musicRequest! attachMusicAudio',
  'app-tools.js': 'appToolReads localWriteSnapshot',
  'together.js': 'coupleRoleId!',
  'turn-actions.js': 'observeTurnWrites',
  'calendar.js': 'visibleMonth! selectedDay!',
  'chat-extras.js': 'showChatTransfer',
  'music-share.js': 'showMusicReceipt',
  'forum.js': 'editForumPreferences',
  'moments.js': 'addMomentImage',
  'sense.js': 'senseRest',
  'account-contact.js': 'checkingContact',
  'invitations.js': 'dailyInvitationPending',
  'images.js': 'generateMessageImage!'
};

function probePhone(html, setup, transforms = {}) {
  // The account gateway serves login and password forms at the same URL.
  if (!html.includes('<main class="phone">')) return html;
  const needed = new Set([...setup.matchAll(/\bprobe\.(\w+)/g)].map(match => match[1]));
  if (/\bstate\b/.test(setup)) needed.add('state');
  const files = new Set(['start.js', ...Object.keys(transforms)]);
  const taps = new Map();
  for (const [file, entries] of Object.entries(probes)) {
    for (const entry of entries.split(' ')) {
      const key = entry.replace(/!$/, '');
      if (!needed.delete(key)) continue;
      files.add(file);
      if (!taps.has(file)) taps.set(file, []);
      taps.get(file).push({key, writable:entry.endsWith('!')});
    }
  }
  assert.deepEqual([...needed], [], 'Unknown fixture field');
  const {phoneScripts}=require('../snow-phone-music.cjs');
  const read=file=>readFileSync(path.join(__dirname,'..',file),'utf8');
  function instrument(file) {
    assert.match(file, /^[a-z-]+\.js$/);
    let src=read('frontend/'+file).replaceAll('\r\n','\n');
    if (transforms[file]) src = transforms[file](src);
    if(file!=='start.js'&&!taps.has(file))return src;
    const body=factoryBody(src);
    if (file === 'start.js') {
      const initial=body.body.find(item=>item.type==='ExpressionStatement'&&item.expression.callee?.name==='render');
      assert.ok(initial,'Missing initial render');
      return src.slice(0,initial.start)+'const {state}=probe;\n'+setup+'\n'+src.slice(initial.start);
    }
    const access=[],forward=[];
    const api=body.body.find(item=>item.type==='ReturnStatement')?.argument;
    for(const {key,writable} of taps.get(file)){
      access.push(key+':{get(){return '+key+'}'+(writable?',set(value){'+key+'=value}':'')+'}');
      // A replaced callable must also reach modules that imported it before the test ran.
      if(!writable||!body.body.some(node=>node.type==='FunctionDeclaration'&&node.id.name===key))continue;
      const property=api?.properties?.find(node=>node.shorthand&&node.key.name===key);
      if(property)forward.push({key,start:property.start,end:property.end});
    }
    for(const {key,start,end} of forward.sort((a,b)=>b.start-a.start)){
      src=src.slice(0,start)+key+':(...args)=>'+key+'(...args)'+src.slice(end);
    }
    const offset=body.start+1;
    src=src.slice(0,offset)+'\nObject.defineProperties(probe,{'+access.join(',')+'});'+src.slice(offset);
    return src;
  }
  // The HTTP host coalesces the very same files. Keep each original group
  // intact, substituting just the explicitly probed source at its position.
  for (const [url, sources] of phoneScripts) {
    const tag='<script src="'+url.slice(1)+'"></script>';
    if (!html.includes(tag)||!sources.some(source=>files.has(path.basename(source)))) continue;
    const body=sources.map(source=>files.delete(path.basename(source))?instrument(path.basename(source)):read(source));
    html=html.replace(tag,()=>'<script>'+body.join('\n;\n')+'</script>');
  }
  for (const file of files) {
    const tag='<script src="frontend/'+file+'"></script>';
    assert.ok(html.includes(tag),file);
    html=html.replace(tag,()=>'<script>'+instrument(file)+'</script>');
  }
  return html.replace('<main class="phone">','<script>const probe={};</script><main class="phone">');
}
exports.probePhone = probePhone;
