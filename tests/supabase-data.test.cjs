const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function harness({ draftFetch, locationPending, usernameEmail, invoiceRows, member = true, admin = true, failSave = false, recoverySession = false, initialMarker = null, documentRows = [], contactRows = [], conflictRows = [], importResults = [], beforeRead = async()=>{}, allowedSections = null, seasonRows = [] } = {}) {
  let callback, savedArgs, loginArgs, resetArgs, updateArgs;
  const calls = [], filters = [], reads = [], pages=[],functionCalls=[];
  const rows = invoiceRows || [{ id: 'inv-one', version: 3, document: { id: 'inv-one', number: '4100', clientCompany: 'A1' } }];
  const client = {
    functions: {invoke:async(name,args)=>{functionCalls.push({name,args});if(name==='a1-login-location')return locationPending||{data:{ok:true}};calls.push({name,args});return usernameEmail?{data:{session:{access_token:'test-access',refresh_token:'test-refresh'}}}:{error:{message:'Invalid username or password.'}};}},
    auth: {
      onAuthStateChange: fn => { callback = fn; },
      setSession:async()=>({data:{user:{id:'staff',email:usernameEmail}}}),
      resetPasswordForEmail: async (email, options) => { resetArgs = { email, options }; return {}; },
      updateUser: async args => { updateArgs = args; return {}; },
      getSession: async () => { if (recoverySession) callback('PASSWORD_RECOVERY', { user: { id: 'staff' } }); return { data: { session: {access_token:'synthetic-draft-token'} } }; },
      getUser: async () => ({ data: { user: { id: 'staff', email: 'staff@example.com' } } }),
      signInWithPassword: async args => { loginArgs = args; return { data: { user: { id: 'staff', email: args.email } } }; },
      signOut: async () => { callback('SIGNED_OUT'); return {}; }
    },
    from: table => {
      reads.push(table); const where={};let after=null;
      const query = { select() { if (this.deleting) return Promise.resolve({ data: [{id:'deleted'}] }); return this; }, delete() { this.deleting = true; return this; }, eq(key, value) { filters.push([key,value]); where[key]=value; return this; }, order() { return this; }, gt(key,value){after={key,value};return this;},
        maybeSingle: async () => ({ data: table==='a1_account_profiles' ? {allowed_sections:allowedSections} : member ? { user_id: 'staff',is_admin:admin } : null }),
        range: async (start,end) => { pages.push({table,start,end,after});await beforeRead(table);let data=['a1_invoices','a1_invoice_history'].includes(table) ? rows : table === 'a1_season_ticket_holders' ? seasonRows : table === 'a1_contacts' ? contactRows.filter(row=>!where.kind||row.document.kind===where.kind) : table === 'a1_documents' ? documentRows.filter(row=>!where.kind||row.kind===where.kind) : table === 'a1_import_conflicts' ? conflictRows : [];if(after)data=data.filter(row=>(row[after.key]||row.document?.[after.key])>after.value);return {data:data.slice(start,end+1)}; } };
      return query;
    },
    rpc: async (name, args) => {
      savedArgs = args; calls.push({ name, args });
      if(name==='a1_list_accounts')return {data:[{id:'staff',email:'staff@example.com',enabled:true},{id:'disabled-staff',email:'disabled@example.com',enabled:false}]};
      if(name==='a1_activity_session')return {data:new Date().toISOString()};
      if(name==='a1_save_button_layout'&&!failSave)return {data:{state:args.p_state,version:args.p_expected_version+1}};
      if(name==='a1_save_contact'&&!failSave){const original=contactRows.find(row=>row.document.kind===args.p_kind&&row.document.id===args.p_id)?.document||{};return {data:{document:{...original,...args.p_patch,kind:args.p_kind,id:args.p_id},version:4}};}
      if(name==='a1_save_dashboard_invoice'&&!failSave)return {data:{id:args.p_document.id,document:{...args.p_document,number:'4101',autoNumber:false,numberAssignedByDB:true,origin:'a1'},version:1}};
      if (name === 'a1_import_skybox_batch') return {data:args.p_items.map(() => ({outcome:'imported'}))};
      if (name === 'a1_import_document') { const result = importResults.shift(); return result?.error ? { error: { message: result.error } } : { data: result || { outcome: 'imported' } }; }
      return failSave ? { error: { message: 'stale edit' } } : { data: { id: args.p_document.id, document: args.p_document, version: 4 } };
    }
  };
  const storage = new Map();
  const session = new Map();
  if (initialMarker) session.set('a1vip-password-recovery', initialMarker);
  const window = { A1_SUPABASE_CONFIG: { url: 'https://test.supabase.co', publishableKey: 'public', adminAliases: { JAW: 'jaw@a1eei.com', JV: 'vollario@mac.com' }, passwordResetRedirect: 'https://a1dash.a1eei.com/reset-password.html' },
    supabase: { createClient: () => client }, dispatchEvent() {} };
  vm.runInNewContext(fs.readFileSync('a1-data.js','utf8'), { window, AbortController, setTimeout, clearTimeout, fetch:draftFetch, Event: class { constructor(type) { this.type = type; } }, sessionStorage: { getItem: key => session.get(key), setItem: (key, value) => session.set(key, value), removeItem: key => session.delete(key) }, localStorage: { getItem: key => storage.get(key) } });
  return { data: window.A1Data, storage, args: () => savedArgs, loginArgs: () => loginArgs, resetArgs: () => resetArgs, updateArgs: () => updateArgs, authEvent: (event, value) => callback(event, value), calls, filters, reads, pages, functionCalls, session, window };
}
test('approved staff restore invoice history; callers cannot mutate the cache', async () => {
  const { data } = harness(); await data.restore(); if(data.authenticated())await data.refresh();
  assert.equal(data.authenticated(), true);
  const invoice = data.invoices()[0]; invoice.number = 'bad';
  assert.equal(data.invoices()[0].number, '4100');
});
test('unapproved accounts cannot read or save invoices', async () => {
  const { data } = harness({ member: false });
  await assert.rejects(data.login('other@example.com','password'), /not been approved/);
  assert.equal(data.authenticated(), false);
  await assert.rejects(data.save({ id: 'inv-new' }), /Sign in/);
});
test('failed cloud save preserves history and sends the expected version', async () => {
  const { data, args } = harness({ failSave: true }); await data.restore(); if(data.authenticated())await data.refresh();
  await assert.rejects(data.save({ id: 'inv-one', number: '4200' }), /stale edit/);
  assert.equal(args().p_expected_version, 3);
  assert.equal(data.invoices()[0].number, '4100');
});
test('new save updates in-memory history only after cloud success', async () => {
  const { data, args } = harness(); await data.restore(); if(data.authenticated())await data.refresh();
  await data.save({ id: 'inv-new', number: '4101' });
  assert.equal(args().p_expected_version, null);
  assert.equal(data.invoices()[0].number, '4101');
});
test('sign out drops loaded invoices and blocks subsequent saves', async () => {
  const { data } = harness(); await data.restore(); if(data.authenticated())await data.refresh(); await data.logout();
  assert.equal(data.invoices().length, 0);
  await assert.rejects(data.save({ id: 'inv-new' }), /Sign in/);
});
test('legacy import reports conflicts and preserves the original browser backup', async () => {
  const { data, storage, calls } = harness({ importResults: [{outcome:'conflict'}, {outcome:'imported'}] }); await data.restore(); if(data.authenticated())await data.refresh();
  const legacy = JSON.stringify([{ id: 'inv-one', number: 'OLD' }, { id: 'inv-new', number: '4101' }]);
  storage.set('a1vip-invoices-v1', legacy);
  const summary = await data.migrateLegacy();
  assert.equal(summary.imported, 1); assert.equal(summary.conflicts, 1);
  assert.equal(calls.filter(call => call.name === 'a1_import_document').length, 2);
  assert.equal(storage.get('a1vip-invoices-v1'), legacy);
});
test('missing configuration fails closed', async () => {
  const window = { A1_SUPABASE_CONFIG: {} };
  vm.runInNewContext(fs.readFileSync('a1-data.js','utf8'), { window });
  await assert.rejects(window.A1Data.restore(), /not configured/);
  assert.equal(window.A1Data.authenticated(), false);
});

test('JAW stays the visible username and resolves to the configured Auth account', async () => {
  const { data, loginArgs } = harness();
  await data.login('JAW', 'password');
  assert.equal(loginArgs().email, 'jaw@a1eei.com');
  assert.equal(data.authenticated(), true);
});
test('an unconfigured JAW account cannot bypass authentication', async () => {
  const { data, window } = harness();
  window.A1_SUPABASE_CONFIG.adminAliases.JAW = '';
  await assert.rejects(data.login('JAW', 'password'), /still needs to be configured/);
  assert.equal(data.authenticated(), false);
});

test('forgot-password resolves JAW and uses the configured recovery page', async () => {
  const { data, resetArgs } = harness();
  await data.requestPasswordReset('JAW');
  assert.equal(resetArgs().email, 'jaw@a1eei.com');
  assert.equal(resetArgs().options.redirectTo, 'https://a1dash.a1eei.com/reset-password.html');
});
test('signed-in reset requests use the current account rather than caller input', async () => {
  const { data, resetArgs } = harness(); await data.restore(); if(data.authenticated())await data.refresh();
  await data.requestPasswordReset('someone-else@example.com');
  assert.equal(resetArgs().email, 'staff@example.com');
});
test('password changes reauthenticate and update the password without changing email', async () => {
  const { data, loginArgs, updateArgs } = harness(); await data.restore(); if(data.authenticated())await data.refresh();
  await data.updateAccount('current-password', 'new-password');
  assert.equal(loginArgs().email, 'staff@example.com');
  assert.equal(loginArgs().password, 'current-password');
  assert.equal(updateArgs().password, 'new-password');
  assert.equal(updateArgs().email, undefined);
});

test('JV resolves to its own Auth account, including lowercase input', async () => {
  const { data, loginArgs } = harness();
  await data.login('jv', 'password');
  assert.equal(loginArgs().email, 'vollario@mac.com');
});
test('unknown usernames cannot authenticate through an admin alias', async () => {
  const { data } = harness();
  await assert.rejects(data.login('other-admin', 'password'), /Invalid username/);
  assert.equal(data.authenticated(), false);
});

test('an emailed recovery session does not restore ordinary dashboard access', async () => {
  const { data } = harness({ recoverySession: true });
  assert.equal(await data.restore(), false);
  assert.equal(data.recovering(), true);
  assert.equal(data.authenticated(), false);
  assert.equal(data.invoices().length, 0);
  await assert.rejects(data.save({ id: 'inv-new' }), /Sign in/);
  await assert.rejects(data.refresh(), /Choose your new password/);
});
test('recovery arriving in an already signed-in page clears invoice access', async () => {
  const { data, authEvent } = harness(); await data.restore(); if(data.authenticated())await data.refresh();
  authEvent('PASSWORD_RECOVERY', { user: { id: 'staff' } });
  assert.equal(data.authenticated(), false);
  assert.equal(data.invoices().length, 0);
});
test('reloading a pending recovery stays in password reset mode', async () => {
  const { data } = harness({ initialMarker: 'staff' });
  assert.equal(await data.restore(), false);
  assert.equal(data.recovering(), true);
});
test('the new password is submitted and recovery is cleared after success', async () => {
  const { data, updateArgs, session } = harness({ recoverySession: true }); await data.restore(); if(data.authenticated())await data.refresh();
  await data.finishPasswordReset('replacement-password');
  assert.equal(updateArgs().password, 'replacement-password');
  assert.equal(data.recovering(), false);
  assert.equal(data.authenticated(), false);
  assert.equal(session.has('a1vip-password-recovery'), false);
});
test('ordinary sessions cannot invoke recovery password updates', async () => {
  const { data } = harness(); await data.restore(); if(data.authenticated())await data.refresh();
  await assert.rejects(data.finishPasswordReset('replacement-password'), /valid password reset link/);
});

test('letters and complete travel itineraries are loaded from the shared database', async () => {
  const trip = { id: 'itin-trip', hotelReservations:[{roomNumber:'123'}], rentalCars:[{company:'Example'}], flightDetails:[{flightNumber:'123'}] };
  const { data } = harness({ documentRows:[{kind:'letter',id:'letter-one',version:2,document:{id:'letter-one',body:'Saved letter'}},{kind:'itinerary',id:'itin-trip',version:3,document:trip}] });
  await data.restore(); if(data.authenticated())await data.refresh();
  assert.equal(data.documents('letter')[0].body, 'Saved letter');
  assert.equal(data.documents('itinerary')[0].hotelReservations[0].roomNumber, '123');
  const copy = data.documents('itinerary'); copy[0].flightDetails[0].flightNumber = 'changed';
  assert.equal(data.documents('itinerary')[0].flightDetails[0].flightNumber, '123');
});
test('saving a shared letter uses its loaded version and a failed save preserves history', async () => {
  const { data, args } = harness({ failSave:true, documentRows:[{kind:'letter',id:'letter-one',version:2,document:{id:'letter-one',body:'Original'}}] });
  await data.restore(); if(data.authenticated())await data.refresh();
  await assert.rejects(data.saveDocument('letter', {id:'letter-one',body:'Edited'}), /stale edit/);
  assert.equal(args().p_expected_version, 2);
  assert.equal(data.documents('letter')[0].body, 'Original');
});
test('document deletion includes both kind and loaded version', async () => {
  const { data, filters } = harness({ documentRows:[{kind:'itinerary',id:'itin-trip',version:4,document:{id:'itin-trip'}}] });
  await data.restore(); if(data.authenticated())await data.refresh(); await data.removeDocument('itinerary','itin-trip');
  assert.ok(filters.some(([key,value]) => key==='kind' && value==='itinerary'));
  assert.ok(filters.some(([key,value]) => key==='version' && value===4));
  assert.equal(data.documents('itinerary').length, 0);
});
test('combined browser migration imports each category and continues past a failed record', async () => {
  const { data, storage, calls } = harness({ importResults:[{outcome:'imported'},{error:'Invalid record'},{outcome:'skipped'},{outcome:'imported',copied:true}] });
  await data.restore(); if(data.authenticated())await data.refresh();
  storage.set('a1vip-invoices-v1',JSON.stringify([{id:'inv-a',number:'1'},{id:'inv-b',number:'2'}]));
  storage.set('a1vip-form-letters-v1',JSON.stringify([{id:'letter-a',body:'body'}]));
  storage.set('a1vip-itineraries-v1',JSON.stringify([{id:'itin-a',flightDetails:[{flightNumber:'ABC'}]}]));
  const result = await data.migrateAll();
  assert.equal(result.imported, 2); assert.equal(result.skipped, 1); assert.equal(result.copied, 1); assert.equal(result.errors.length, 1);
  assert.deepEqual(calls.map(call => call.args.p_kind), ['invoice','invoice','letter','itinerary']);
  assert.equal(calls[3].args.p_document.flightDetails[0].flightNumber, 'ABC');
  assert.ok(storage.has('a1vip-itineraries-v1'));
});
test('signout clears shared documents and imported conflicts', async () => {
  const { data } = harness({ documentRows:[{kind:'letter',id:'letter-a',version:1,document:{id:'letter-a'}}], conflictRows:[{kind:'invoice',source_hash:'abc',document:{id:'inv-a'}}] });
  await data.restore(); if(data.authenticated())await data.refresh(); await data.logout();
  assert.equal(data.documents('letter').length,0); assert.equal(data.conflicts().length,0);
});
test('an editor keeps its original version even after history refreshes to a newer version', async () => {
  const { data, args } = harness({ documentRows:[{kind:'letter',id:'letter-a',version:5,document:{id:'letter-a',body:'New cloud version'}}] });
  await data.restore(); if(data.authenticated())await data.refresh();
  await data.saveDocument('letter',{id:'letter-a',body:'Earlier draft'},2);
  assert.equal(args().p_expected_version,2);
});
test('an explicit new-draft version does not turn into a cloud update', async () => {
  const { data, args } = harness(); await data.restore(); if(data.authenticated())await data.refresh();
  await data.save({id:'inv-one',number:'4200'}, {}, null);
  assert.equal(args().p_expected_version,null);
});

test('shared imported contacts are copied and cleared on signout', async () => {
  const {data}=harness({contactRows:[{document:{id:'123',kind:'vendor',displayName:'Example'}}]});await data.restore(); if(data.authenticated())await data.refresh();
  const c=data.contacts();assert.equal(c[0].displayName,'Example');c[0].displayName='Altered';assert.equal(data.contacts()[0].displayName,'Example');
  await data.logout();assert.equal(data.contacts().length,0);await assert.rejects(data.importSkybox([]),/Sign in/);
});

test('Skybox imports use batches of 50 and report progress without importing invalid previews', async () => {
 const {data,calls}=harness();await data.restore(); if(data.authenticated())await data.refresh();const items=Array.from({length:51},(_,i)=>({kind:'vendor',sourceId:String(i+1),record:{},document:{},presets:{}}));const progress=[];
 const result=await data.importSkybox(items,(done,total)=>progress.push([done,total]));assert.equal(result.imported,51);assert.deepEqual(progress,[[50,51],[51,51]]);
 assert.deepEqual(calls.filter(c=>c.name==='a1_import_skybox_batch').map(c=>c.args.p_items.length),[50,1]);
 await assert.rejects(data.importSkybox([{error:'bad data'}]),/blocked preview/);
});

test('new dashboard invoices receive their number from the database and return the saved document',async()=>{
 const {data,calls}=harness();await data.restore(); if(data.authenticated())await data.refresh();const saved=await data.save({id:'inv-fresh',autoNumber:true,number:''},{},null);
 assert.equal(calls.at(-1).name,'a1_save_dashboard_invoice');assert.equal(saved.number,'4101');assert.equal(saved.numberAssignedByDB,true);assert.equal(data.invoices()[0].number,'4101');
 await data.save(saved,{},1);assert.equal(calls.at(-1).name,'a1_save_invoice');assert.equal(calls.at(-1).args.p_expected_version,1);
});

test('contact saves send the loaded version and update the shared picker cache only after success',async()=>{
 const {data,args}=harness({contactRows:[{document:{kind:'customer',id:'123',displayName:'Example',phone:'111'},version:2}]});await data.restore(); if(data.authenticated())await data.refresh();assert.equal(data.contactVersion('customer','123'),2);
 await data.saveContact('customer','123',{phone:'222'},2);assert.equal(args().p_expected_version,2);assert.equal(data.contacts()[0].phone,'222');assert.equal(data.contactVersion('customer','123'),4);await data.logout();assert.equal(data.contactVersion('customer','123'),0);
});
test('failed contact saves leave the shared contact unchanged',async()=>{
 const {data}=harness({failSave:true,contactRows:[{document:{kind:'customer',id:'123',displayName:'Example',phone:'111'},version:2}]});await data.restore(); if(data.authenticated())await data.refresh();await assert.rejects(data.saveContact('customer','123',{phone:'222'},2),/stale edit/);assert.equal(data.contacts()[0].phone,'111');assert.equal(data.contactVersion('customer','123'),2);
});

test('header account identity resolves aliases only after staff authentication and clears on signout',async()=>{
 const {data}=harness();assert.equal(data.account(),null);await data.login('JV','test-password');assert.equal(data.account().name,'JV');assert.equal(data.account().email,'vollario@mac.com');await data.logout();assert.equal(data.account(),null);
});

test('admin access comes from the protected staff role, not the JAW/JV display alias',async()=>{
 const {data}=harness({admin:false});await data.login('JV','test');assert.equal(data.account().name,'JV');assert.equal(data.isAdmin(),false);await assert.rejects(data.importSkybox([]),/Administrator access required/);await assert.rejects(data.resolveConflict('hash','id'),/Administrator access required/);assert.equal(data.authenticated(),true);
});


test('shared link saves use an admin session and an explicit cloud version',async()=>{
 const {data,args}=harness();await data.restore(); if(data.authenticated())await data.refresh();const saved=await data.saveButtonLayout({added:{main:[{label:'Example',url:'https://example.invalid'}]},removed:{},cloudVersion:3,pendingMoves:['local only']});assert.equal(args().p_expected_version,3);assert.equal(saved.cloudVersion,4);assert.equal(args().p_state.pendingMoves,undefined);await assert.rejects(data.saveButtonLayout({added:{},removed:{}}),/Refresh links/);await data.logout();await assert.rejects(data.saveButtonLayout({cloudVersion:4}),/Sign in/);
});
test('regular staff cannot save shared links even when using the JV alias',async()=>{
 const {data,calls}=harness({admin:false});await data.login('JV','test');await assert.rejects(data.saveButtonLayout({cloudVersion:1}),/Administrator/);assert.equal(calls.filter(x=>x.name==='a1_save_button_layout').length,0);
});

for (const name of ['user1','user2']) test(name+' username resolves without granting admin privileges', async () => {
 const {data,window,loginArgs,calls}=harness({admin:false,usernameEmail:name+'@changed.example'});
 window.A1_SUPABASE_CONFIG.userAliases={user1:'user1@a1vip.invalid',user2:'user2@a1vip.invalid'};
 await data.login(name,'test-only');
 assert.equal(loginArgs(),undefined);assert.equal(data.account().email,name+'@changed.example');assert.equal(calls[0].args.body.username,name);
 assert.equal(data.authenticated(),true);assert.equal(data.isAdmin(),false);
 await assert.rejects(data.fetchActivity(),/Administrator access required/);
 await assert.rejects(data.preferenceUsers(),/Administrator access required/);
});

test('admin layout setup includes disabled accounts so they can be prepared before restoring access',async()=>{
 const {data}=harness();await data.restore(); if(data.authenticated())await data.refresh();const users=await data.preferenceUsers();assert.equal(users.length,2);assert.equal(users[1].user_id,'disabled-staff');
});


test('login and session restore read only membership and profile, even when shared records are unavailable', async()=>{
  for(const action of ['restore','login']){
    const {data,reads}=harness({beforeRead:async()=>{throw new Error('Shared records offline');}});
    if(action==='restore')await data.restore();else await data.login('JAW','password');
    assert.equal(data.authenticated(),true);
    assert.deepEqual(reads,['a1_staff','a1_account_profiles']);
    assert.equal(data.invoices().length,0);assert.equal(data.contacts().length,0);
  }
});
test('opening letters fetches letters and editor contacts, without invoices, trips or admin conflicts',async()=>{
  const {data,reads,filters}=harness({documentRows:[{kind:'letter',id:'letter-one',version:2,document:{id:'letter-one'}}]});
  await data.restore();reads.length=0;
  await data.loadSection('formLetter');
  assert.equal(data.documents('letter').length,1);
  assert.equal(reads.includes('a1_invoice_history'),false);assert.equal(reads.includes('a1_import_conflicts'),false);
  assert.equal(filters.some(([key,value])=>key==='kind'&&value==='itinerary'),false);
  const count=reads.length;await data.loadSection('formLetter');assert.equal(reads.length,count);
  await data.loadSection('formLetter',true);assert.ok(reads.length>count);
});
test('contact sections load independently and concurrent openings share one request',async()=>{
  const {data,reads}=harness({contactRows:[{document:{id:'c',kind:'customer'},version:2},{document:{id:'v',kind:'vendor'},version:3}]});
  await data.restore();reads.length=0;
  await Promise.all([data.loadSection('customers'),data.loadSection('customers')]);
  assert.deepEqual(reads,['a1_contacts']);assert.equal(data.contacts().length,1);
  await data.loadSection('vendors');assert.equal(data.contacts().length,2);
});
test('failed section requests are retryable without ending the session',async()=>{
  let fail=true;const {data}=harness({beforeRead:async()=>{if(fail)throw new Error('Offline');}});
  await data.restore();await assert.rejects(data.loadSection('customers'),/Offline/);
  assert.equal(data.authenticated(),true);fail=false;await data.loadSection('customers');
});
test('late section responses after signout cannot repopulate session records',async()=>{
  let release;const gate=new Promise(resolve=>release=resolve);
  const {data}=harness({contactRows:[{document:{kind:'customer',id:'c'},version:1}],beforeRead:()=>gate});
  await data.restore();const pending=data.loadSection('customers');await data.logout();release();
  await assert.rejects(pending,/Session changed/);assert.equal(data.contacts().length,0);
});
test('disabled categories are not fetched for an editor or direct section request',async()=>{
  const {data,reads}=harness({admin:false,allowedSections:['invoices']});
  await data.restore();reads.length=0;await data.loadSection('invoices');
  assert.equal(reads.includes('a1_contacts'),false);
  await assert.rejects(data.loadSection('customers'),/not enabled/);
});

test('invoice pages seek by ID without reprocessing earlier rows or skipping after a deletion',async()=>{
 const invoiceRows=Array.from({length:1001},(_,i)=>{const id='inv-'+String(i).padStart(5,'0');return {id,version:1,document:{id,number:String(i)}};});let count=0;
 const h=harness({invoiceRows,beforeRead:async table=>{if(table==='a1_invoice_history'&&++count===2)invoiceRows.shift();}});await h.data.restore();await h.data.loadSection('invoices');
 assert.equal(h.data.invoices().length,1001);assert.equal(new Set(h.data.invoices().map(r=>r.id)).size,1001);
 const pages=h.pages.filter(p=>p.table==='a1_invoice_history');assert.deepEqual(pages.map(p=>p.start),[0,0,0]);assert.deepEqual(pages.map(p=>p.after?.value),[undefined,'inv-00499','inv-00999']);
});
test('a later invoice-page failure preserves an empty cache and a retry starts from the beginning',async()=>{
 const invoiceRows=Array.from({length:501},(_,i)=>{const id='inv-'+String(i).padStart(5,'0');return {id,version:1,document:{id}};});let count=0;
 const h=harness({invoiceRows,beforeRead:async table=>{if(table==='a1_invoice_history'&&++count===2)throw new Error('temporary failure');}});await h.data.restore();await assert.rejects(h.data.loadSection('invoices'),/temporary failure/);assert.equal(h.data.invoices().length,0);await h.data.loadSection('invoices');assert.equal(h.data.invoices().length,501);
});

test('login location enrichment runs in the background without blocking restoration or passing client IP data',async()=>{
 let finish;const locationPending=new Promise(r=>finish=r);const h=harness({locationPending});await h.data.restore();assert.equal(h.data.authenticated(),true);const request=h.functionCalls.find(c=>c.name==='a1-login-location');assert.deepEqual(JSON.parse(JSON.stringify(request.args.body)),{});finish({data:{ok:true}});
});

test('season-holder data access is lazy, permission-checked, and cannot mutate fetched records',async()=>{
 const row={id:'season-fixture',document:{holderName:'Fixture'},version:1},h=harness({admin:false,allowedSections:['seasonTickets'],seasonRows:[row]});await h.data.restore();assert.equal(h.reads.includes('a1_season_ticket_holders'),false);const rows=await h.data.fetchSeasonHolders();assert.equal(rows[0].document.holderName,'Fixture');rows[0].document.holderName='changed';assert.equal(row.document.holderName,'Fixture');
 const denied=harness({admin:false,allowedSections:['invoices']});await denied.data.restore();await assert.rejects(denied.data.fetchSeasonHolders(),/not enabled/);await assert.rejects(denied.data.saveSeasonHolder('x',{},0),/not enabled/);assert.equal(denied.reads.includes('a1_season_ticket_holders'),false);
});
test('season-holder writes send the exact saved version through the guarded RPC',async()=>{
 const h=harness();await h.data.restore();await h.data.saveSeasonHolder('holder-1',{holderName:'Fixture'},3);const c=h.calls.find(c=>c.name==='a1_save_season_holder');assert.equal(c.args.p_id,'holder-1');assert.equal(c.args.p_expected_version,3);assert.equal(c.args.p_document.holderName,'Fixture');
});

test('cloud draft HTTP failures issue one fetch with no SDK RPC retries',async()=>{
 let requests=0;
 const f=harness({draftFetch:async(url,options)=>{requests++;assert.match(url,/rest\/v1\/rpc\/a1_cloud_invoice_draft$/);assert.equal(options.method,'POST');assert.equal(options.headers.Authorization,'Bearer synthetic-draft-token');return {ok:false,status:503};}});
 await f.data.restore();await assert.rejects(f.data.cloudDraftAction('put',{id:'fixture'}),/local recovery copy/);assert.equal(requests,1);assert.equal(f.calls.filter(c=>c.name==='a1_cloud_invoice_draft').length,0);
});
test('editor save atomically finalizes its draft, updates version and rejects business conflicts once',async()=>{
 let requests=0,conflict=false;const doc={id:'inv-one',number:'4100',type:'invoice-ticket',notes:'final'};
 const f=harness({draftFetch:async(url,options)=>{requests++;const b=JSON.parse(options.body);assert.equal(b.p_action,'finalize');assert.equal(b.p_input.revision,6);assert.equal(b.p_input.baseVersion,3);return {ok:true,json:async()=>conflict?{ok:false,code:'record_conflict'}:{ok:true,saved:{id:doc.id,document:doc,version:4}}};}});
 await f.data.restore();await f.data.refresh();const ticket={kind:'invoice',id:'draft-id',owner:'staff',cloudRevision:6,data:{document:doc,raw:[]}};
 const saved=await f.data.save(doc,{},3,ticket);assert.equal(saved.number,'4100');assert.equal(f.data.version('invoice',doc.id),4);conflict=true;
 await assert.rejects(f.data.save({...doc,notes:'late'}, {},3,ticket),/record_conflict/);assert.equal(requests,2);assert.equal(f.data.invoices()[0].notes,'final');
});
