/* Device recovery: invoice/PO edits remain in memory until idle or leaving; cloud autosave is separate. */
(function(root){
 'use strict';
 const PREFIX='a1vip-draft-v1:',active=new Map(),restorers=new Map();
 const clone=value=>JSON.parse(JSON.stringify(value)),encode=value=>JSON.stringify(value);
 const account=()=>root.A1Data?.authenticated?.()?root.A1Data.account()?.id:null;
 const allowed=section=>!!account()&&root.A1Data.canAccess(section);
 let timer=null,idleTimer=null,restoring=false,importing=false;const IDLE=1800000;
 const key=(owner,id)=>PREFIX+owner+':'+id;
 const button=(text,run)=>{const node=document.createElement('button');node.type='button';node.className='btn';node.textContent=text;node.onclick=run;return node;};
 const status=(binding,text)=>{if(binding?.status)binding.status.textContent=text;};
 function localRows(){const owner=account(),rows=[];if(!owner)return rows;for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(!k?.startsWith(PREFIX+owner+':'))continue;try{const row=JSON.parse(localStorage.getItem(k));if(row.schema===1&&row.owner===owner&&!row.deleted&&restorers.has(row.kind)&&allowed(row.section))rows.push(row);}catch{}}return rows.sort((a,b)=>b.updatedAt-a.updatedAt);}
 const workspace=()=>document.getElementById('invoiceHistoryKind')?.value||'';
 const matchesWorkspace=(row,kind)=>!kind||((String(row.data?.document?.type||'').startsWith('po-')?'purchase':'invoice')===kind);
 function renderPanel(panel,kind=null){
  if(!panel)return;panel.hidden=!account()||!!kind&&!allowed('invoices');if(panel.hidden){panel.replaceChildren();return;}
  const heading=document.createElement(kind?'h4':'summary'),note=document.createElement('p'),list=document.createElement('div');let rows;
  try{rows=localRows().filter(row=>!kind||row.kind===kind&&matchesWorkspace(row,workspace()));}catch{heading.textContent='Draft recovery unavailable';panel.replaceChildren(heading);return;}
  heading.textContent=(kind?(workspace()==='purchase'?'Purchase order drafts (':workspace()==='invoice'?'Invoice drafts (':'Invoice & PO drafts ('):'Recovery drafts (')+rows.length+')';
  note.textContent='Invoice and purchase order drafts save to this device after 30 minutes of inactivity or when leaving the editor. Other forms retain frequent local recovery. Sign into the same account to restore. Photos and attachments must be selected again.';
  list.className='draft-list';
  for(const row of rows){const card=document.createElement('div'),label=document.createElement('span');card.className='draft-row';label.textContent=row.label+' · '+new Date(row.updatedAt).toLocaleString()+' · This device';card.append(label,button('Restore',()=>restore(row)),button('Discard',()=>discard(row)));list.append(card);}
  if(!rows.length)list.textContent=kind?(workspace()==='purchase'?'No purchase order drafts':workspace()==='invoice'?'No invoice drafts':'No invoice or PO drafts')+' on this browser for this login.':'No unfinished drafts on this browser.';
  panel.replaceChildren(heading,note,list);
  if(kind)root.A1CloudDrafts?.render(panel,workspace());
  if(typeof root.A1Data?.loadDrafts==='function'){const legacy=button(importing?'Loading older drafts…':'Recover older database drafts',importOlderDrafts);legacy.disabled=importing;panel.append(legacy);}
 }
 function render(){renderPanel(document.getElementById('draftRecovery'));renderPanel(document.getElementById('invoiceDraftsList'),'invoice');const b=document.getElementById('invoiceDraftsButton');if(b){try{const ids=localRows().filter(r=>r.kind==='invoice'&&matchesWorkspace(r,workspace())).map(r=>r.id);b.textContent='Drafts ('+(root.A1CloudDrafts?.count(ids,workspace())??ids.length)+')';}catch{b.textContent='Drafts';}}}
 function capture(binding,persist=true){
  if(restoring||binding.owner!==account()||!allowed(binding.section)||!binding.element.isConnected)return;
  try{const data=clone(binding.read()),fingerprint=encode(data),k=key(binding.owner,binding.id);
   if(fingerprint===binding.baseline){
    if(binding.dirty){binding.pending=null;binding.dirty=false;localStorage.removeItem(k);status(binding,'No unfinished changes.');render();}return;
   }
   const changed=!binding.pending||binding.pending.id!==binding.id||encode(binding.pending.data)!==fingerprint||binding.pending.version!==binding.version;
   if(changed){
    binding.pending={schema:1,owner:binding.owner,id:binding.id,kind:binding.kind,section:binding.section,label:binding.label(data),version:binding.version,data,updatedAt:Date.now(),firstChangedAt:binding.pending?.firstChangedAt??Date.now()};
   }
   binding.dirty=true;
   if(!persist&&binding.kind==='invoice'){if(changed)status(binding,'Draft recovery pending · database autosave after 10 minutes; this device after 30 minutes idle or leaving.');return;}
   let prior;try{prior=JSON.parse(localStorage.getItem(k)||'null');}catch{}
   if(prior&&!prior.deleted&&encode(prior.data)===fingerprint&&prior.version===binding.version)return;
   localStorage.setItem(k,encode(binding.pending));status(binding,'Draft saved on this device at '+new Date(Date.now()).toLocaleTimeString());render();
  }catch{status(binding,'Draft could not be saved on this device. Keep this page open and use Save or export your work.');}
 }
 function flush(persist=true){clearTimeout(timer);timer=null;for(const b of active.values())capture(b,persist);}
 function noteActivity(){
  clearTimeout(idleTimer);idleTimer=setTimeout(()=>{idleTimer=null;flush(true);},IDLE);
 }
 function schedule(){noteActivity();clearTimeout(timer);timer=setTimeout(()=>flush(false),1000);}
 // Cloud snapshots come from current memory and older on-device copies without forcing local disk writes.
 function cloudRows(){
  const b=active.get('invoice');if(b)capture(b,false);
  const rows=new Map(localRows().filter(row=>row.kind==='invoice').map(row=>[row.id,row]));
  if(b?.pending&&b.owner===account()&&allowed(b.section))rows.set(b.id,b.pending);
  return [...rows.values()].sort((a,b)=>b.updatedAt-a.updatedAt);
 }
 function bind(kind,config){
  const previous=active.get(kind),owner=account();active.delete(kind);if(!owner||!allowed(config.section))return;
  const binding={...config,kind,owner,id:crypto.randomUUID(),dirty:false,baseline:encode(clone(config.read()))};
  if(previous?.owner===owner&&previous.recordId===config.recordId){binding.id=previous.id;binding.baseline=previous.baseline;binding.dirty=previous.dirty;binding.pending=previous.pending;}
  const node=document.createElement('p');node.className='draft-status';node.setAttribute('role','status');config.element.querySelector('[data-draft-status]')?.remove();node.dataset.draftStatus=kind;node.textContent=kind==='invoice'?'Draft autosave: database after 10 minutes; this device after 30 minutes idle or leaving.':'Draft autosave is on · This device and browser';config.element.prepend(node);binding.status=node;active.set(kind,binding);render();
 }
 function before(kind,persist=true){const b=active.get(kind);if(b)capture(b,persist);}
 function ticket(kind){before(kind,kind!=='invoice');const b=active.get(kind);let local=null;try{if(b)local=localStorage.getItem(key(b.owner,b.id));}catch{}return b&&{kind,id:b.id,owner:b.owner,cloudRevision:root.A1CloudDrafts?.revision(b.id),data:clone(b.read()),local};}
 function saved(token){if(!token||token.owner!==account())return;const b=active.get(token.kind);try{const raw=localStorage.getItem(key(token.owner,token.id)),row=JSON.parse(raw||'null');if(row&&(encode(row.data)===encode(token.data)||raw===token.local))localStorage.removeItem(key(token.owner,token.id));}catch{}
  if(token.kind==='invoice')root.A1CloudDrafts?.closed(token.id);
  if(b?.id===token.id){
   if(token.kind==='invoice'){const old=JSON.parse(localStorage.getItem(key(token.owner,token.id))||'null');b.id=crypto.randomUUID();if(old){old.id=b.id;localStorage.setItem(key(token.owner,b.id),encode(old));localStorage.removeItem(key(token.owner,token.id));}b.pending=null;}
   b.baseline=encode(token.data);b.dirty=encode(b.read())!==b.baseline;if(!b.dirty)b.pending=null;
   status(b,b.dirty?'Changes since Save are waiting for autosave.':'Saved. No unfinished changes.');
  }render();
 }
 function baseline(kind,version){const b=active.get(kind);if(b){if(version!==undefined)b.version=version;if(!b.dirty)b.baseline=encode(clone(b.read()));}}
 function detach(kind){before(kind);active.delete(kind);}
 async function restore(row){
  if(!allowed(row.section)||row.owner!==account()||restoring)return false;
  if(!confirm('Restore this draft? Current unfinished work will be kept separately on this browser. Review before saving; shared records may have changed.'))return false;
  flush();const previous=active.get(row.kind);if(previous?.id===row.id&&encode(previous.read())!==encode(row.data)){previous.id=crypto.randomUUID();capture(previous);}
  const owner=account();restoring=true;
  try{await root.A1Data.loadSection(row.section);if(owner!==account()||!allowed(row.section))return false;await restorers.get(row.kind)(clone(row.data),row.version);const b=active.get(row.kind);if(b){b.id=row.id;b.baseline='';b.dirty=true;status(b,'Draft restored. Review and Save when ready.');}return true;}
  catch{alert('Draft could not be restored. Your existing recovery copies are retained.');return false;}
  finally{restoring=false;flush(row.kind!=='invoice');render();}
 }
 function discard(row){if(row.owner!==account()||!confirm('Discard this local recovery copy? This does not delete a saved record.'))return;try{localStorage.removeItem(key(row.owner,row.id));const b=active.get(row.kind);if(b?.id===row.id){b.baseline=encode(clone(b.read()));b.dirty=false;b.pending=null;status(b,'Recovery copy discarded. New edits will autosave.');}render();}catch{alert('Draft could not be discarded.');}}
 async function importOlderDrafts(){
  if(importing||!account()||typeof root.A1Data?.loadDrafts!=='function')return;const owner=account();importing=true;render();
  try{const rows=await root.A1Data.loadDrafts();if(owner!==account())return;let added=0;for(const r of rows){if(r.deleted||r.user_id!==owner||!restorers.has(r.kind)||!allowed(r.section))continue;const k=key(owner,r.id);if(localStorage.getItem(k))continue;localStorage.setItem(k,encode({schema:1,owner,id:r.id,kind:r.kind,section:r.section,label:r.label,data:r.payload,version:r.base_version,updatedAt:Date.parse(r.updated_at)}));added++;}alert(added?added+' older draft(s) copied to this browser.':'No additional older database drafts for this login.');}
  catch{alert('Older drafts could not be copied. Existing local and database drafts are unchanged.');}
  finally{importing=false;render();}
 }
 function clear(){clearTimeout(timer);clearTimeout(idleTimer);timer=null;idleTimer=null;active.clear();document.querySelectorAll('[data-draft-status]').forEach(n=>n.remove());for(const id of ['draftRecovery','invoiceDraftsList']){const n=document.getElementById(id);if(n){n.replaceChildren();n.hidden=true;}}}
  // Raw values retain unfinished numeric input as well as the structured document.
  function raw(element){return [...element.querySelectorAll('input[id],textarea[id],select[id],[data-line],[data-hotel-line],[data-car-line],[data-flight-line]')].filter(n=>!['file','password','button','submit'].includes(n.type)&&!n.closest('dialog')&&!n.hasAttribute('data-contact-picker')&&!(n.id==='invNumber'&&n.readOnly)).map(n=>({id:n.id||null,line:n.dataset.line,hotelLine:n.dataset.hotelLine,carLine:n.dataset.carLine,flightLine:n.dataset.flightLine,field:n.dataset.field,value:n.value,checked:n.type==='checkbox'?n.checked:undefined}));}
  function applyRaw(element,values){for(const v of values||[]){const n=[...element.querySelectorAll('input,textarea,select')].find(n=>v.id?n.id===v.id:!!v.field&&n.dataset.field===v.field&&['line','hotelLine','carLine','flightLine'].every(k=>n.dataset[k]===v[k]));if(n&&!['file','password'].includes(n.type)){n.value=v.value;if(n.type==='checkbox')n.checked=v.checked;}}}
 root.A1Drafts={rows:localRows,cloudRows,noteActivity,restoreRow:restore,current:kind=>{before(kind,kind!=='invoice');const b=active.get(kind);return b&&(b.pending||localRows().find(r=>r.id===b.id));},has:kind=>active.get(kind)?.owner===account(),bind,before,flush,ticket,saved,baseline,detach,render,refresh:async()=>{render();await root.A1CloudDrafts?.refresh();},importOlderDrafts,raw,applyRaw,register:(kind,restore)=>restorers.set(kind,restore)};
 document.addEventListener('input',schedule);document.addEventListener('change',schedule);document.addEventListener('click',schedule);document.addEventListener('pointerdown',noteActivity);document.addEventListener('keydown',noteActivity);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flush();});root.addEventListener('pagehide',flush);root.addEventListener('a1-before-sign-out',flush);root.addEventListener('a1-signed-out',clear);root.addEventListener('a1-dashboard-ready',render);
 root.addEventListener('a1-access-changed',()=>{for(const [kind,b]of active)if(!allowed(b.section)){active.delete(kind);b.status?.remove();}render();});root.addEventListener('storage',e=>{if(e.key?.startsWith(PREFIX))render();});setInterval(()=>flush(false),120000);
})(window);
