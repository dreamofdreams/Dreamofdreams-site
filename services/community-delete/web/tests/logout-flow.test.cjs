'use strict';
// Both real page controllers run together with the shared header. Only HTTP responses/session data are fixtures.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require(process.env.DOD_DOM_MODULE||'jsdom');
const community=path.resolve(__dirname,'../public/community');
const settle=()=>new Promise(resolve=>setImmediate(resolve));
for(const page of ['dashboard','discussions'])test(page+': 204 logout clears member content and notifications with no extra logout button',async t=>{
 const html=fs.readFileSync(path.join(community,page==='dashboard'?'index.html':'discussions/index.html'),'utf8');
 const url='https://dod-social-auth-gateway-190c9rby.uc.gateway.dev/community/dashboard'+(page==='discussions'?'/discussions':'');
 const dom=new JSDOM(html,{url,pretendToBeVisual:true,runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window,d=w.document;
 w.AbortSignal=AbortSignal;w.AbortController=AbortController;w.HTMLElement.prototype.scrollIntoView=function(){};
 let signedIn=true,logoutCount=0;
 w.fetch=async(raw,options={})=>{
  const u=new URL(raw,url),p=u.pathname;
  if(p.endsWith('/auth/logout')){logoutCount++;signedIn=false;return new Response(null,{status:204});}
  if(p.endsWith('/auth/me'))return signedIn?Response.json({authenticated:true,user:{displayName:'Fixture reader',provider:'email',avatarUrl:''}}):Response.json({error:'LOGIN_REQUIRED'},{status:401});
  if(!signedIn)return Response.json({error:'LOGIN_REQUIRED'},{status:401});
  if(p.endsWith('/notifications'))return Response.json(u.search?{unreadCount:1}:{unreadCount:1,nextCursor:null,notifications:[{id:'reply_'+'a'.repeat(32),threadId:'b'.repeat(32),title:'Fixture topic',actor:'Another reader',kind:'reply',createdAt:1,read:false}]});
  if(p.endsWith('/capabilities'))return Response.json({enabled:false});
  if(p.endsWith('/threads'))return Response.json({threads:[{id:'b'.repeat(32),title:'Fixture topic',body:'Private member content',topic:'reading-circle',author:'Fixture reader',createdAt:1}]});
  throw Error('Unexpected fixture request');
 };
 w.eval(fs.readFileSync(path.join(community,'activity.js'),'utf8'));
 w.eval(fs.readFileSync(path.join(community,page==='dashboard'?'community.js':'discussions/discussions.js'),'utf8'));
 for(let i=0;i<5;i++)await settle();
 assert.equal(d.getElementById('member-view').hidden,false);
 assert.equal(d.querySelectorAll('#logout-button,.community-signout').length,1);
 d.querySelector('.notifications-button').click();await settle();assert.equal(d.querySelectorAll('.notification-item').length,1);
 d.querySelector('#logout-button,.community-signout').click();for(let i=0;i<4;i++)await settle();
 assert.equal(logoutCount,1);assert.equal(signedIn,false);assert.equal(d.getElementById('member-view').hidden,true);assert.equal(d.getElementById('signed-out-view').hidden,false);
 assert.equal(d.querySelector('.community-account-actions').hidden,true);assert.equal(d.querySelector('.notification-panel').hidden,true);assert.equal(d.querySelector('.notification-list').textContent,'');
 if(page==='discussions')assert.equal(d.getElementById('thread-list').textContent,'');
});
