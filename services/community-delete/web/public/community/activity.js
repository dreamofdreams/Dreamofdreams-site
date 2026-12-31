'use strict';
(function(root){
 if(!root?.document)return;
 const doc=root.document,API='/community/dashboard/api/notifications';
 let active=false,generation=0,timer=null,lastCheck=0,loading=false,nextCursor=null,items=[];
 let actions,button,badge,panel,status,list,more,mark,heading,accountStatus;
 const el=(tag,className,text)=>{const node=doc.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;};
 async function api(path='',options={}){
  const response=await root.fetch(path==='@logout'?'/community/dashboard/api/auth/logout':API+path,{credentials:'include',cache:'no-store',...options,headers:{Accept:'application/json',...(options.body?{'Content-Type':'application/json'}:{})},signal:AbortSignal.timeout(15000)});
  if(response.status===401){session(false);root.dispatchEvent(new root.CustomEvent('dod-community-signed-out'));throw Error('LOGIN_REQUIRED');}
  if(!response.ok)throw Error('UNAVAILABLE');
  // Logout acknowledges success with 204 and no response body.
  if(path==='@logout')return null;
  return response.json();
 }
 function count(value){const n=Number.isSafeInteger(value)&&value>0?value:0;badge.textContent=n>99?'99+':String(n);badge.hidden=n===0;button.setAttribute('aria-label','Notifications'+(n?', '+n+' unread':''));}
 function schedule(){root.clearTimeout(timer);if(active&&!doc.hidden)timer=root.setTimeout(refreshCount,60000);}
 async function refreshCount(){
  if(!active||doc.hidden)return;const token=generation;lastCheck=Date.now();
  try{const value=await api('?summary=1');if(active&&token===generation)count(value.unreadCount);}catch(_){/* Keep the last confirmed count; a transient failure must not erase unread activity. */}
  finally{if(token===generation)schedule();}
 }
 function render(){
  list.replaceChildren();
  for(const item of items){
   const row=el('li','notification-item'+(item.read?'':' notification-unread'));
   const action=({reply:'replied to',photo:'added a photo to',video:'added a video to'})[item.kind]||'added activity to';
   const link=el('a','notification-link',item.actor+' '+action+' “'+item.title+'”');
   link.href='/community/dashboard/discussions#topic='+encodeURIComponent(item.threadId);
   link.addEventListener('click',async event=>{
    if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    try{if(!item.read)await markRead([item.id]);}catch(_){}
    if(active)root.location.assign(link.href);
   });
   const date=el('span','notification-date',Number.isFinite(item.createdAt)?new Date(item.createdAt).toLocaleString():'');
   row.append(link,date);if(!item.read)row.append(el('span','notification-unread-label','Unread'));list.append(row);
  }
  if(!items.length)list.append(el('li','notification-empty','You’re all caught up. Replies and new photos or videos on your topics will appear here.'));
  more.hidden=!nextCursor;mark.disabled=!items.some(item=>!item.read);
 }
 async function load(older=false){
  if(!active||loading)return;loading=true;const token=generation;
  status.textContent='Loading notifications…';more.disabled=true;
  try{
   const value=await api(older&&nextCursor?'?before='+encodeURIComponent(nextCursor):'');
   if(!active||token!==generation)return;
   const incoming=(Array.isArray(value.notifications)?value.notifications:[]).filter(item=>/^(reply|media)_[a-f0-9]{32}$/.test(item.id)&&/^[a-f0-9]{32}$/.test(item.threadId));
   items=older?[...new Map([...items,...incoming].map(item=>[item.id,item])).values()]:incoming;
   nextCursor=value.nextCursor||null;count(value.unreadCount);render();status.textContent='';
  }catch(_){if(active&&token===generation)status.textContent='Notifications could not be loaded. Select Refresh to try again.';}
  finally{if(token===generation){loading=false;more.disabled=false;}}
 }
 async function markRead(ids){
  const token=generation;
  for(let index=0;index<ids.length;index+=50){
   const batch=ids.slice(index,index+50),value=await api('/read',{method:'POST',body:JSON.stringify({ids:batch})});
   if(!active||token!==generation)return;
   items=items.map(item=>batch.includes(item.id)?{...item,read:true}:item);count(value.unreadCount);render();
  }
 }
 function session(signedIn){
  active=signedIn;generation++;root.clearTimeout(timer);actions.hidden=!active;panel.hidden=true;button.setAttribute('aria-expanded','false');
  items=[];nextCursor=null;loading=false;list.replaceChildren();status.textContent='';accountStatus.textContent='';accountStatus.hidden=true;count(0);
  if(active)refreshCount();
 }
 function start(){
  const header=doc.querySelector('.site-header'),main=doc.querySelector('main');if(!header||!main)return;
  actions=el('div','community-account-actions');actions.hidden=true;
  button=el('button','secondary-button notifications-button','Notifications ');button.type='button';button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','community-notifications');
  badge=el('span','notification-badge','0');badge.hidden=true;badge.setAttribute('aria-hidden','true');button.append(badge);actions.append(button);
  const existingSignout=doc.getElementById('logout-button');
  if(existingSignout){existingSignout.hidden=false;actions.append(existingSignout);}
  else {
   const signout=el('button','secondary-button community-signout','Sign out');signout.type='button';actions.append(signout);
   signout.addEventListener('click',async()=>{
    signout.disabled=true;accountStatus.textContent='';accountStatus.hidden=true;
    panel.hidden=true;button.setAttribute('aria-expanded','false');
    try{await api('@logout',{method:'POST'});session(false);root.dispatchEvent(new root.CustomEvent('dod-community-signed-out'));}
    catch(_){if(active){accountStatus.textContent='Sign out could not be completed. Please try again.';accountStatus.hidden=false;}}
    finally{signout.disabled=false;}
   });
  }
  accountStatus=el('p','community-account-status');accountStatus.hidden=true;accountStatus.setAttribute('role','alert');actions.append(accountStatus);
  header.append(actions);
  panel=el('section','panel notification-panel');panel.id='community-notifications';panel.hidden=true;panel.setAttribute('aria-labelledby','notifications-title');
  const top=el('div','notification-heading');heading=el('h2','','Your notifications');heading.id='notifications-title';heading.tabIndex=-1;
  const close=el('button','secondary-button','Close');close.type='button';close.addEventListener('click',()=>{panel.hidden=true;button.setAttribute('aria-expanded','false');button.focus();});top.append(heading,close);
  const controls=el('div','notification-controls');const refresh=el('button','secondary-button','Refresh');refresh.type='button';refresh.addEventListener('click',()=>load());
  mark=el('button','secondary-button','Mark displayed as read');mark.type='button';mark.disabled=true;
  mark.addEventListener('click',async()=>{mark.disabled=true;try{await markRead(items.filter(item=>!item.read).map(item=>item.id));status.textContent='Displayed notifications marked as read.';}catch(_){status.textContent='Could not mark notifications as read. Please try again.';mark.disabled=false;}});
  controls.append(refresh,mark);status=el('p','board-message');status.setAttribute('role','status');list=el('ul','notification-list');
  more=el('button','secondary-button','Load older notifications');more.type='button';more.hidden=true;more.addEventListener('click',()=>load(true));panel.append(top,controls,status,list,more);main.prepend(panel);
  button.addEventListener('click',()=>{panel.hidden=!panel.hidden;button.setAttribute('aria-expanded',String(!panel.hidden));if(!panel.hidden){heading.focus({preventScroll:true});panel.scrollIntoView({block:'nearest',behavior:'smooth'});load();}});
  doc.addEventListener('keydown',event=>{if(event.key==='Escape'&&!panel.hidden){panel.hidden=true;button.setAttribute('aria-expanded','false');button.focus();}});
  root.addEventListener('dod-community-session',event=>session(event.detail?.authenticated===true));
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden)root.clearTimeout(timer);else if(active&&Date.now()-lastCheck>15000)refreshCount();else schedule();});
  root.addEventListener('focus',()=>{if(active&&!doc.hidden&&Date.now()-lastCheck>15000)refreshCount();});
 }
 if(doc.readyState==='loading')doc.addEventListener('DOMContentLoaded',start,{once:true});else start();
})(typeof window!=='undefined'?window:globalThis);
