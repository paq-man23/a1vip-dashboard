/* Invoice/PO recovery only. No SDK retries, background reads or financial numbering. */
(function(root){
 'use strict';
 const GAP=600000,metaPrefix='a1vip-cloud-draft-v1:';
 let busy=false,enabled=false,listing=[],loadedOwner=null,message='Cloud drafts are checking availability.';
 const owner=()=>root.A1Data?.authenticated?.()&&root.A1Data.canAccess('invoices')?root.A1Data.account()?.id:null;
 const canonical=x=>JSON.stringify(x&&typeof x==='object'?Array.isArray(x)?x.map(v=>JSON.parse(canonical(v))):Object.fromEntries(Object.keys(x).sort().map(k=>[k,JSON.parse(canonical(x[k]))])):x??null);
 // Store a compact change fingerprint, not complete invoice/customer data, in local metadata.
 const fingerprint=data=>{const str=canonical(data);let a=2166136261,b=5381;for(let i=0;i<str.length;i++){const c=str.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b,33)^c;}return (a>>>0).toString(16)+':'+(b>>>0).toString(16)+':'+str.length;};
 const key=id=>metaPrefix+owner()+':'+id;
 function meta(id){try{return JSON.parse(localStorage.getItem(key(id))||'{}');}catch{return {blocked:true};}}
 function remember(id,m){localStorage.setItem(key(id),JSON.stringify(m));}
 function status(text){message=text;const n=document.getElementById('cloudDraftStatus');if(n)n.textContent=text;}
 const label=id=>'DRAFT-'+id.slice(0,8);
 function allowed(){return !!owner()&&typeof root.A1Data.cloudDraftAction==='function';}
 async function request(action,input){const identity=owner();const r=await root.A1Data.cloudDraftAction(action,input);if(owner()!==identity)throw new Error('Session changed.');return r;}
 async function refresh(){
  if(!allowed()||busy)return;busy=true;
  try{const r=await request('list',{});if(!r.ok){status('Cloud drafts unavailable ('+r.code+'). Local recovery stays on.');return;}
   enabled=r.enabled;listing=r.rows;loadedOwner=owner();status(enabled?'Cloud drafts on · changed drafts save every 10 minutes.':'Cloud autosave paused · local recovery is on.');root.A1Drafts.render();
  }catch{status('Cloud drafts unavailable. Local recovery is on. Open Drafts to retry.');}finally{busy=false;}
 }
 async function upload(row,manual=false){
  if(busy||!allowed()||!enabled||row.owner!==owner())return;
  const m=meta(row.id),hash=fingerprint(row.data),now=Date.now();
  if(!manual&&(m.blocked||m.closed||m.fingerprint===hash||now-(m.attempt||0)<GAP||(!m.revision&&now-(row.firstChangedAt??row.updatedAt)<GAP)))return;
  if(m.closed){status('This draft was already completed. Make a new draft for further changes.');return;}
  busy=true;
  try{
   // Persist before the request, including the circuit breaker for unknown outcomes.
   remember(row.id,{...m,attempt:now,blocked:true});
   if(manual){const check=await request('get',{id:row.id});if(!check.ok)throw new Error('unavailable');
    const cloud=check.row;
    if(cloud&&cloud.state!=='active'){status('This draft is closed. Open its saved document from history.');return;}
    if(cloud&&canonical(cloud.payload)===canonical(row.data)){remember(row.id,{revision:cloud.revision,fingerprint:hash,attempt:now});status(label(row.id)+' saved in database.');return;}
    if(cloud&&cloud.revision!==m.revision){status('Another device changed this draft. Open Drafts and restore its cloud version before saving.');return;}
   }
   const r=await request('put',{id:row.id,revision:m.revision??null,baseVersion:row.version??null,payload:row.data,manual});
   if(!r.ok){if(r.code==='paused')enabled=false;status('Cloud draft stopped ('+r.code+'). Unfinished work kept. Open Drafts to review or Save Draft Now to retry.');return;}
   remember(row.id,{revision:r.revision,fingerprint:hash,attempt:now});listing=[{id:row.id,type:row.data.document.type,label:label(row.id),revision:r.revision,updatedAt:r.updatedAt},...listing.filter(x=>x.id!==row.id)];root.A1Drafts.render();status(label(row.id)+' saved in database at '+new Date(r.updatedAt).toLocaleTimeString()+'. Available to this login on another device.');
  }catch{status('Cloud save stopped after one failed request. Unfinished work kept. Use Save Draft Now to check and retry.');}
  finally{busy=false;}
 }
 async function tick(){
  if(!allowed()||busy||!enabled||loadedOwner!==owner())return;
  const current=root.A1Drafts.current('invoice');
  const row=(root.A1Drafts.cloudRows?.()??root.A1Drafts.rows()).filter(r=>r.kind==='invoice').sort((a,b)=>a.id===current?.id?-1:b.id===current?.id?1:b.updatedAt-a.updatedAt).find(r=>{const m=meta(r.id);return !m.closed&&!m.blocked&&m.fingerprint!==fingerprint(r.data)&&Date.now()-(m.attempt||0)>=GAP&&(m.revision||Date.now()-(r.firstChangedAt??r.updatedAt)>=GAP);});
  if(row)await upload(row);
 }
 async function saveNow(){root.A1Drafts.flush(false);if(!loadedOwner)await refresh();if(!enabled){status('Cloud autosave is paused. An administrator can enable it under Drafts.');return;}const row=root.A1Drafts.current('invoice');if(row)await upload(row,true);else status('Make a change to create a draft.');}
 function button(text,run){const b=document.createElement('button');b.type='button';b.className='btn';b.textContent=text;b.onclick=run;return b;}
 async function restore(item){
  if(busy||!allowed())return;busy=true;
  try{const r=await request('get',{id:item.id});if(!r.ok||r.row?.state!=='active'){status('Cloud draft no longer available. Refresh the list.');return;}
   const cloud=r.row;const local=root.A1Drafts.rows().find(x=>x.id===item.id);
   const row={schema:1,owner:owner(),id:item.id,kind:'invoice',section:'invoices',label:label(item.id),version:cloud.baseVersion,data:cloud.payload,updatedAt:Date.parse(cloud.updatedAt)};
   const restored=await root.A1Drafts.restoreRow(row);if(restored===false)return;
   if(local&&canonical(local.data)!==canonical(cloud.payload)){
    // Keep the divergent saved device copy under its own draft identity after confirmed recovery.
    const fork={...local,id:crypto.randomUUID()},oldKey='a1vip-draft-v1:'+owner()+':'+local.id;
    localStorage.setItem('a1vip-draft-v1:'+owner()+':'+fork.id,JSON.stringify(fork));
    if(localStorage.getItem(oldKey)===JSON.stringify(local))localStorage.removeItem(oldKey);
   }
   remember(row.id,{revision:cloud.revision,fingerprint:fingerprint(row.data),attempt:Date.now()});status(label(row.id)+' restored from database.');const output=document.getElementById('latestDraftMessage');if(output)output.textContent=label(row.id)+' restored from database.';
  }catch{status('Could not open cloud draft. Your recovery copies are retained.');}finally{busy=false;}
 }
 async function discard(item){if(busy||!confirm('Discard this database draft? Local recovery copies and saved documents are kept.'))return;busy=true;try{const r=await request('discard',{id:item.id,revision:item.revision});if(r.ok){remember(item.id,{closed:true,blocked:true});listing=listing.filter(x=>x.id!==item.id);root.A1Drafts.render();status('Cloud draft discarded.');}else status('Draft not discarded ('+r.code+'). Refresh drafts.');}catch{status('Discard could not complete. Refresh drafts to check.');}finally{busy=false;}}
 async function toggle(){if(busy)return;busy=true;try{const r=await request('settings',{enabled:!enabled});if(r.ok){enabled=r.enabled;status(enabled?'Cloud autosave enabled.':'Cloud autosave paused. Local recovery stays on.');root.A1Drafts.render();}else status('Settings unchanged ('+r.code+').');}catch{status('Could not change cloud autosave setting.');}finally{busy=false;}}
  const matches=(type,kind)=>!kind||(String(type||'').startsWith('po-')?'purchase':'invoice')===kind;
 async function recoverLatest(kind){
  const message=document.getElementById('latestDraftMessage'),report=text=>{if(message)message.textContent=text;status(text);};
  if(!allowed()){report('Sign in to recover database drafts.');return;}if(busy){report('Another draft request is in progress. Try again in a moment.');return;}
  const local=root.A1Drafts.rows().filter(row=>row.kind==='invoice'&&matches(row.data?.document?.type,kind)).sort((a,b)=>b.updatedAt-a.updatedAt)[0];
  let cloud=null,failed=false;
  busy=true;
  try{const r=await request('list',{});if(!r.ok)throw new Error(r.code);enabled=r.enabled;listing=r.rows;loadedOwner=owner();cloud=listing.filter(row=>matches(row.type,kind)).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt))[0];root.A1Drafts.render();}
  catch{failed=true;}finally{busy=false;}
  if(local&&(!cloud||local.updatedAt>Date.parse(cloud.updatedAt))){if(await root.A1Drafts.restoreRow(local)===false)return;report(failed?'Database unavailable; latest device draft offered for recovery.':'Latest device draft offered for recovery.');return;}
  if(cloud){await restore(cloud);return;}
  report(failed?'Database unavailable and no matching device draft was found. Try again or open Drafts.':'No saved draft for this workspace yet. Open Drafts to view recovery options.');
 }
 function render(panel,kind=''){
  const area=document.createElement('div'),title=document.createElement('h4'),note=document.createElement('p');title.textContent='Database drafts · this login';note.textContent=message+' Drafts use temporary labels; permanent numbers are assigned when you save the finished document.';area.append(title,note,button('Refresh database drafts',refresh));
  if(root.A1Data.isAdmin?.())area.append(button(enabled?'Pause cloud autosave':'Enable cloud autosave',toggle));
  for(const item of loadedOwner===owner()?listing.filter(row=>matches(row.type,kind)):[]){const row=document.createElement('p'),text=document.createElement('span');text.textContent=item.label+' · '+item.type+' · '+new Date(item.updatedAt).toLocaleString()+' ';row.append(text,button('Restore database draft',()=>restore(item)),button('Discard database draft',()=>discard(item)));area.append(row);}panel.append(area);
 }
 root.A1CloudDrafts={count:(ids,kind='')=>new Set([...ids,...(loadedOwner===owner()?listing.filter(row=>matches(row.type,kind)).map(r=>r.id):[])]).size,recoverLatest,beginSave:()=>{if(busy)return false;busy=true;return true;},endSave:()=>{busy=false;},render,refresh,saveNow,revision:id=>meta(id).revision,closed:id=>{remember(id,{closed:true,blocked:true});listing=listing.filter(x=>x.id!==id);},tick};
 root.addEventListener('a1-dashboard-ready',refresh);
 root.addEventListener('a1-signed-out',()=>{loadedOwner=null;listing=[];enabled=false;status('Sign in to use database drafts.');});
 root.addEventListener('a1-access-changed',()=>{if(!allowed()){loadedOwner=null;listing=[];enabled=false;}});
 setInterval(tick,30000);
})(window);
