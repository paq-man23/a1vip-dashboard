/* Recovery copies only: never saves, numbers, sends, or submits a shared record. */
(function(root){
  'use strict';
  const PREFIX='a1vip-draft-v1:', active=new Map(), restorers=new Map();
  const clone=value=>JSON.parse(JSON.stringify(value));
  const encode=value=>JSON.stringify(value);
  const account=()=>root.A1Data?.authenticated?.()?root.A1Data.account()?.id:null;
  const allowed=section=>!!account()&&root.A1Data.canAccess(section);
  let timer=null, restoring=false, cloudTimer=null, syncing=false, refreshing=false, cloudOwner=null, lastRefresh=0, cloudError=false;
  const remote=new Map(),memory=new Map(),closedIds=new Set();
  const cloudEnabled=()=>typeof root.A1Data?.saveDraft==='function';
  const button=(text,run)=>{const b=document.createElement('button');b.type='button';b.className='btn';b.textContent=text;b.onclick=run;return b;};
  function status(binding,text){if(binding.status)binding.status.textContent=text;}
  function key(owner,id){return PREFIX+owner+':'+id;}
  function localRows(){
    const owner=account(),rows=new Map();if(!owner)return [];
    try{for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i);if(!k?.startsWith(PREFIX+owner+':'))continue;
      try{const row=JSON.parse(localStorage.getItem(k));if(row.schema===1&&row.owner===owner)rows.set(row.id,row);}catch{}
    }}catch{if(!cloudEnabled())throw Error('Storage unavailable');}
    for(const row of memory.values())if(row.owner===owner)rows.set(row.id,row);
    return [...rows.values()];
  }
  function persist(row){memory.set(row.id,row);try{localStorage.setItem(key(row.owner,row.id),encode(row));memory.delete(row.id);return true;}catch{return false;}}
  function forget(row){memory.delete(row.id);try{localStorage.removeItem(key(row.owner,row.id));}catch{}}
  function readRows(){
    const rows=new Map();for(const row of remote.values())if(row.owner===account())rows.set(row.id,row);
    for(const row of localRows())rows.set(row.id,row);
    return [...rows.values()].filter(row=>!row.deleted&&restorers.has(row.kind)&&allowed(row.section)).sort((a,b)=>b.updatedAt-a.updatedAt);
  }
  function fromServer(r){return {schema:1,owner:r.user_id,id:r.id,kind:r.kind,section:r.section,label:r.label,data:r.payload,version:r.base_version,cloudRevision:r.revision,deleted:r.deleted,updatedAt:Date.parse(r.updated_at),synced:true,source:r.source_id?{id:r.source_id,kind:r.kind,section:r.section,label:'Closed draft',version:r.base_version,cloudRevision:r.source_revision||0,data:{}}:null};}
  function scheduleCloud(){if(!cloudEnabled()||!account())return;clearTimeout(cloudTimer);cloudTimer=setTimeout(sync,5000);}
  async function sync(){
    if(!cloudEnabled()||syncing||!account())return;
    const owner=account();syncing=true;cloudOwner=owner;
    try{
      // The queue is stored locally before network work; serial writes fence delayed replies.
      const pending=localRows().filter(row=>!row.synced&&allowed(row.section));
      for(const row of pending){
        if(owner!==account())return;
        try{
          const response=fromServer(await root.A1Data.saveDraft(row));if(owner!==account())return;
          remote.set(row.id,response);cloudError=false;
          const latest=localRows().find(r=>r.id===row.id);
          if(latest){latest.cloudRevision=response.cloudRevision;latest.synced=encode(latest.data)===encode(row.data)&&!!latest.deleted===!!row.deleted&&latest.version===row.version;persist(latest);if(latest.deleted&&latest.synced)forget(latest);}
          const binding=active.get(row.kind);
          if(binding?.id===row.id&&binding.owner===owner){binding.cloudRevision=response.cloudRevision;status(binding,latest?.synced?'Draft saved to database at '+new Date().toLocaleTimeString():'New edits are waiting to sync.');}
        }catch(error){
          if(owner!==account())return;cloudError=true;
          if(error.conflict){
            const latest=localRows().find(r=>r.id===row.id);
            if(latest&&!latest.deleted){
              const fork={...latest,id:crypto.randomUUID(),cloudRevision:0,synced:false};persist(fork);forget(latest);remote.delete(latest.id);
              const binding=active.get(row.kind);if(binding?.id===row.id){binding.id=fork.id;binding.cloudRevision=0;status(binding,'Another device changed this draft. Your edits are kept as a separate draft.');}
            }else if(latest){forget(latest);remote.delete(latest.id);}
          }else{const binding=active.get(row.kind);if(binding?.id===row.id)status(binding,'Draft is waiting to sync to the database. Keep this browser copy until connected.');}
        }
      }
    }finally{if(cloudOwner===owner){syncing=false;render();}}
  }
  async function refresh(force=false){
    if(!cloudEnabled()||!root.A1Data.loadDrafts||!account()||refreshing||!force&&Date.now()-lastRefresh<30000)return;
    const owner=account();refreshing=true;
    try{
      const rows=await root.A1Data.loadDrafts();if(owner!==account())return;
      for(const result of rows){const row=fromServer(result),known=remote.get(row.id);if(!known||known.cloudRevision<=row.cloudRevision)remote.set(row.id,row);const local=localRows().find(r=>r.id===row.id);if(!local||local.synced&&(local.cloudRevision||0)<=row.cloudRevision){if(row.deleted)forget(row);else persist(row);}}
      lastRefresh=Date.now();cloudError=false;
    }catch{if(owner===account())cloudError=true;}
    finally{refreshing=false;if(owner===account()){render();await sync();}}
  }
  function closeRow(row,exact=false){
    if(!row||row.owner!==account())return;
    if(!cloudEnabled()){forget(row);return;}
    closedIds.add(row.id);
    const latest=exact?row:(localRows().find(r=>r.id===row.id)||remote.get(row.id)||row);
    persist({...latest,schema:1,owner:row.owner,deleted:true,label:'Closed draft',data:{},source:null,synced:false});remote.delete(row.id);scheduleCloud();
  }
  function render(){
    renderPanel(document.getElementById('draftRecovery'));
    renderPanel(document.getElementById('invoiceDraftsList'),'invoice');
    const button=document.getElementById('invoiceDraftsButton');if(button){try{button.textContent='Drafts ('+readRows().filter(r=>r.kind==='invoice').length+')';}catch{button.textContent='Drafts';}}
  }
  function renderPanel(panel,kind=null){
    if(!panel)return;
    panel.hidden=!account()||!!kind&&!allowed('invoices');if(panel.hidden){panel.replaceChildren();return;}
    const summary=document.createElement(kind?'h4':'summary'),list=document.createElement('div'),note=document.createElement('p');
    let rows;try{rows=readRows().filter(row=>!kind||row.kind===kind);}catch{summary.textContent='Draft recovery unavailable';panel.replaceChildren(summary);return;}
    summary.textContent=(kind?'Invoice & PO drafts (':'Recovery drafts (')+rows.length+')';
    note.textContent=cloudEnabled()?'Drafts autosave to your database for access on other devices. A local copy covers connection failures. Restore to review, then use Save to save the actual record. Photos and attachments must be selected again.':'Saved automatically on this browser after edits and every 2 minutes. Restore to review, then use Save to save the actual record. Photos and attachments must be selected again.';
    list.className='draft-list';
    for(const row of rows){
      const card=document.createElement('div'),label=document.createElement('span');card.className='draft-row';
      label.textContent=row.label+' · '+new Date(row.updatedAt).toLocaleString()+(cloudEnabled()?(row.synced?' · Database saved':' · Waiting to sync'):'');
      card.append(label,button('Restore',()=>restore(row)),button('Discard',()=>discard(row)));list.append(card);
    }
    if(!rows.length)list.textContent=kind?'No invoice or PO drafts for this login. Start entering an invoice to autosave a draft.':'No unfinished drafts.';
    panel.replaceChildren(summary,note,list);
    if(cloudEnabled()){panel.append(button('Refresh drafts',()=>refresh(true)));if(cloudError){const warning=document.createElement('p');warning.textContent='Database connection unavailable. Showing available recovery copies; unsynced changes will retry.';panel.append(warning);}}
  }
  function capture(binding){
    if(restoring||binding.owner!==account()||!allowed(binding.section)||!binding.element.isConnected)return;
    try{
      const data=clone(binding.read()),fingerprint=encode(data);
      if(fingerprint===binding.baseline){if(binding.dirty){closeRow(localRows().find(r=>r.id===binding.id));binding.dirty=false;status(binding,'No unfinished changes.');render();}return;}
      if(closedIds.has(binding.id)){binding.id=crypto.randomUUID();binding.cloudRevision=0;}
      const row={schema:1,owner:binding.owner,id:binding.id,kind:binding.kind,section:binding.section,label:binding.label(data),version:binding.version,data,updatedAt:Date.now(),cloudRevision:binding.cloudRevision||0,synced:false,source:binding.source||null};
      const prior=localRows().find(r=>r.id===binding.id);
      if(prior&&!prior.deleted&&encode(prior.data)===fingerprint&&prior.version===binding.version)return;
      const local=persist(row);binding.dirty=true;scheduleCloud();
      status(binding,cloudEnabled()?(local?'Draft saved locally · Waiting to sync to database.':'Saving draft to database; local recovery is unavailable.'):(local?'Draft saved on this browser at '+new Date(row.updatedAt).toLocaleTimeString():'Draft could not be saved on this browser. Keep this page open and use Save or export your work.'));render();
    }catch{status(binding,'Draft could not be saved on this browser. Keep this page open and use Save or export your work.');}
  }
  function flush(){clearTimeout(timer);timer=null;for(const b of active.values())capture(b);}
  function schedule(){clearTimeout(timer);timer=setTimeout(flush,1000);}
  function bind(kind,config){
    const previous=active.get(kind);
    const owner=account();active.delete(kind);if(!owner||!allowed(config.section))return;
    const binding={...config,kind,owner,id:crypto.randomUUID(),dirty:false};
    binding.baseline=encode(clone(config.read()));
    if(previous?.owner===owner&&previous.recordId===config.recordId){binding.id=previous.id;binding.baseline=previous.baseline;binding.dirty=previous.dirty;binding.cloudRevision=previous.cloudRevision;binding.source=previous.source;}
    const node=document.createElement('p');node.className='draft-status';node.setAttribute('role','status');
    config.element.querySelector('[data-draft-status]')?.remove();node.dataset.draftStatus=kind;
    node.textContent=cloudEnabled()?'Draft autosave is on · Database + browser recovery':'Draft autosave is on · This browser';config.element.prepend(node);binding.status=node;
    active.set(kind,binding);render();
  }
  function before(kind){const binding=active.get(kind);if(binding)capture(binding);}
  function ticket(kind){before(kind);const b=active.get(kind);return b&&{kind,id:b.id,owner:b.owner,data:clone(b.read()),source:b.source,cloudRevision:b.cloudRevision,section:b.section};}
  // Clear exactly the submitted revision. Edits made while a network save runs survive.
  function saved(token){
    if(!token||token.owner!==account())return;
    const b=active.get(token.kind);
    const row=localRows().find(r=>r.id===token.id);if(row&&encode(row.data)===encode(token.data))closeRow(row);
    if(token.source)closeRow({...token.source,owner:token.owner},true);
    if(b?.id===token.id){b.baseline=encode(token.data);b.dirty=encode(b.read())!==b.baseline;status(b,b.dirty?'Changes since Save are waiting for draft autosave.':'Saved. No unfinished changes.');}
    render();
  }
  function baseline(kind,version){const b=active.get(kind);if(b){if(version!==undefined)b.version=version;if(!b.dirty)b.baseline=encode(clone(b.read()));}}
  function detach(kind){before(kind);active.delete(kind);}
  async function restore(row){
    if(!allowed(row.section)||row.owner!==account()||restoring)return;
    if(!confirm('Restore this recovery draft? Current unfinished work will be kept as a separate recovery draft. Review before saving; shared records may have changed.'))return;
    flush();const previous=active.get(row.kind);
    if(previous?.id===row.id&&encode(previous.read())!==encode(row.data)){previous.id=crypto.randomUUID();capture(previous);}
    const owner=account();restoring=true;
    try{
      await root.A1Data.loadSection(row.section);
      if(owner!==account()||!allowed(row.section))return;
      await restorers.get(row.kind)(clone(row.data),row.version);
      const b=active.get(row.kind);if(b){b.id=cloudEnabled()?crypto.randomUUID():row.id;b.cloudRevision=cloudEnabled()?0:row.cloudRevision;b.source=cloudEnabled()?{id:row.id,kind:row.kind,section:row.section,label:row.label,version:row.version,cloudRevision:row.cloudRevision||0,data:{}}:null;b.baseline='';b.dirty=true;status(b,'Recovery draft restored. Review and Save when ready.');}
    }catch{alert('Draft could not be restored. It is still available in Recovery drafts.');}
    finally{restoring=false;flush();render();}
  }
  function discard(row){
    if(row.owner!==account()||!confirm('Discard this recovery copy? This does not delete a saved record.'))return;
    try{closeRow(row);const b=active.get(row.kind);if(b?.id===row.id){b.baseline=encode(clone(b.read()));b.dirty=false;status(b,'Recovery copy discarded. New edits will autosave.');}render();}catch{alert('Draft could not be discarded.');}
  }
  function clear(){clearTimeout(timer);clearTimeout(cloudTimer);timer=null;cloudTimer=null;lastRefresh=0;cloudError=false;remote.clear();memory.clear();closedIds.clear();active.clear();document.getElementById('draftRecovery')?.replaceChildren();const panel=document.getElementById('draftRecovery');if(panel)panel.hidden=true;document.querySelectorAll('[data-draft-status]').forEach(n=>n.remove());const invoiceList=document.getElementById('invoiceDraftsList');if(invoiceList){invoiceList.replaceChildren();invoiceList.hidden=true;}}
  // Raw values retain unfinished numeric input as well as the structured document.
  function raw(element){return [...element.querySelectorAll('input[id],textarea[id],select[id],[data-line],[data-hotel-line],[data-car-line],[data-flight-line]')].filter(n=>!['file','password','button','submit'].includes(n.type)&&!n.closest('dialog')&&!n.hasAttribute('data-contact-picker')&&!(n.id==='invNumber'&&n.readOnly)).map(n=>({id:n.id||null,line:n.dataset.line,hotelLine:n.dataset.hotelLine,carLine:n.dataset.carLine,flightLine:n.dataset.flightLine,field:n.dataset.field,value:n.value,checked:n.type==='checkbox'?n.checked:undefined}));}
  function applyRaw(element,values){for(const v of values||[]){const n=[...element.querySelectorAll('input,textarea,select')].find(n=>v.id?n.id===v.id:!!v.field&&n.dataset.field===v.field&&['line','hotelLine','carLine','flightLine'].every(k=>n.dataset[k]===v[k]));if(n&&!['file','password'].includes(n.type)){n.value=v.value;if(n.type==='checkbox')n.checked=v.checked;}}}
  root.A1Drafts={refresh,sync,has:kind=>active.get(kind)?.owner===account(),bind,before,flush,ticket,saved,baseline,detach,render,raw,applyRaw,register:(kind,restore)=>restorers.set(kind,restore)};
  document.addEventListener('input',schedule);document.addEventListener('change',schedule);
  document.addEventListener('click',schedule);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flush();});
  root.addEventListener('pagehide',flush);
  root.addEventListener('online',()=>refresh(true));root.addEventListener('focus',()=>refresh());root.addEventListener('a1-dashboard-ready',()=>refresh(true));
  root.addEventListener('a1-before-sign-out',flush);
  root.addEventListener('a1-signed-out',clear);
  root.addEventListener('a1-access-changed',()=>{for(const [kind,b]of active)if(!allowed(b.section)){active.delete(kind);b.status?.remove();}render();});
  root.addEventListener('storage',e=>{if(e.key?.startsWith(PREFIX))render();});
  setInterval(()=>{flush();sync();refresh();},120000);
})(window);
