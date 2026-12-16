const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync('a1-drafts.js','utf8');
function ui(){
 const dom=new JSDOM('<details id="draftRecovery" hidden></details><div id="editor"><input id="name"></div>',{url:'https://dashboard.invalid',runScripts:'outside-only'}),w=dom.window;
 let owner='jv',access=true,interval;const timers=[];
 w.A1Data={account:()=>owner?{id:owner}:null,authenticated:()=>!!owner,canAccess:()=>access,loadSection:async()=>{}};
 w.confirm=()=>true;w.alert=()=>{};w.setInterval=(fn,ms)=>{interval={fn,ms};};w.setTimeout=(fn,ms)=>{timers.push({fn,ms});return timers.length;};w.clearTimeout=()=>{};
 w.eval(source);const editor=w.document.getElementById('editor'),input=w.document.getElementById('name');
 function bind(id='document-a',version=3){w.A1Drafts.bind('invoice',{element:editor,recordId:id,section:'invoices',version,read:()=>({id,value:input.value}),label:d=>'Invoice: '+d.value});}
 let restored;
 w.A1Drafts.register('invoice',async(data,version)=>{input.value=data.value;bind(data.id,version);restored={data,version};});
 const rows=()=>Object.keys(w.localStorage).map(k=>JSON.parse(w.localStorage.getItem(k)));
 const click=label=>[...w.document.querySelectorAll('button')].find(b=>b.textContent===label).click();
 return {w,dom,input,bind,rows,click,timers,interval:()=>interval,owner:id=>owner=id,access:value=>access=value,restored:()=>restored};
}
async function settle(){await new Promise(resolve=>setImmediate(resolve));}
test('drafts save after editing and on the two-minute interval without a shared write',()=>{
 const f=ui();f.bind();f.w.A1Drafts.flush();assert.equal(f.rows().length,0);
 f.input.value='New sale';f.input.dispatchEvent(new f.w.Event('input',{bubbles:true}));assert.equal(f.timers.at(-1).ms,1000);f.timers.at(-1).fn();assert.equal(f.rows()[0].data.value,'New sale');
 assert.match(f.w.document.querySelector('[role="status"]').textContent,/Draft saved/);assert.equal(f.interval().ms,120000);
 f.input.value='Additional lines';f.interval().fn();assert.equal(f.rows()[0].data.value,'Additional lines');f.dom.window.close();
});
test('starting another document preserves a separate recovery copy and original record version',async()=>{
 const f=ui();f.bind('first',3);f.input.value='First unfinished';f.w.A1Drafts.detach('invoice');f.input.value='';f.bind('second',null);f.input.value='Second unfinished';f.w.A1Drafts.flush();
 assert.equal(f.rows().length,2);f.click('Restore');await settle();assert.ok(f.restored());assert.equal(f.restored().version,f.rows().find(r=>r.data.id===f.restored().data.id).version);assert.equal(f.rows().length,2);f.dom.window.close();
});
test('refresh recovery uses persisted data and preserves a stale base version for conflict checks',async()=>{
 const f=ui();f.bind();f.input.value='Recovered';f.w.dispatchEvent(new f.w.Event('pagehide'));const saved=f.rows()[0];
 const reload=ui();reload.w.localStorage.setItem('a1vip-draft-v1:jv:'+saved.id,JSON.stringify(saved));reload.w.A1Drafts.render();reload.click('Restore');await settle();assert.equal(reload.input.value,'Recovered');assert.equal(reload.restored().version,3);assert.equal(reload.rows().length,1);f.dom.window.close();reload.dom.window.close();
});
test('save success clears only submitted revision and retains edits made while saving',()=>{
 const f=ui();f.bind();f.input.value='Submitted';const token=f.w.A1Drafts.ticket('invoice');f.input.value='Newer unsaved';f.w.A1Drafts.flush();f.w.A1Drafts.saved(token);f.w.A1Drafts.baseline('invoice',4);assert.equal(f.rows()[0].data.value,'Newer unsaved');
 f.w.A1Drafts.flush();assert.equal(f.rows()[0].version,4);const second=f.w.A1Drafts.ticket('invoice');f.w.A1Drafts.saved(second);f.w.A1Drafts.baseline('invoice',5);f.w.A1Drafts.flush();assert.equal(f.rows().length,0);f.dom.window.close();
});
test('a save failure leaves its recovery copy; returning to baseline removes obsolete copy',()=>{
 const f=ui();f.bind();f.input.value='Not saved';f.w.A1Drafts.ticket('invoice');assert.equal(f.rows().length,1);f.input.value='';f.w.A1Drafts.flush();assert.equal(f.rows().length,0);f.dom.window.close();
});
test('account and permission changes hide draft contents; logout keeps only owner-scoped recovery',()=>{
 const f=ui();f.bind();f.input.value='Private customer';f.w.dispatchEvent(new f.w.Event('a1-before-sign-out'));f.owner(null);f.w.dispatchEvent(new f.w.Event('a1-signed-out'));assert.equal(f.w.document.getElementById('draftRecovery').hidden,true);assert.equal(f.rows().length,1);
 f.owner('jaw');f.w.A1Drafts.render();assert.doesNotMatch(f.w.document.getElementById('draftRecovery').textContent,/Private customer/);f.w.A1Drafts.flush();assert.equal(f.rows().length,1);
 f.owner('jv');f.access(false);f.w.A1Drafts.render();assert.doesNotMatch(f.w.document.getElementById('draftRecovery').textContent,/Private customer/);f.dom.window.close();
});
test('storage denial reports failure without claiming a draft was saved',()=>{
 const f=ui();f.bind();Object.defineProperty(f.w,'localStorage',{get(){throw Error('blocked');}});f.input.value='Cannot persist';f.w.A1Drafts.flush();assert.match(f.w.document.querySelector('[role="status"]').textContent,/could not be saved/);f.dom.window.close();
});
test('separate tabs retain separate drafts even for the same source record',()=>{
 const a=ui(),b=ui();a.bind();b.bind();a.input.value='From tab A';b.input.value='From tab B';a.w.A1Drafts.flush();b.w.A1Drafts.flush();assert.notEqual(a.rows()[0].id,b.rows()[0].id);a.dom.window.close();b.dom.window.close();
});
test('raw form values preserve unfinished amounts and exclude files, passwords and saved contact pickers',()=>{
 const f=ui(),e=f.w.document.getElementById('editor');e.innerHTML='<input id="amount" value="12."><input id="pass" type="password" value="SECRET"><input type="file" id="photo"><select data-contact-picker id="picker"><option>Saved contact</option></select><textarea data-line="0" data-field="description">Seats</textarea>';
 const values=f.w.A1Drafts.raw(e);assert.doesNotMatch(JSON.stringify(values),/SECRET|photo|picker/);e.querySelector('#amount').value='0';e.querySelector('textarea').value='';f.w.A1Drafts.applyRaw(e,values);assert.equal(e.querySelector('#amount').value,'12.');assert.equal(e.querySelector('textarea').value,'Seats');f.dom.window.close();
});
test('real contact editor restores text and its original version, then clears recovery after saving',async()=>{
 const f=ui(),w=f.w;w.document.body.insertAdjacentHTML('beforeend','<div id="customerContactCard"></div><div id="customerDirectory"></div>');
 let records=[],calls=[];
 Object.assign(w.A1Data,{contacts:()=>records,contactVersion:()=>7,saveContact:async(kind,id,changes,version)=>{calls.push({version,changes});const c={id,kind,...changes};records=[c];return c;}});
 w.A1SkyboxUI={populatePickers(){}};w.showSection=()=>{};w.eval(fs.readFileSync('a1-contacts.js','utf8'));
 w.A1Contacts.open('customer',{id:'new-contact',kind:'customer',displayName:''},true);
 const name=()=>w.document.querySelector('[name="displayName"]');name().value='Fixture customer';name().dispatchEvent(new w.Event('input',{bubbles:true}));w.A1Drafts.flush();assert.equal(f.rows()[0].kind,'customer');
 w.A1Data.contactVersion=()=>99;f.click('Restore');await settle();assert.equal(name().value,'Fixture customer');
 w.document.querySelector('.rolodex-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await settle();assert.equal(calls[0].version,7);assert.equal(f.rows().length,0);w.close();
});
test('real season-holder editor recovers all seat fields and keeps stale version protection',async()=>{
 const f=ui(),w=f.w;w.document.body.insertAdjacentHTML('beforeend','<section id="seasonTickets"></section>');
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 let writes=[];Object.assign(w.A1Data,{fetchSeasonHolders:async()=>[],saveSeasonHolder:async(id,document,version)=>{writes.push({id,document,version});return {id,document,version:1};}});
 w.showSection=()=>{};w.eval(fs.readFileSync('season-tickets.js','utf8'));await w.A1SeasonTickets.open();
 [...w.document.querySelectorAll('button')].find(b=>b.textContent==='+ Add ticket holder').click();
 for(const [name,value]of Object.entries({holderName:'Fixture holder',phone:'5550100',venue:'Fixture arena',team:'Dolphins',section:'110',row:'A',seats:'1–2',quantity:'2'}))w.document.querySelector('[name="'+name+'"]').value=value;
 w.document.querySelector('[name="holderName"]').dispatchEvent(new w.Event('input',{bubbles:true}));w.A1Drafts.flush();assert.equal(f.rows()[0].version,0);
 w.document.getElementById('seasonHolderDialog').close();f.click('Restore');await settle();assert.equal(w.document.querySelector('[name="seats"]').value,'1–2');
 w.document.getElementById('seasonHolderForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await settle();assert.equal(writes[0].version,0);assert.equal(writes[0].document.section,'110');assert.equal(f.rows().length,0);w.close();
});
function connectCloud(f,db,{fail,delay}={}){
 const w=f.w;w.A1Data.loadDrafts=async()=>[...db.values()].filter(r=>r.user_id===w.A1Data.account()?.id).map(r=>structuredClone(r));
 w.A1Data.saveDraft=async row=>{
  if(delay)await delay;if(fail?.())throw Error('offline');
  const old=db.get(row.id),same=old&&JSON.stringify(old.payload)===JSON.stringify(row.data)&&old.base_version===row.version&&old.deleted===!!row.deleted;
  if(old&&(old.deleted&&!row.deleted||!same&&old.revision!==(row.cloudRevision||0))){const e=Error('changed');e.conflict=true;throw e;}
  if(same)return structuredClone(old);
  const record={id:row.id,user_id:row.owner,kind:row.kind,section:row.section,label:row.deleted?'Closed draft':row.label,payload:row.deleted?{}:structuredClone(row.data),base_version:row.version,revision:(old?.revision||0)+1,deleted:!!row.deleted,updated_at:new Date().toISOString()};db.set(row.id,record);return structuredClone(record);
 };
}
test('database-saved drafts can be loaded and restored on another device with the original base version',async()=>{
 const db=new Map(),a=ui(),b=ui();connectCloud(a,db);connectCloud(b,db);
 a.bind('existing-invoice',7);a.input.value='Anywhere draft';a.w.A1Drafts.flush();await a.w.A1Drafts.sync();assert.match(a.w.document.querySelector('[role="status"]').textContent,/saved to database/);
 await b.w.A1Drafts.refresh(true);assert.match(b.w.document.getElementById('draftRecovery').textContent,/Anywhere draft/);b.click('Restore');await settle();assert.equal(b.input.value,'Anywhere draft');assert.equal(b.restored().version,7);
 await b.w.A1Drafts.sync();assert.equal([...db.values()].filter(r=>!r.deleted).length,2);assert.notEqual(a.rows()[0].id,b.rows().find(r=>!r.synced)?.id);a.w.close();b.w.close();
});
test('offline changes stay local and retry to the database when connectivity returns',async()=>{
 const f=ui(),db=new Map();let offline=true;connectCloud(f,db,{fail:()=>offline});f.bind();f.input.value='Offline work';f.w.A1Drafts.flush();await f.w.A1Drafts.sync();assert.equal(db.size,0);assert.equal(f.rows()[0].synced,false);offline=false;await f.w.A1Drafts.refresh(true);assert.equal([...db.values()][0].payload.value,'Offline work');assert.equal(f.rows()[0].synced,true);f.w.close();
});
test('delayed database replies retain newer local edits and closed drafts do not reappear',async()=>{
 const f=ui(),db=new Map();let release;const delay=new Promise(r=>release=r);connectCloud(f,db,{delay});f.bind();f.input.value='Old snapshot';f.w.A1Drafts.flush();const pending=f.w.A1Drafts.sync();f.input.value='New snapshot';f.w.A1Drafts.flush();release();await pending;assert.equal(f.rows()[0].data.value,'New snapshot');assert.equal(f.rows()[0].synced,false);await f.w.A1Drafts.sync();assert.equal([...db.values()][0].payload.value,'New snapshot');
 f.click('Discard');await f.w.A1Drafts.sync();assert.equal([...db.values()][0].deleted,true);assert.doesNotMatch(f.w.document.getElementById('draftRecovery').textContent,/New snapshot/);
 f.input.value='After discard';f.w.A1Drafts.flush();await f.w.A1Drafts.sync();assert.equal([...db.values()].filter(r=>!r.deleted).length,1);f.w.close();
});
test('cross-device conflicts fork pending edits instead of overwriting the newer database draft',async()=>{
 const f=ui(),db=new Map();connectCloud(f,db);f.bind();f.input.value='Original';f.w.A1Drafts.flush();await f.w.A1Drafts.sync();const old=f.rows()[0];db.get(old.id).payload.value='Other device';db.get(old.id).revision++;
 f.input.value='Local edit';f.w.A1Drafts.flush();await f.w.A1Drafts.sync();await f.w.A1Drafts.sync();assert.equal(db.get(old.id).payload.value,'Other device');assert.equal([...db.values()].some(r=>r.payload.value==='Local edit'),true);f.w.close();
});
test('a database reply arriving after account change cannot reveal or write its data into the new account UI',async()=>{
 const f=ui(),db=new Map();let release;const delay=new Promise(r=>release=r);connectCloud(f,db,{delay});f.bind();f.input.value='JV only';f.w.A1Drafts.flush();const request=f.w.A1Drafts.sync();f.owner(null);f.w.dispatchEvent(new f.w.Event('a1-signed-out'));f.owner('jaw');f.w.A1Drafts.render();release();await request;assert.doesNotMatch(f.w.document.getElementById('draftRecovery').textContent,/JV only/);f.w.close();
});
test('saving a restored copy cannot close a source draft that another device changed',async()=>{
 const db=new Map(),a=ui(),b=ui();connectCloud(a,db);connectCloud(b,db);a.bind();a.input.value='Original';a.w.A1Drafts.flush();await a.w.A1Drafts.sync();const sourceId=a.rows()[0].id;
 await b.w.A1Drafts.refresh(true);b.click('Restore');await settle();await b.w.A1Drafts.sync();db.get(sourceId).payload.value='Newer elsewhere';db.get(sourceId).revision++;
 const token=b.w.A1Drafts.ticket('invoice');b.w.A1Drafts.saved(token);await b.w.A1Drafts.sync();assert.equal(db.get(sourceId).deleted,false);assert.equal(db.get(sourceId).payload.value,'Newer elsewhere');a.w.close();b.w.close();
});
test('successfully saving a restored draft closes both its working copy and unchanged database source',async()=>{
 const db=new Map(),a=ui(),b=ui();connectCloud(a,db);connectCloud(b,db);a.bind();a.input.value='Ready';a.w.A1Drafts.flush();await a.w.A1Drafts.sync();
 await b.w.A1Drafts.refresh(true);b.click('Restore');await settle();await b.w.A1Drafts.sync();const token=b.w.A1Drafts.ticket('invoice');b.w.A1Drafts.saved(token);await b.w.A1Drafts.sync();assert.equal([...db.values()].filter(r=>!r.deleted).length,0);a.w.close();b.w.close();
});
test('Invoices & POs shows a dedicated Drafts view with a useful empty state and only invoice/PO copies',async()=>{
 const f=ui(),w=f.w;w.document.body.insertAdjacentHTML('beforeend','<button id="invoiceDraftsButton">Drafts</button><div id="invoiceDraftsList"></div>');w.A1Drafts.render();assert.match(w.document.getElementById('invoiceDraftsList').textContent,/No invoice or PO drafts/);assert.equal(w.document.getElementById('invoiceDraftsButton').textContent,'Drafts (0)');
 f.bind();f.input.value='Invoice for review';w.A1Drafts.flush();const row=f.rows()[0],letter={...row,id:w.crypto.randomUUID(),kind:'letter',section:'formLetter',label:'Form letter only'};w.A1Drafts.register('letter',()=>{});w.localStorage.setItem('a1vip-draft-v1:jv:'+letter.id,JSON.stringify(letter));w.A1Drafts.render();
 const panel=w.document.getElementById('invoiceDraftsList');assert.match(panel.textContent,/Invoice for review/);assert.doesNotMatch(panel.textContent,/Form letter only/);assert.equal(w.document.getElementById('invoiceDraftsButton').textContent,'Drafts (1)');panel.querySelector('button').click();await settle();assert.equal(f.restored().data.value,'Invoice for review');w.close();
});
test('document draft binding waits for an initialized stable document ID',()=>{
 const f=ui(),w=f.w,html=fs.readFileSync('index.html','utf8');let calls=0;
 w.A1Drafts.bind=()=>calls++;Object.assign(w,{currentInvoiceId:null,currentLetterId:null,currentItineraryId:null});
 const script=html.slice(html.indexOf('    function bindDocumentDraft(kind){'),html.indexOf("    for(const kind of ['invoice','letter','itinerary'])window.A1Drafts"));w.eval(script);for(const kind of ['invoice','letter','itinerary'])w.bindDocumentDraft(kind);assert.equal(calls,0);f.w.close();
});
test('delayed dashboard link initialization cannot reset an invoice that is already being edited',async()=>{
 const f=ui(),w=f.w,html=fs.readFileSync('index.html','utf8');let finish,resets=0;const remote=new Promise(resolve=>finish=resolve);
 Object.assign(w,{authReady:Promise.resolve(),seedDOM(){},loadState:()=>({}),fetchRemoteConfig:()=>remote,fingerprint:async()=>'',receivedLayout:()=>({}),saveState(){},applyState(){},setThemeColor(){},setInterval(){},refreshFromRemoteIfChanged(){},bindInvoiceFieldListeners(){},bindLetterFieldListeners(){},bindItineraryFieldListeners(){},refreshInvoiceDatalists(){},startNewInvoice(){resets++;f.input.value='';},startNewLetter(){resets++;},startNewItinerary(){resets++;},openInvoiceMode(){}});w.A1Data.isAdmin=()=>false;
 const script=html.slice(html.indexOf('    async function init(){'),html.indexOf('    async function syncRemote('));w.eval(script);const pending=w.init();await settle();f.input.value='Work entered while links load';finish({});await pending;assert.equal(f.input.value,'Work entered while links load');assert.equal(resets,0);w.close();
});
