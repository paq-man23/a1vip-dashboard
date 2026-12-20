/* Frequent device recovery; bounded invoice/PO cloud copies are managed separately. */
(function(root){
 'use strict';
 const PREFIX='a1vip-draft-v1:',active=new Map(),restorers=new Map();
 const clone=value=>JSON.parse(JSON.stringify(value)),encode=value=>JSON.stringify(value);
 const account=()=>root.A1Data?.authenticated?.()?root.A1Data.account()?.id:null;
 const allowed=section=>!!account()&&root.A1Data.canAccess(section);
 let timer=null,restoring=false,importing=false;
 const key=(owner,id)=>PREFIX+owner+':'+id;
 const button=(text,run)=>{const node=document.createElement('button');node.type='button';node.className='btn';node.textContent=text;node.onclick=run;return node;};
 const status=(binding,text)=>{if(binding?.status)binding.status.textContent=text;};
 function localRows(){const owner=account(),rows=[];if(!owner)return rows;for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(!k?.startsWith(PREFIX+owner+':'))continue;try{const row=JSON.parse(localStorage.getItem(k));if(row.schema===1&&row.owner===owner&&!row.deleted&&restorers.has(row.kind)&&allowed(row.section))rows.push(row);}catch{}}return rows.sort((a,b)=>b.updatedAt-a.updatedAt);}
 function renderPanel(panel,kind=null){
  if(!panel)return;panel.hidden=!account()||!!kind&&!allowed('invoices');if(panel.hidden){panel.replaceChildren();return;}
  const heading=document.createElement(kind?'h4':'summary'),note=document.createElement('p'),list=document.createElement('div');let rows;
  try{rows=localRows().filter(row=>!kind||row.kind===kind);}catch{heading.textContent='Draft recovery unavailable';panel.replaceChildren(heading);return;}
  heading.textContent=(kind?'Invoice & PO drafts (':'Recovery drafts (')+rows.length+')';
  note.textContent='Autosaved on this device and browser after edits and every 2 minutes. Sign into the same account on this browser to restore. Drafts remain until saved or discarded. Photos and attachments must be selected again.';
  list.className='draft-list';
  for(const row of rows){const card=document.createElement('div'),label=document.createElement('span');card.className='draft-row';label.textContent=row.label+' · '+new Date(row.updatedAt).toLocaleString()+' · This device';card.append(label,button('Restore',()=>restore(row)),button('Discard',()=>discard(row)));list.append(card);}
  if(!rows.length)list.textContent=kind?'No invoice or PO drafts on this browser for this login. Start entering an invoice to autosave a draft.':'No unfinished drafts on this browser.';
  panel.replaceChildren(heading,note,list);
  if(kind)root.A1CloudDrafts?.render(panel);
  if(typeof root.A1Data?.loadDrafts==='function'){const legacy=button(importing?'Loading older drafts…':'Recover older database drafts',importOlderDrafts);legacy.disabled=importing;panel.append(legacy);}
 }
 function render(){renderPanel(document.getElementById('draftRecovery'));renderPanel(document.getElementById('invoiceDraftsList'),'invoice');const b=document.getElementById('invoiceDraftsButton');if(b){try{const ids=localRows().filter(r=>r.kind==='invoice').map(r=>r.id);b.textContent='Drafts ('+(root.A1CloudDrafts?.count(ids)??ids.length)+')';}catch{b.textContent='Drafts';}}}
 function capture(binding){
  if(restoring||binding.owner!==account()||!allowed(binding.section)||!binding.element.isConnected)return;
  try{const data=clone(binding.read()),fingerprint=encode(data),k=key(binding.owner,binding.id);
   if(fingerprint===binding.baseline){if(binding.dirty){localStorage.removeItem(k);binding.dirty=false;status(binding,'No unfinished changes.');render();}return;}
   let prior;try{prior=JSON.parse(localStorage.getItem(k)||'null');}catch{}
   if(prior&&!prior.deleted&&encode(prior.data)===fingerprint&&prior.version===binding.version)return;
   const row={schema:1,owner:binding.owner,id:binding.id,kind:binding.kind,section:binding.section,label:binding.label(data),version:binding.version,data,updatedAt:Date.now()};
   localStorage.setItem(k,encode(row));binding.dirty=true;status(binding,'Draft saved on this device at '+new Date(row.updatedAt).toLocaleTimeString());render();
  }catch{status(binding,'Draft could not be saved on this device. Keep this page open and use Save or export your work.');}
 }
 function flush(){clearTimeout(timer);timer=null;for(const b of active.values())capture(b);}
 function schedule(){clearTimeout(timer);timer=setTimeout(flush,1000);}
 function bind(kind,config){
  const previous=active.get(kind),owner=account();active.delete(kind);if(!owner||!allowed(config.section))return;
  const binding={...config,kind,owner,id:crypto.randomUUID(),dirty:false,baseline:encode(clone(config.read()))};
  if(previous?.owner===owner&&previous.recordId===config.recordId){binding.id=previous.id;binding.baseline=previous.baseline;binding.dirty=previous.dirty;}
  const node=document.createElement('p');node.className='draft-status';node.setAttribute('role','status');config.element.querySelector('[data-draft-status]')?.remove();node.dataset.draftStatus=kind;node.textContent='Draft autosave is on · This device and browser';config.element.prepend(node);binding.status=node;active.set(kind,binding);render();
 }
 function before(kind){const b=active.get(kind);if(b)capture(b);}
 function ticket(kind){before(kind);const b=active.get(kind);return b&&{kind,id:b.id,owner:b.owner,cloudRevision:root.A1CloudDrafts?.revision(b.id),data:clone(b.read())};}
 function saved(token){if(!token||token.owner!==account())return;const b=active.get(token.kind);try{const row=JSON.parse(localStorage.getItem(key(token.owner,token.id))||'null');if(row&&encode(row.data)===encode(token.data))localStorage.removeItem(key(token.owner,token.id));}catch{}
  if(token.kind==='invoice')root.A1CloudDrafts?.closed(token.id);
  if(b?.id===token.id){if(token.kind==='invoice'){const old=JSON.parse(localStorage.getItem(key(token.owner,token.id))||'null');b.id=crypto.randomUUID();if(old){old.id=b.id;localStorage.setItem(key(token.owner,b.id),encode(old));localStorage.removeItem(key(token.owner,token.id));}}b.baseline=encode(token.data);b.dirty=encode(b.read())!==b.baseline;status(b,b.dirty?'Changes since Save are waiting for local autosave.':'Saved. No unfinished changes.');}render();
 }
 function baseline(kind,version){const b=active.get(kind);if(b){if(version!==undefined)b.version=version;if(!b.dirty)b.baseline=encode(clone(b.read()));}}
 function detach(kind){before(kind);active.delete(kind);}
 async function restore(row){
  if(!allowed(row.section)||row.owner!==account()||restoring)return;
  if(!confirm('Restore this draft? Current unfinished work will be kept separately on this browser. Review before saving; shared records may have changed.'))return;
  flush();const previous=active.get(row.kind);if(previous?.id===row.id&&encode(previous.read())!==encode(row.data)){previous.id=crypto.randomUUID();capture(previous);}
  const owner=account();restoring=true;
  try{await root.A1Data.loadSection(row.section);if(owner!==account()||!allowed(row.section))return;await restorers.get(row.kind)(clone(row.data),row.version);const b=active.get(row.kind);if(b){b.id=row.id;b.baseline='';b.dirty=true;status(b,'Draft restored. Review and Save when ready.');}}
  catch{alert('Draft could not be restored. It remains available on this browser.');}
  finally{restoring=false;flush();render();}
 }
 function discard(row){if(row.owner!==account()||!confirm('Discard this local recovery copy? This does not delete a saved record.'))return;try{localStorage.removeItem(key(row.owner,row.id));const b=active.get(row.kind);if(b?.id===row.id){b.baseline=encode(clone(b.read()));b.dirty=false;status(b,'Recovery copy discarded. New edits will autosave.');}render();}catch{alert('Draft could not be discarded.');}}
 async function importOlderDrafts(){
  if(importing||!account()||typeof root.A1Data?.loadDrafts!=='function')return;const owner=account();importing=true;render();
  try{const rows=await root.A1Data.loadDrafts();if(owner!==account())return;let added=0;for(const r of rows){if(r.deleted||r.user_id!==owner||!restorers.has(r.kind)||!allowed(r.section))continue;const k=key(owner,r.id);if(localStorage.getItem(k))continue;localStorage.setItem(k,encode({schema:1,owner,id:r.id,kind:r.kind,section:r.section,label:r.label,data:r.payload,version:r.base_version,updatedAt:Date.parse(r.updated_at)}));added++;}alert(added?added+' older draft(s) copied to this browser.':'No additional older database drafts for this login.');}
  catch{alert('Older drafts could not be copied. Existing local and database drafts are unchanged.');}
  finally{importing=false;render();}
 }
 function clear(){clearTimeout(timer);timer=null;active.clear();document.querySelectorAll('[data-draft-status]').forEach(n=>n.remove());for(const id of ['draftRecovery','invoiceDraftsList']){const n=document.getElementById(id);if(n){n.replaceChildren();n.hidden=true;}}}
  // Raw values retain unfinished numeric input as well as the structured document.
  function raw(element){return [...element.querySelectorAll('input[id],textarea[id],select[id],[data-line],[data-hotel-line],[data-car-line],[data-flight-line]')].filter(n=>!['file','password','button','submit'].includes(n.type)&&!n.closest('dialog')&&!n.hasAttribute('data-contact-picker')&&!(n.id==='invNumber'&&n.readOnly)).map(n=>({id:n.id||null,line:n.dataset.line,hotelLine:n.dataset.hotelLine,carLine:n.dataset.carLine,flightLine:n.dataset.flightLine,field:n.dataset.field,value:n.value,checked:n.type==='checkbox'?n.checked:undefined}));}
  function applyRaw(element,values){for(const v of values||[]){const n=[...element.querySelectorAll('input,textarea,select')].find(n=>v.id?n.id===v.id:!!v.field&&n.dataset.field===v.field&&['line','hotelLine','carLine','flightLine'].every(k=>n.dataset[k]===v[k]));if(n&&!['file','password'].includes(n.type)){n.value=v.value;if(n.type==='checkbox')n.checked=v.checked;}}}
 root.A1Drafts={rows:localRows,restoreRow:restore,current:kind=>{before(kind);const b=active.get(kind);return b&&localRows().find(r=>r.id===b.id);},has:kind=>active.get(kind)?.owner===account(),bind,before,flush,ticket,saved,baseline,detach,render,refresh:async()=>{render();await root.A1CloudDrafts?.refresh();},importOlderDrafts,raw,applyRaw,register:(kind,restore)=>restorers.set(kind,restore)};
 document.addEventListener('input',schedule);document.addEventListener('change',schedule);document.addEventListener('click',schedule);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flush();});root.addEventListener('pagehide',flush);root.addEventListener('a1-before-sign-out',flush);root.addEventListener('a1-signed-out',clear);root.addEventListener('a1-dashboard-ready',render);
 root.addEventListener('a1-access-changed',()=>{for(const [kind,b]of active)if(!allowed(b.section)){active.delete(kind);b.status?.remove();}render();});root.addEventListener('storage',e=>{if(e.key?.startsWith(PREFIX))render();});setInterval(flush,120000);
})(window);
