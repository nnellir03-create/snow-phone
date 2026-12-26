// Dialog submissions capture the visit that started them, including previews and grants.
function createAccountPlugins({tr,esc,icon,ctrl,header,sheet,placeholder,view,roleOptions,request,imageDataUrl,render}){
  let pluginState,visit;
  function leave(){pluginState=visit=undefined;}
  async function load(isCurrent){
    visit=isCurrent;
    const result=await request({action:'list'});
    if(isCurrent())pluginState=result;
  }
  function help(){
    return sheet(tr('关于插件','About plugins'),'<p>'+
      tr('在线接入支持公开的 HTTPS MCP 地址、插件包和清单。导入 ZIP 或 Operit .toolpkg 时，仅使用兼容的工具。','Connect to a public HTTPS MCP server, package or manifest. ZIP and Operit .toolpkg files can provide compatible tools.')+
      '</p><p>'+tr('安装后请逐个授权角色。角色可自行选择何时调用。停用或卸载将撤销所有角色对此插件的授权。','Grant access individually after installation. Characters can choose when to call a tool. Disabling or uninstalling revokes access for all characters.')+
      '</p><p>'+pluginWarning()+'</p>');
  }
  function pluginError(error){
    return ({
      plugin_invalid:tr('请检查插件地址或文件格式。','Check the plugin address or file format.'),
      plugin_unsupported:tr('这个插件没有可用的兼容工具。','This plugin has no supported tools.'),
      plugin_network:tr('连接失败，请检查公开地址和网络。','Could not connect. Check the public URL and your network.'),
      plugin_limit:tr('插件数量、文件大小或工具数量超出限制。','Plugin count, package size or tool count exceeds the limit.'),
      plugin_duplicate:tr('插件已安装，请在列表中管理。','Already installed. Manage it from the list.'),
      plugin_expired:tr('预览已过期，请重新添加。','Preview expired. Add the plugin again.'),
      plugin_missing:tr('插件已变更，请刷新列表。','The plugin changed. Refresh the list.'),
      plugin_global_disabled:tr('请先在「角色行为」开启「允许发起 App 功能（全局）」。','Turn on “Allow app tools globally” under Character behavior first.')
    })[error.message]||tr('操作未确认，请刷新列表后重试。','Could not confirm the change. Refresh the list and try again.');
  }
  function pluginFormat(item){
    return ({zip:'ZIP',toolpkg:'Operit .toolpkg',mcp:'MCP',online:tr('在线','Online')})[item.kind]||'';
  }
  const toolCount=n=>tr(n+' 个工具',n+' tool'+(n===1?'':'s'));
  function plugins(){
    const top=header('plugins');
    if(!pluginState)return top+placeholder();
    const {plugins:items,globalEnabled}=pluginState;
    const entry=(action,symbol,title,subtitle)=>'<button type="button" '+action+'>'+icon(symbol)+
      '<span>'+title+'<small>'+subtitle+'</small></span>'+icon('next')+'</button>';
    return top+'<div class="sp-plugins" data-keep-language>'+
      '<section><h2>'+tr('添加插件','Add a plugin')+'</h2><div class="sp-plugin-list">'+
      entry('data-plugin-online aria-haspopup="dialog"','link',tr('在线接入','Connect online'),tr('公开 HTTPS 服务或插件地址','Public HTTPS service or plugin URL'))+
      entry('data-plugin-upload','file',tr('从文件导入','Import a file'),'ZIP · Operit .toolpkg · '+tr('最大 8 MB','Up to 8 MB'))+
      '</div><input hidden type="file" data-plugin-file accept=".zip,.toolpkg"></section>'+
      (!globalEnabled?'<button type="button" data-go="behavior" class="sp-plugin-hint">'+
        tr('授权前，请在「角色行为」开启「允许发起 App 功能（全局）」。','To grant access, turn on “Allow app tools globally” under Character behavior.')+icon('next')+'</button>':'')+
      '<section><h2>'+tr('已安装','Installed')+' · '+items.length+
        ctrl('data-hub-reload',tr('刷新列表','Refresh list'),'reload')+'</h2>'+
      (items.length?'<div class="sp-plugin-list">'+items.map((item,i)=>
        entry('data-plugin-manage="'+i+'" aria-haspopup="dialog"','plugins','<bdi>'+esc(item.name)+'</bdi>',
          pluginFormat(item)+' · '+toolCount(item.tools.length)+' · '+(!item.enabled?tr('已停用','Disabled'):
          item.roles.length?tr(item.roles.length+' 个角色已授权',item.roles.length+' authorized'):tr('未授权','No access')))).join('')+'</div>':
        '<div class="sp-plugin-empty">'+icon('plugins')+'<strong>'+tr('尚未安装插件','No plugins installed')+'</strong>'+
        tr('添加后，选择可自主调用工具的角色。','Once installed, choose which characters may use the tools on their own.')+'</div>')+
      '</section></div>';
  }
  function pluginInfo(item,preview){
    const text=value=>'<bdi>'+esc(value)+'</bdi>';
    return '<div class="sp-plugin-info"><strong>'+text(item.name)+'</strong>'+
      '<small>'+pluginFormat(item)+(item.version?' · '+text(item.version):'')+'</small>'+
      (item.description?'<p>'+text(item.description)+'</p>':'')+
      '<p>'+tr('来源','Source')+' · '+text(item.source)+'</p>'+
      (item.origins.length?'<p>'+tr('外部连接','External connections')+'<br>'+item.origins.map(text).join('<br>')+'</p>':'')+
      '<details'+(preview?' open':'')+'><summary>'+toolCount(item.tools.length)+'</summary>'+
      item.tools.map(tool=>'<p><strong>'+text(tool.name)+'</strong><br>'+text(tool.description)+'</p>').join('')+'</details>'+
      item.warnings.map(w=>'<p class="sp-plugin-warning">'+text(w)+'</p>').join('')+'</div>';
  }
  const pluginWarning=()=>tr('调用时，工具参数可能包含对话中的信息，并发送至外部服务。请只授权可信插件。','Tool arguments may include information from conversations and be sent to external services. Only grant access to plugins you trust.');
  const pluginAlert='<div role="alert"></div>';
  async function pluginRequest(dialog,body){
    if(!visit?.()||dialog.hasAttribute('aria-busy'))return;
    const isCurrent=visit,alert=dialog.querySelector('[role=alert]');
    const buttons=dialog.querySelectorAll('button:enabled:not([data-hub-close])');
    dialog.setAttribute('aria-busy','true');
    buttons.forEach(b=>b.disabled=true);
    alert.textContent='';
    try{
      const result=await request(body);
      if(!isCurrent())return;
      if(body.action!=='preview'){
        pluginState=result;
        render();
      }
      if(dialog.open)return result;
    }catch(error){
      if(dialog.open)alert.textContent=pluginError(error);
    }finally{
      dialog.removeAttribute('aria-busy');
      buttons.forEach(b=>b.disabled=false);
    }
  }
  async function previewPlugin(dialog,body){
    const response=await pluginRequest(dialog,{action:'preview',...body});
    if(!response)return;
    const {plugin:item,ticket}=response;
    const preview=sheet(tr('安装预览','Review plugin'),pluginInfo(item,true)+
      '<p>'+tr('安装后默认启用，所有角色均未授权。','The plugin will be enabled. No character will have access yet.')+
      (item.origins.length?' '+pluginWarning():'')+'</p><form><button type="submit" data-plugin-install>'+
      tr('确认安装','Install plugin')+'</button></form>'+pluginAlert);
    preview.querySelector('form').onsubmit=async event=>{
      event.preventDefault();
      const result=await pluginRequest(preview,{action:'install',ticket});
      if(!result)return;
      const saved=result.plugins.find(p=>p.id===item.id);
      if(saved)managePlugin(saved);else preview.close();
    };
  }
  function connectPlugin(){
    const dialog=sheet(tr('在线接入','Connect online'),'<form><label>'+tr('HTTPS 地址','HTTPS URL')+
      '<input type="url" id="sp-plugin-url" maxlength="2048" required placeholder="https://example.org/mcp" autocomplete="off" spellcheck="false" autocapitalize="none"></label>'+
      '<p>'+tr('支持公开的 Streamable HTTP MCP 服务以及 .json、.zip、.toolpkg 链接。预览会连接该地址，请勿在地址中填写密码或 Key。','Use a public Streamable HTTP MCP server or a .json, .zip or .toolpkg link. Preview connects to this address. Keep passwords and keys out of the URL.')+
      '</p><button type="submit">'+tr('预览插件','Preview plugin')+'</button></form>'+pluginAlert);
    const input=dialog.querySelector('input');
    dialog.querySelector('form').onsubmit=event=>{
      event.preventDefault();
      try{
        const url=new URL(input.value);
        if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.port||/[\u0000-\u0020\\]/.test(input.value.trim()))throw Error();
      }catch{
        dialog.querySelector('[role=alert]').textContent=tr('请填写公开的 HTTPS 地址，移除账号、密码、非默认端口、查询参数和片段。','Use a public HTTPS URL without credentials, custom ports, query parameters or fragments.');
        return;
      }
      void previewPlugin(dialog,{url:input.value.trim()});
    };
  }
  async function importPlugin(file){
    const dialog=sheet(tr('从文件导入','Import a file'),'<p dir="auto">'+esc(file.name)+'</p><p role="status">'+
      tr('正在读取插件…','Reading plugin…')+'</p>'+pluginAlert);
    try{
      if(!/\.(zip|toolpkg)$/i.test(file.name)||!file.size||file.size>8*1024*1024)throw Error();
      const raw=await imageDataUrl(file);
      if(dialog.open)await previewPlugin(dialog,{filename:file.name,base64:raw.slice(raw.indexOf(',')+1)});
    }catch{
      dialog.querySelector('[role=alert]').textContent=tr('请选择不超过 8 MB 的 ZIP 或 .toolpkg 文件。','Choose a ZIP or .toolpkg file up to 8 MB.');
    }finally{dialog.querySelector('[role=status]').remove();}
  }
  function managePlugin(item){
    const {globalEnabled}=pluginState;
    const roles=roleOptions();
    const change=async(dialog,body)=>{
      const result=await pluginRequest(dialog,{...body,id:item.id});
      if(!result)return;
      const saved=result.plugins.find(p=>p.id===item.id);
      if(saved)managePlugin(saved);else dialog.close();
    };
    const confirm=(title,description,body)=>{
      const dialog=sheet(title,'<p><strong dir="auto">'+esc(item.name)+'</strong></p>'+description+
        '<form><button type="button" data-plugin-cancel autofocus>'+tr('取消','Cancel')+'</button>'+
        '<button type="submit" data-plugin-confirm>'+title+'</button></form>'+pluginAlert);
      dialog.querySelector('[data-plugin-cancel]').onclick=()=>managePlugin(item);
      dialog.querySelector('form').onsubmit=e=>{e.preventDefault();void change(dialog,body);};
    };
    const dialog=sheet(tr('管理插件','Manage plugin'),pluginInfo(item,false)+
      '<div class="sp-plugin-roles"><strong>'+tr('角色授权','Character access')+'</strong>'+
      (!item.enabled?'<p>'+tr('启用后才能授权。','Enable the plugin to grant access.')+'</p>':
        !globalEnabled?'<p>'+pluginError(Error('plugin_global_disabled'))+'</p>':
        !roles.length?'<p>'+tr('请先在通讯录创建角色。','Create a character in Contacts first.')+'</p>':'')+
      roles.map((r,i)=>{
        const allowed=item.roles.includes(r.id);
        return '<div><bdi>'+esc(r.label)+'</bdi><button type="button" data-plugin-role="'+i+'" aria-pressed="'+allowed+'"'+
          (!allowed&&(!item.enabled||!globalEnabled)?' disabled':'')+'>'+ (allowed?tr('撤销授权','Revoke'):tr('授权','Allow'))+'</button></div>';
      }).join('')+'</div><form><button type="button" data-plugin-enable>'+
      (item.enabled?tr('停用插件','Disable plugin'):tr('启用插件','Enable plugin'))+'</button>'+
      '<button type="button" data-plugin-remove>'+tr('卸载插件','Uninstall plugin')+'</button></form>'+pluginAlert);
    dialog.querySelector('[data-plugin-enable]').onclick=()=>{
      const body={action:'enable',enabled:!item.enabled};
      if(item.enabled)confirm(tr('确认停用','Disable plugin'),'<p>'+tr('停用会撤销所有角色对此插件的授权。','Disabling revokes access for every character.')+'</p>',body);
      else void change(dialog,body);
    };
    dialog.querySelector('[data-plugin-remove]').onclick=()=>confirm(tr('确认卸载','Uninstall plugin'),'<p>'+
      tr('插件和所有角色对此插件的授权将从当前账号移除。','This removes the plugin and all access grants from this account.')+'</p>',{action:'remove'});
    dialog.querySelectorAll('[data-plugin-role]').forEach(b=>b.onclick=()=>{
      const role=roles[+b.dataset.pluginRole];
      const body={action:'grant',role:role.id,allowed:!item.roles.includes(role.id)};
      if(!body.allowed)return void change(dialog,body);
      confirm(tr('允许自主调用','Allow autonomous use'),'<p>'+tr('授权角色','Character')+' · <strong><bdi>'+esc(role.label)+'</bdi></strong></p>'+
        '<p>'+tr('该角色将能自主调用此插件的全部工具，无需逐次确认。','This character may use all tools in this plugin without asking each time.')+'</p>'+
        (item.origins.length?'<p>'+item.origins.map(o=>'<bdi>'+esc(o)+'</bdi>').join('<br>')+'</p><p>'+pluginWarning()+'</p>':''),body);
    });
  }
  function click(b){
    if(b.matches('[data-plugin-online]'))connectPlugin();
    if(b.matches('[data-plugin-upload]'))view.querySelector('[data-plugin-file]').click();
    if(b.matches('[data-plugin-manage]'))managePlugin(pluginState.plugins[+b.dataset.pluginManage]);
  }
  function change(input){
    if(!input.matches('[data-plugin-file]'))return;
    const file=input.files[0];
    input.value='';
    if(file)void importPlugin(file);
  }
  return {plugins,help,load,leave,click,change};
}
