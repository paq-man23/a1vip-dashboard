const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const html=fs.readFileSync('index.html','utf8');
function fixture(){
 const dom=new JSDOM(html,{url:'https://dashboard.invalid',runScripts:'outside-only'}),w=dom.window,records=[],writes=[];
 w.A1Data={invoices:()=>records,presets:()=>({}),contacts:()=>[
 {kind:'customer',id:'customer-1',displayName:'Customer Co',company:'Customer Co'},
 {kind:'vendor',id:'vendor-1',displayName:'Vendor Co',company:'Vendor Co'}
 ],version:(kind,id)=>records.some(i=>i.id===id)?1:null,previewDocumentNumber:async type=>type.startsWith('po-')?'3100':'4145',authenticated:()=>true,canAccess:()=>true,contactVersion:()=>1,saveContact:async(...args)=>{writes.push(args);return {kind:args[0],id:args[1],company:'Vendor Co'};}};
 w.confirm=()=>true;w.alert=()=>{};w.showSection=()=>{};w.INVOICE_LOGO='logo.png';
 w.eval(fs.readFileSync('a1-invoice-fields.js','utf8'));w.eval(fs.readFileSync('a1-history.js','utf8'));w.eval(fs.readFileSync('skybox-ui.js','utf8'));
 w.eval(html.slice(html.indexOf('    const INVOICE_STORAGE_KEY'),html.indexOf('    const LETTER_STORAGE_KEY')));
 const el=id=>w.document.getElementById(id),field=(key)=>w.document.querySelector('#invoiceLines [data-line="0"][data-field="'+key+'"]'),input=(element,value)=>{element.value=value;element.dispatchEvent(new w.Event('input',{bubbles:true}));};
 return {w,dom,records,writes,el,field,input};
}
test('workspaces filter history and prevent mixed document/contact types; PO preview uses vendor wording',()=>{
 const f=fixture(),{w,el,records}=f;
 records.push({...w.invoiceBase('invoice-ticket'),id:'i1',number:'4145',clientCompany:'Customer Co'}, {...w.invoiceBase('po-ticket'),id:'p1',number:'3100',clientCompany:'Vendor Co'});
 w.startNewInvoice('invoice-ticket');w.openInvoiceMode('history');assert.match(el('invoiceHistoryList').textContent,/4145/);assert.doesNotMatch(el('invoiceHistoryList').textContent,/3100/);
 w.switchDocumentWorkspace('purchase');assert.match(el('invoiceHistoryList').textContent,/3100/);assert.doesNotMatch(el('invoiceHistoryList').textContent,/4145/);
 w.openWorkspaceEditor();assert.equal(el('invType').value,'po-ticket');assert.equal(el('sharedContactPicker').dataset.contactKind,'vendor');assert.deepEqual([...el('sharedContactPicker').options].map(o=>o.value),['','vendor:vendor-1']);
 assert.equal(el('documentContactSave').textContent,'Save purchase order details to vendor');assert.match(el('invoicePreview').textContent,/Vendor:/);assert.match(el('invoicePreview').textContent,/Purchase Order Total:/);
 el('sharedContactPicker').value='vendor:vendor-1';w.A1SkyboxUI.choose();assert.equal(w.collectInvoiceFromForm().vendorId,'vendor-1');assert.equal(w.collectInvoiceFromForm().contactKind,'vendor');
 f.dom.window.close();
});
test('manual dates accept US and ISO formats and reject invalid years or impossible dates; hotel override survives date edits and reopening',()=>{
 const f=fixture(),{w,field,input}=f;w.startNewInvoice('po-travel');assert.equal(w.parseDocumentDate('12/21/2026'),'2026-12-21');assert.equal(w.parseDocumentDate('2026-12-21'),'2026-12-21');assert.equal(w.parseDocumentDate('12/21/002'),null);assert.equal(w.parseDocumentDate('02/30/2026'),null);assert.equal(w.parseDocumentDate('02/29/2028'),'2028-02-29');
 field('lineType').value='Hotel';field('lineType').dispatchEvent(new w.Event('change',{bubbles:true}));
 input(field('lineDate'),'12/21/2026');input(field('checkOutDate'),'12/24/2026');assert.equal(field('qty').value,'3');
 input(field('qty'),'5');input(field('rooms'),'2');input(field('unitCost'),'100');input(field('checkOutDate'),'12/25/2026');
 let doc=w.collectInvoiceFromForm();assert.equal(doc.lines[0].qty,5);assert.equal(doc.lines[0].qtyOverride,true);assert.equal(w.invoiceSubtotal(doc),1000);
 w.setInvoiceToForm(doc);assert.equal(field('qty').value,'5');w.resetHotelNights(0);assert.equal(field('qty').value,'4');assert.equal(w.invoiceSubtotal(w.collectInvoiceFromForm()),800);
 input(field('lineDate'),'12/21/002');assert.equal(w.validateDocumentFields(),false);f.dom.window.close();
});
test('a saved converted invoice exposes PO links in both editors without adding source details to PDF',()=>{
 const f=fixture(),{w,el,records}=f;
 const po={...w.invoiceBase('po-ticket'),id:'po-saved',number:'3100',autoNumber:false,lines:[{lineType:'Tickets',qty:2,unitCost:100}]};records.push(po);
 const inv={...w.A1InvoiceFields.invoiceFromPurchaseOrder(po,w.invoiceBase('invoice-ticket'),30),id:'invoice-saved',number:'4145',autoNumber:false};records.push(inv);
 w.setInvoiceToForm(po);assert.match(el('documentRelationships').textContent,/Related Invoice #4145/);el('documentRelationships').querySelector('button').click();assert.equal(el('invType').value,'invoice-ticket');assert.match(el('documentRelationships').textContent,/Related Purchase Order #3100/);assert.doesNotMatch(el('invoicePreview').textContent,/3100/);assert.equal(inv.lines[0].unitCost,130);f.dom.window.close();
});
