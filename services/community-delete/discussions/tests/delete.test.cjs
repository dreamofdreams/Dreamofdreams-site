'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),express=require('express');
const runtime=process.env.DOD_ACTIVITY_RUNTIME||path.resolve(__dirname,'..');
const {prepareActivity,listRef,stateRef}=require(path.join(runtime,'community-notifications'));
const {hashSessionToken}=require(path.join(runtime,'community-auth'));
const mediaMode=process.env.DOD_ACTIVITY_MEDIA==='1';
const OWNER='member_'+'a'.repeat(64),ACTOR='member_'+'b'.repeat(64),OTHER='member_'+'c'.repeat(64),THREAD='d'.repeat(32);
function database(){
 const records=new Map([['community_discussion_threads/'+THREAD,{title:'A topic',body:'Hello',topic:'reading-circle',author:'Owner',authorId:OWNER,createdAt:1}]]);
 let retries=0,tail=Promise.resolve();
 const snap=(p,data=records)=>({exists:data.has(p),id:p.split('/').pop(),data:()=>data.get(p),_path:p});
 const ref=p=>({path:p,id:p.split('/').pop(),collection:n=>collection(p+'/'+n),get:async()=>snap(p),create:async v=>{if(records.has(p))throw Error('exists');records.set(p,structuredClone(v));},set:async v=>records.set(p,v),update:async v=>records.set(p,{...records.get(p),...v})});
 const collection=p=>({doc:id=>ref(p+'/'+id),orderBy(){return query(p);},limit:n=>query(p).limit(n)});
 function query(p,limit=100,after=null){return {orderBy(){return this;},limit:n=>query(p,n,after),startAfter:s=>query(p,limit,s),async get(){let rows=[...records.keys()].filter(k=>k.startsWith(p+'/')&&!k.slice(p.length+1).includes('/')).map(k=>snap(k));rows.sort((a,b)=>(b.data().createdAt-a.data().createdAt)||b.id.localeCompare(a.id));if(after){const index=rows.findIndex(r=>r.id===after.id);rows=index<0?[]:rows.slice(index+1);}return {docs:rows.slice(0,limit)};}};}
 async function transaction(fn){const run=async commit=>{const draft=new Map([...records].map(([k,v])=>[k,structuredClone(v)]));let wrote=false;const tx={get:async r=>{assert.equal(wrote,false,'Firestore reads must precede transaction writes');return snap(r.path,draft);},create:(r,v)=>{wrote=true;assert.ok(!draft.has(r.path));draft.set(r.path,structuredClone(v));},set:(r,v,opts)=>{wrote=true;draft.set(r.path,opts?.merge?{...draft.get(r.path),...v}:structuredClone(v));},update:(r,v)=>{wrote=true;draft.set(r.path,{...draft.get(r.path),...v});}};const result=await fn(tx);if(commit){records.clear();for(const [k,v] of draft)records.set(k,v);}return result;};if(retries-->0)await run(false);return run(true);}
 return {records,collection,retryNext:()=>retries++,runTransaction:fn=>{const job=tail.then(()=>transaction(fn));tail=job.catch(()=>{});return job;}};
}
function seedMember(db,id,name,token){db.records.set('community_members/'+id,{displayName:name});db.records.set('community_sessions/'+hashSessionToken(token),{memberId:id,expiresAt:Date.now()+600000});}
async function setup(t){
 const db=database();seedMember(db,OWNER,'Owner','owner');seedMember(db,ACTOR,'Other reader','actor');seedMember(db,OTHER,'Third reader','other');
 const app=express();app.use(express.json());app.use((req,res,next)=>{req.cookies={community_session:req.get('X-Test-Session')};next();});
 let offset=0,total=0; const removed=[]; let failRemove=false;
 const drive={async upload(){return 'original';},async remove(id){removed.push(id);if(failRemove)throw Error('drive unavailable');},async begin(id,type,size){total=size;offset=0;return 'https://www.googleapis.com/upload/drive/v3/files?upload_id=local';},async uploadStatus(){return offset===total?{offset,fileId:'original'}:{offset};},async uploadChunk(url,body,start,size){assert.equal(start,offset);offset+=body.length;return offset===size?{offset,fileId:'original'}:{offset};}};
 require(path.join(runtime,'community-discussions')).registerCommunityDiscussions(app,{firestore:db});
 if(mediaMode){
  require(path.join(runtime,'community-drive-media')).registerCommunityDriveMedia(app,{firestore:db,drive});
  require(path.join(runtime,'large-uploads')).registerLargeUploads(app,{db,drive,master:async()=> 'local-test-master-key-not-a-real-secret',member:async req=>{const m=await require(path.join(runtime,'community-discussions')).memberForSession(req,db);if(!m)throw Error('LOGIN_REQUIRED');return m;}});
 }
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const request=async(url,{session='owner',method='GET',body,headers={}}={})=>{const r=await fetch(base+url,{method,headers:{'X-Test-Session':session,Origin:'https://dreamofdreams.com',...(body!==undefined?{'Content-Type':Buffer.isBuffer(body)?'application/octet-stream':'application/json'}:{}),...headers},body:body===undefined?undefined:Buffer.isBuffer(body)?body:JSON.stringify(body)});const text=await r.text();let data;try{data=JSON.parse(text);}catch(_){data={error:text};}return {status:r.status,data};};
 return {db,request,removed,failCleanup:value=>{failRemove=value;}};
}

const REPLY='e'.repeat(32),MEDIA='f'.repeat(32),base='community_discussion_threads/'+THREAD;
test('only the author can clear a post; title, thread, foreign reply and media survive',async t=>{
 const f=await setup(t);f.db.records.set(base+'/replies/'+REPLY,{authorId:ACTOR,author:'Other',body:'Keep this reply',createdAt:2});f.db.records.set(base+'/media/'+MEDIA,{ownerId:ACTOR,driveFileId:'file'});
 const route='/community/discussions/threads/content?threadId='+THREAD;
 assert.equal((await f.request(route,{method:'DELETE',session:'actor'})).status,403);
 f.db.retryNext();assert.equal((await f.request(route,{method:'DELETE'})).status,200);
 assert.equal(f.db.records.get(base).body,'');assert.equal(f.db.records.get(base).title,'A topic');assert.ok(f.db.records.get(base).deletedAt);
 assert.equal(f.db.records.get(base+'/replies/'+REPLY).body,'Keep this reply');assert.equal(f.db.records.get(base+'/media/'+MEDIA).driveFileId,'file');
 assert.equal((await f.request(route,{method:'DELETE'})).status,200);
 assert.equal((await f.request('/community/discussions/threads?threadId='+THREAD,{method:'DELETE'})).status,404);
 const list=await f.request('/community/discussions/threads?threadId='+THREAD);assert.equal(list.data.threads[0].deleted,true);assert.equal(list.data.threads[0].canDelete,false);assert.equal(list.data.threads[0].body,'');
 const reply=await f.request('/community/discussions/replies',{session:'actor',method:'POST',body:{threadId:THREAD,body:'Still open'}});assert.equal(reply.status,201);
});
test('a topic starter cannot delete another member reply; reply owner can delete idempotently',async t=>{
 const f=await setup(t);f.db.records.set(base+'/replies/'+REPLY,{authorId:ACTOR,author:'Other',body:'My own words',createdAt:2});
 const route='/community/discussions/replies?threadId='+THREAD+'&id='+REPLY;
 assert.equal((await f.request(route,{method:'DELETE'})).status,403);
 const own=await f.request('/community/discussions/replies?threadId='+THREAD,{session:'actor'});assert.equal(own.data.replies[0].canDelete,true);
 for(let i=0;i<2;i++)assert.equal((await f.request(route,{method:'DELETE',session:'actor'})).status,200);
 assert.equal(f.db.records.get(base+'/replies/'+REPLY).body,'');assert.ok(f.db.records.has(base));
});
test('deletion rejects missing sessions, foreign origins and malformed or missing content',async t=>{
 const f=await setup(t),route='/community/discussions/threads/content?threadId='+THREAD;
 assert.equal((await f.request(route,{method:'DELETE',session:'missing'})).status,401);
 assert.equal((await f.request(route,{method:'DELETE',headers:{Origin:'https://other.example'}})).status,403);
 assert.equal((await f.request('/community/discussions/threads/content?threadId=../bad',{method:'DELETE'})).status,400);
 assert.equal((await f.request('/community/discussions/threads/content?threadId='+'0'.repeat(32),{method:'DELETE'})).status,404);
 assert.equal((await f.request('/community/discussions/replies?threadId='+THREAD+'&id=../bad',{method:'DELETE'})).status,400);
 assert.equal(f.db.records.get(base).body,'Hello');
});
if(mediaMode)test('media owner alone can revoke access; cleanup retries preserve topic and replies',async t=>{
 const f=await setup(t),route='/community/discussions/media?threadId='+THREAD+'&id='+MEDIA;
 f.db.records.set(base+'/media/'+MEDIA,{ownerId:ACTOR,author:'Other',mimeType:'image/png',driveFileId:'original',size:24,allowTikTokReshare:true,createdAt:3});
 assert.equal((await f.request(route,{method:'DELETE'})).status,403);assert.equal(f.removed.length,0);
 assert.equal((await f.request('/community/discussions/media?threadId='+THREAD,{session:'actor'})).data.media[0].canDelete,true);
 f.failCleanup(true);assert.equal((await f.request(route,{method:'DELETE',session:'actor'})).status,503);
 assert.equal(f.db.records.get(base+'/media/'+MEDIA).allowTikTokReshare,false);
 assert.equal((await f.request('/community/discussions/media/file?threadId='+THREAD+'&id='+MEDIA)).status,404);
 assert.equal((await f.request('/community/discussions/media?threadId='+THREAD)).data.media.length,0);
 f.failCleanup(false);assert.equal((await f.request(route,{method:'DELETE',session:'actor'})).status,200);const calls=f.removed.length;
 assert.equal((await f.request(route,{method:'DELETE',session:'actor'})).status,200);assert.equal(f.removed.length,calls);assert.ok(f.db.records.has(base));
});
