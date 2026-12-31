'use strict';
// DOM/controller tests use synthetic member data and mocked APIs; no live posts are created.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {JSDOM}=require(process.env.DOD_DOM_MODULE || 'jsdom');
const parseHTML=html=>{const {window}=new JSDOM(html);return {window,document:window.document};};
const dir=path.resolve(__dirname,'../public/community/discussions');
const html=fs.readFileSync(path.join(dir,'index.html'),'utf8');
const source=fs.readFileSync(path.join(dir,'discussions.js'),'utf8');
const threads=[
 {id:'a'.repeat(32),topic:'reading-circle',title:'A question about Hysco',body:'What did you think?',author:'Reader One',createdAt:20},
 {id:'b'.repeat(32),topic:'worlds-and-wonder',title:'The world of Hysco',body:'Share your ideas.',author:'Reader Two',createdAt:10},
 {id:'c'.repeat(32),topic:'creators-corner',title:'Reader artwork',body:'Art and inspiration.',author:'Reader Three',createdAt:5}
];
const settle=()=>new Promise(resolve=>setImmediate(resolve));
async function boot({signedOut=false,capability=true,mediaError=false,hash='',owned=false,confirmDelete=true,deleteError=false}={}) {
 const {window,document}=parseHTML(html);
 window.HTMLElement.prototype.scrollIntoView=function(){};
 window.HTMLElement.prototype.focus=function(){document._focused=this;};
 const calls=[];let created=0;
 const mockThreads=structuredClone(threads),replies=owned?[{id:'e'.repeat(32),author:'Test Reader',body:'Own reply',createdAt:24,canDelete:true},{id:'f'.repeat(32),author:'Other',body:'Keep another reply',createdAt:25,canDelete:false}]:[];
 if(owned)mockThreads[0].canDelete=true;
 const media=[{id:'photo',size:300000000,type:'image/png',author:'Reader Two',createdAt:22,ownerId:'member',allowTikTokReshare:false},
 {id:'video',type:'video/mp4',author:'Reader Three',createdAt:23,allowTikTokReshare:true}];
 if(owned)media[0].canDelete=true;
 let location={hash};
 const context={confirm:()=>confirmDelete,document,location,URLSearchParams,AbortController,setTimeout,clearTimeout,CustomEvent:window.CustomEvent,dispatchEvent:window.dispatchEvent.bind(window),addEventListener:window.addEventListener.bind(window),
 DODLargeVideoUpload:async options=>{calls.push({mediaUpload:options.threadId,type:options.type,size:options.file.size,allowTikTokReshare:options.allowTikTokReshare});options.onProgress(options.file.size,options.file.size);},
 fetch:async(url,options={})=>{
  const u=new URL(url);calls.push({path:u.pathname,query:u.search,method:options.method||'GET',body:options.body});
  const ok=data=>({ok:true,status:200,json:async()=>data});
  if(u.pathname.endsWith('/auth/me'))return signedOut?{status:401,ok:false}:ok({authenticated:true,user:{displayName:'Test Reader',provider:'email'}});
  if(u.pathname.endsWith('/capabilities'))return ok(capability?{enabled:true,memberId:'member'}:{enabled:false});
  if(options.method==='DELETE'){
   if(deleteError)return {ok:false,status:403};
   return ok({deleted:true});
  }
  if(u.pathname.endsWith('/threads')){
   if(options.method==='POST'){
    const body=JSON.parse(options.body),thread={...body,id:'d'.repeat(32),author:'Test Reader',createdAt:30};mockThreads.unshift(thread);created++;return ok({thread});
   }
   return ok({threads:mockThreads});
  }
  if(u.pathname.endsWith('/replies')){
   if(options.method==='POST')replies.push({id:'reply',author:'Test Reader',body:JSON.parse(options.body).body,createdAt:25});
   return ok({replies});
  }
  if(u.pathname.endsWith('/media'))return options.method==='POST'?ok({}):mediaError?{ok:false,status:503}:ok({media});
  if(u.pathname.endsWith('/posts'))return ok({posts:[]});
  throw Error('Unexpected request: '+u.pathname);
 }};
 vm.runInNewContext(source,context);
 await settle();await settle();
 return {window,document,context,calls,get created(){return created;}};
}
const click=(e,node)=>node.dispatchEvent(new e.window.Event('click'));
const submit=(e,node)=>node.dispatchEvent(new e.window.Event('submit',{cancelable:true}));
test('guidelines are visible before authentication views; all IDs are unique',()=>{
 const {document}=parseHTML(html);
 const ids=[...document.querySelectorAll('[id]')].map(n=>n.id);
 assert.equal(ids.length,new Set(ids).size);
 assert.ok(html.indexOf('class="panel community-guidelines"')<html.indexOf('id="loading-view"'));
 assert.equal(document.querySelector('.community-guidelines').closest('[hidden]'),null);
});
test('signed-out access stays protected and fetches no discussions',async()=>{
 const e=await boot({signedOut:true});assert.equal(e.document.getElementById('member-view').hidden,true);
 assert.equal(e.document.getElementById('signed-out-view').hidden,false);
 assert.equal(e.calls.filter(c=>c.path?.endsWith('/threads')).length,0);
});
test('category filters, search and sorting work together',async()=>{
 const e=await boot(),d=e.document;
 assert.equal(d.querySelectorAll('#thread-list > article').length,3);
 click(e,d.querySelector('[data-topic-filter="worlds-and-wonder"]'));
 assert.equal(d.querySelectorAll('#thread-list > article').length,1);
 assert.match(d.querySelector('#thread-list h3').textContent,/world/);
 click(e,d.querySelector('[data-topic-filter="all"]'));
 d.getElementById('discussion-search').value='artwork';d.getElementById('discussion-search').dispatchEvent(new e.window.Event('input'));
 assert.equal(d.querySelectorAll('#thread-list > article').length,1);
 d.getElementById('discussion-search').value='';d.getElementById('discussion-search').dispatchEvent(new e.window.Event('input'));
 d.querySelector('#discussion-sort option[value="oldest"]').selected=true;
 d.getElementById('discussion-sort').dispatchEvent(new e.window.Event('change'));
 assert.equal(d.querySelector('#thread-list h3').textContent,'Reader artwork');
});
test('selecting a topic automatically shows its replies, images and video without a media dropdown',async()=>{
 const e=await boot(),d=e.document;
 assert.equal(e.calls.filter(c=>c.path?.endsWith('/media')).length,0);
 click(e,d.querySelector('#thread-list .thread-toggle'));await settle();await settle();
 assert.equal(d.getElementById('topic-browser').hidden,true);
 assert.equal(d.getElementById('selected-topic').hidden,false);
 assert.equal(d.querySelector('#topic-detail .discussion-attachments').tagName,'SECTION');
 assert.equal(d.querySelectorAll('#topic-detail .board-media-item').length,2);
 assert.ok(d.querySelector('#topic-detail video').controls);
 assert.equal(d.querySelectorAll('#topic-detail .board-media-item img').length,1);
 assert.match(d.querySelector('#topic-detail img').src,/preview=1/);
 assert.equal(d.querySelector('#topic-detail .discussion-attachments').closest('[hidden]'),null);
 assert.equal(d.querySelector('#topic-detail .reply-form').closest('[hidden]'),null);
 assert.equal(d.querySelectorAll('#topic-detail .tiktok-share-button').length,2);
 assert.ok(e.calls.find(c=>c.path?.endsWith('/media')&&c.query.includes(threads[0].id)));
 click(e,d.getElementById('back-to-topics'));assert.equal(d.querySelectorAll('#thread-list > article').length,3);
});
test('replies retain thread IDs; drafts survive returning to topics',async()=>{
 const e=await boot(),d=e.document;click(e,d.querySelector('#thread-list .thread-toggle'));await settle();
 const input=d.querySelector('#topic-detail .reply-form textarea');input.value='An interesting idea';
 click(e,d.getElementById('back-to-topics'));click(e,d.querySelector('#thread-list .thread-toggle'));await settle();
 assert.equal(d.querySelector('#topic-detail .reply-form textarea').value,'An interesting idea');
 submit(e,d.querySelector('#topic-detail .reply-form'));await settle();await settle();
 const posted=e.calls.find(c=>c.method==='POST'&&c.path.endsWith('/replies'));
 assert.deepEqual(JSON.parse(posted.body),{threadId:threads[0].id,body:'An interesting idea'});
 assert.match(d.querySelector('#topic-detail .reply-list').textContent,/An interesting idea/);
});
test('creating a topic preserves the API contract and opens the new conversation',async()=>{
 const e=await boot(),d=e.document;click(e,d.getElementById('start-discussion'));
 assert.equal(d.getElementById('new-thread').hidden,false);
 d.getElementById('thread-title').value='A new topic';d.getElementById('thread-body').value='A new thought';
 d.querySelector('#thread-topic option[value="reading-circle"]').selected=true;
 submit(e,d.getElementById('new-thread'));await settle();await settle();await settle();
 assert.equal(e.created,1);assert.equal(d.getElementById('new-thread').hidden,true);
 assert.equal(d.getElementById('selected-topic').hidden,false);
 assert.equal(d.querySelector('#topic-detail h3').textContent,'A new topic');
 assert.equal(d.querySelector('#topic-detail .discussion-attachments').closest('[hidden]'),null);
});
test('media failure leaves conversation usable and supports retry',async()=>{
 const e=await boot({mediaError:true}),d=e.document;click(e,d.querySelector('#thread-list .thread-toggle'));await settle();await settle();
 assert.match(d.querySelector('#topic-detail .board-media-list').textContent,/Refresh topic/);
 assert.equal(d.querySelector('#topic-detail .reply-form').closest('[hidden]'),null);
 const before=e.calls.length;click(e,d.getElementById('refresh-topic'));await settle();await settle();
 assert.ok(e.calls.length>before);assert.equal(d.getElementById('refresh-topic').disabled,false);
});
test('TikTok unavailable does not hide media; a topic URL opens the intended topic',async()=>{
 const e=await boot({capability:false,hash:'#topic='+threads[1].id}),d=e.document;await settle();
 assert.equal(d.querySelector('#topic-detail h3').textContent,'The world of Hysco');
 assert.equal(d.querySelectorAll('.board-media-item').length,2);
 assert.equal(d.querySelectorAll('.tiktok-share-button').length,0);
});
test('large video upload and photo upload keep original endpoints and reshare option',async()=>{
 const e=await boot(),d=e.document;click(e,d.querySelector('#thread-list .thread-toggle'));await settle();
 const form=d.querySelector('#topic-detail .media-upload-form'),file=form.querySelector('input[type=file]');
 Object.defineProperty(file,'files',{value:[{name:'clip.mp4',type:'video/mp4',size:3500000000}],writable:true});
 form.querySelector('input[type=checkbox]').checked=true;
 submit(e,form);await settle();await settle();
 assert.ok(e.calls.find(c=>c.mediaUpload===threads[0].id));
 file.files=[{name:'photo.png',type:'image/png',size:30000}];submit(e,form);await settle();await settle();
 assert.ok(e.calls.find(c=>c.method==='POST'&&c.path?.endsWith('/media')));
 file.files=[{name:'too-big.mp4',type:'video/mp4',size:4000000001}];submit(e,form);await settle();
 assert.match(form.textContent,/Choose a photo up to 300 MB/);
});

test('photo uploads accept exact 300 MB with resumable progress and reject one byte over',async()=>{
 const e=await boot(),d=e.document;click(e,d.querySelector('#thread-list .thread-toggle'));await settle();
 const form=d.querySelector('#topic-detail .media-upload-form'),file=form.querySelector('input[type=file]');
 Object.defineProperty(file,'files',{value:[{name:'large.png',type:'image/png',size:300000000}],writable:true});
 form.querySelector('input[type=checkbox]').checked=true;submit(e,form);await settle();await settle();
 const upload=e.calls.find(c=>c.mediaUpload&&c.type==='image/png');assert.equal(upload.size,300000000);assert.equal(upload.allowTikTokReshare,true);
 assert.equal(form.querySelector('progress').value,100);assert.equal(form.querySelector('progress').getAttribute('aria-label'),'Media upload progress');
 assert.equal(e.calls.some(c=>c.method==='POST'&&c.path?.endsWith('/media')),false);
 file.files=[{name:'too-large.png',type:'image/png',size:300000001}];const count=e.calls.length;submit(e,form);await settle();
 assert.equal(e.calls.length,count);assert.match(form.textContent,/Choose a photo up to 300 MB/);
});

test('own deletion controls work without TikTok and never offer deleting the topic or foreign content',async()=>{
 const e=await boot({owned:true,capability:false}),d=e.document;click(e,d.querySelector('#thread-list .thread-toggle'));await settle();await settle();
 const buttons=[...d.querySelectorAll('#topic-detail .content-delete')];assert.deepEqual(buttons.map(b=>b.textContent),['Delete my post','Delete my image','Delete my reply']);
 click(e,buttons[2]);await settle();await settle();assert.match(d.querySelector('#topic-detail .reply-list').textContent,/deleted by its author/);assert.match(d.querySelector('#topic-detail .reply-list').textContent,/Keep another reply/);
 click(e,buttons[1]);await settle();await settle();assert.equal(d.querySelectorAll('#topic-detail img').length,0);assert.equal(d.querySelectorAll('#topic-detail video').length,1);
 click(e,buttons[0]);await settle();await settle();assert.equal(d.querySelector('#topic-detail h3').textContent,threads[0].title);assert.match(d.querySelector('#topic-detail .board-text').textContent,/deleted by its author/);assert.ok(d.querySelector('.reply-form'));
 assert.equal(e.calls.filter(c=>c.method==='DELETE').length,3);assert.ok(e.calls.find(c=>c.method==='DELETE'&&c.path.endsWith('/threads/content')));assert.equal(e.calls.some(c=>c.method==='DELETE'&&c.path.endsWith('/threads')),false);
});
test('canceling deletion sends no mutation; refused deletion keeps content and retries available',async()=>{
 const e=await boot({owned:true,confirmDelete:false}),d=e.document;click(e,d.querySelector('#thread-list .thread-toggle'));await settle();click(e,d.querySelector('#topic-detail .content-delete'));await settle();assert.equal(e.calls.some(c=>c.method==='DELETE'),false);
 const f=await boot({owned:true,deleteError:true}),fd=f.document;click(f,fd.querySelector('#thread-list .thread-toggle'));await settle();const button=fd.querySelector('#topic-detail .content-delete');click(f,button);await settle();await settle();assert.equal(button.disabled,false);assert.match(fd.querySelector('#topic-detail').textContent,/only delete your own/);assert.match(fd.querySelector('#topic-detail .board-text').textContent,/What did you think/);
});
