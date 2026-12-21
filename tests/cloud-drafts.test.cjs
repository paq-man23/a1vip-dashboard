const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const script=fs.readFileSync('a1-cloud-invoice-drafts.js','utf8');
async function settle(){await new Promise(r=>setImmediate(r));}
function fixture(){
 const dom=new JSDOM('<span id="cloudDraftStatus"></span><div id="panel"></div>',{url:'https://dashboard.invalid',runScripts:'outside-only'}),w=dom.window;
 let now=1000000,owner='jv',rows=[],reply,restored;const calls=[];
 w.Date.now=()=>now;w.setInterval=()=>{};w.confirm=()=>true;
 w.A1Data={authenticated:()=>!!owner,account:()=>({id:owner}),canAccess:()=>true,isAdmin:()=>true,cloudDraftAction:async(action,input)=>{calls.push({action,input});if(reply)return reply(action,input);return action==='list'?{ok:true,enabled:true,rows:[]}:{ok:true,revision:1,updatedAt:new Date(now).toISOString()};}};
 w.A1Drafts={rows:()=>rows,flush(){},render(){},current:()=>rows[0],restoreRow:async row=>restored=row};w.eval(script);
 const row={schema:1,owner:'jv',id:'12345678-0000-0000-0000-000000000000',kind:'invoice',section:'invoices',label:'Draft',version:null,updatedAt:now-600000,firstChangedAt:now-600000,data:{document:{id:'inv-test',type:'invoice-ticket',notes:'started'},raw:[]}};
 rows.push(row);
 return {w,dom,row,calls,now:v=>now=v,owner:v=>owner=v,reply:f=>reply=f,restored:()=>restored,init:()=>w.A1CloudDrafts.refresh(),writes:()=>calls.filter(c=>c.action==='put')};
}
test('first ten-minute-old draft is uploaded once, clean drafts and edits before ten minutes do not write',async()=>{
 const f=fixture();await f.init();await f.w.A1CloudDrafts.tick();assert.equal(f.writes().length,1);assert.equal(f.writes()[0].input.baseVersion,null);
 await f.w.A1CloudDrafts.tick();f.row.data.document.notes='changed';f.now(1599999);await f.w.A1CloudDrafts.tick();assert.equal(f.writes().length,1);
 f.now(1600000);await f.w.A1CloudDrafts.tick();assert.equal(f.writes().length,2);assert.equal(f.writes()[1].input.revision,1);f.w.close();
});
test('first database write waits ten minutes and only one request can be in flight',async()=>{
 const f=fixture();f.row.updatedAt=999999;f.row.firstChangedAt=999999;await f.init();await f.w.A1CloudDrafts.tick();assert.equal(f.writes().length,0);f.now(1600000);
 let resolve;f.reply(()=>new Promise(r=>resolve=r));const pending=f.w.A1CloudDrafts.tick();await settle();await f.w.A1CloudDrafts.tick();assert.equal(f.writes().length,1);resolve({ok:true,revision:1,updatedAt:new Date().toISOString()});await pending;f.w.close();
});
test('transport failures trip a persistent circuit breaker with no automatic retries',async()=>{
 const f=fixture();await f.init();f.reply(()=>{throw Error('network');});await f.w.A1CloudDrafts.tick();f.now(9999999);await f.w.A1CloudDrafts.tick();assert.equal(f.writes().length,1);assert.match(f.w.document.body.textContent,/one failed request/);assert.equal(JSON.parse(f.w.localStorage.getItem('a1vip-cloud-draft-v1:jv:'+f.row.id)).blocked,true);f.w.close();
});
test('conflicts, throttles and paused responses stop automatic writes',async()=>{
 for(const code of ['conflict','rate_limited','busy','too_soon','paused']){const f=fixture();await f.init();f.reply(()=>({ok:false,code}));await f.w.A1CloudDrafts.tick();f.now(9999999);await f.w.A1CloudDrafts.tick();assert.equal(f.writes().length,1,code);assert.match(f.w.document.body.textContent,/Unfinished work kept/);f.w.close();}
});
test('Save Draft Now first checks unknown outcomes and recognizes already saved content',async()=>{
 const f=fixture();await f.init();f.reply(()=>{throw Error('lost response');});await f.w.A1CloudDrafts.tick();
 f.reply(action=>action==='get'?{ok:true,row:{state:'active',revision:4,payload:f.row.data}}:{ok:true});await f.w.A1CloudDrafts.saveNow();assert.equal(f.writes().length,1);assert.equal(f.w.A1CloudDrafts.revision(f.row.id),4);f.w.close();
});
test('manual saving detects a newer device revision without overwriting it',async()=>{
 const f=fixture();await f.init();f.reply(()=>({ok:true,row:{state:'active',revision:9,payload:{document:{notes:'newer'}}}}));await f.w.A1CloudDrafts.saveNow();assert.equal(f.writes().length,0);assert.match(f.w.document.body.textContent,/Another device/);f.w.close();
});
test('manual save writes changed data before ten minutes and preserves base version',async()=>{
 const f=fixture();f.row.version=7;await f.init();await f.w.A1CloudDrafts.tick();f.row.data.document.notes='manual change';f.reply(action=>action==='get'?{ok:true,row:{state:'active',revision:1,payload:{document:{notes:'prior'}}}}:{ok:true,revision:2,updatedAt:new Date().toISOString()});await f.w.A1CloudDrafts.saveNow();assert.equal(f.writes().length,2);assert.equal(f.writes()[1].input.manual,true);assert.equal(f.writes()[1].input.baseVersion,7);f.w.close();
});
test('another device restores cloud raw fields, base version and revision without polling',async()=>{
 const f=fixture();const data={document:{id:'inv-cross-device',type:'po-ticket'},raw:[{id:'amount',value:'12.'}]};
 f.reply(action=>action==='list'?{ok:true,enabled:true,rows:[{id:f.row.id,type:'po-ticket',label:'DRAFT-12345678',updatedAt:new Date().toISOString()}]}:{ok:true,row:{state:'active',revision:8,baseVersion:5,payload:data,updatedAt:new Date().toISOString()}});
 await f.init();f.w.A1CloudDrafts.render(f.w.document.getElementById('panel'));[...f.w.document.querySelectorAll('button')].find(b=>b.textContent==='Restore database draft').click();await settle();assert.deepEqual(JSON.parse(JSON.stringify(f.restored().data)),data);assert.equal(f.restored().version,5);assert.equal(f.w.A1CloudDrafts.revision(f.row.id),8);assert.equal(f.calls.length,2);f.w.close();
});
test('finalizing and closed drafts prevent background uploads; logout clears private listing',async()=>{
 const f=fixture();await f.init();assert.equal(f.w.A1CloudDrafts.beginSave(),true);await f.w.A1CloudDrafts.tick();assert.equal(f.writes().length,0);f.w.A1CloudDrafts.endSave();f.w.A1CloudDrafts.closed(f.row.id);await f.w.A1CloudDrafts.tick();assert.equal(f.writes().length,0);f.owner(null);f.w.dispatchEvent(new f.w.Event('a1-signed-out'));assert.match(f.w.document.body.textContent,/Sign in/);f.w.close();
});
test('draft transport bypasses SDK retry policy and final save uses atomic draft RPC',()=>{
 const data=fs.readFileSync('a1-data.js','utf8'),fn=data.slice(data.indexOf('async function cloudDraftAction'),data.indexOf('async function save(document'));
 assert.equal((fn.match(/await fetch\(/g)||[]).length,1);assert.doesNotMatch(fn,/\.rpc\(|setInterval|retry|while\s*\(/);assert.match(fn,/controller\.abort\(\)/);assert.match(data,/cloudDraftAction\('finalize'/);assert.match(fs.readFileSync('index.html','utf8'),/A1Data.save\(invoice,presets,currentInvoiceVersion,draftTicket\)/);
});
test('latest draft recovery selects the correct workspace and newest saved copy',async()=>{
 const f=fixture();f.row.data.document.type='invoice-ticket';f.row.updatedAt=999999;
 const cloudPO={id:'22345678-0000-0000-0000-000000000000',type:'po-ticket',updatedAt:new Date(1000000).toISOString(),revision:1};
 const cloudInvoice={id:'32345678-0000-0000-0000-000000000000',type:'invoice-ticket',updatedAt:new Date(700000).toISOString(),revision:1};
 f.reply((action,input)=>action==='list'?{ok:true,enabled:true,rows:[cloudPO,cloudInvoice]}:{ok:true,row:{state:'active',revision:1,baseVersion:2,payload:{document:{type:'po-ticket',id:'inv-po'}},updatedAt:cloudPO.updatedAt}});
 await f.w.A1CloudDrafts.recoverLatest('invoice');assert.equal(f.restored().id,f.row.id);assert.equal(f.calls.filter(x=>x.action==='get').length,0);
 await f.w.A1CloudDrafts.recoverLatest('purchase');assert.equal(f.restored().id,cloudPO.id);assert.equal(f.calls.filter(x=>x.action==='get')[0].input.id,cloudPO.id);f.w.close();
});
test('cloud metadata contains no raw financial document contents',async()=>{
 const f=fixture();await f.init();await f.w.A1CloudDrafts.tick();
 assert.equal(f.writes().length,1);assert.doesNotMatch(f.w.localStorage.getItem('a1vip-cloud-draft-v1:jv:'+f.row.id),/started|invoice-ticket|inv-test/);f.w.close();
});
