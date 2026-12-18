/* Reversible dashboard entry pause; does not revoke accounts or erase browser drafts. */
(() => {
  const enabled=()=>window.A1_SUPABASE_CONFIG?.maintenanceEnabled===true;
  function show(event){
    if(!enabled())return;
    event?.stopImmediatePropagation();
    if(window.A1_SUPABASE_CONFIG?.publicLinksEnabled===true&&/\/(?:index\.html)?$/.test(window.location.pathname)&&window.A1PublicLinks){void window.A1PublicLinks.open();return;}
    document.body.classList.add('a1-maintenance');
    const style=document.createElement('style');
    style.textContent='body.a1-maintenance{margin:0;background:#0b1220;color:#f8fafc;font:16px system-ui;min-height:100vh}body.a1-maintenance>:not(#maintenanceScreen){display:none!important}body.a1-maintenance>#maintenanceScreen{visibility:visible!important;display:grid!important;place-items:center;min-height:100vh;box-sizing:border-box;padding:24px}#maintenanceScreen article{max-width:480px;padding:32px;border:1px solid #475569;border-radius:18px;background:#111827}#maintenanceScreen h1{font-size:1.65rem;line-height:1.25}#maintenanceScreen p{line-height:1.6;color:#cbd5e1}#maintenanceScreen button{border:0;border-radius:8px;padding:12px 20px;background:#22d3ee;color:#0b1220;font:600 1rem system-ui;cursor:pointer}';
    document.head.append(style);
    let screen=document.getElementById('maintenanceScreen');if(screen)return;
    screen=document.createElement('main');screen.id='maintenanceScreen';
    const card=document.createElement('article'),brand=document.createElement('p'),title=document.createElement('h1'),message=document.createElement('p'),refresh=document.createElement('button');
    brand.textContent='A1 VIP Ticket Dashboard';title.textContent='Sign-in temporarily paused';title.id='maintenanceTitle';screen.setAttribute('aria-labelledby',title.id);
    message.textContent='We’re investigating a connection problem. Dashboard access is temporarily paused. Please try again later.';message.setAttribute('role','status');
    refresh.type='button';refresh.textContent='Check again';refresh.onclick=()=>window.location.reload();
    card.append(brand,title,message,refresh);screen.append(card);document.body.append(screen);document.title='Temporarily Unavailable · A1 VIP';
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',show,{capture:true,once:true});else show();
})();
