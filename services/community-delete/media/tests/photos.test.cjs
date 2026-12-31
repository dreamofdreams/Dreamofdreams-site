'use strict';
// Every account, database and Drive operation below is a local fixture. No live content is created.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const os=require('node:os');
const crypto=require('node:crypto');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const express=require('express');
const runtime=process.env.DOD_MEDIA_RUNTIME||path.resolve(__dirname,'..');
const {registerLargeUploads,validMetadata,validChunk,CHUNK}=require(path.join(runtime,'large-uploads'));
const {registerCommunityDriveMedia,matchesSignature}=require(path.join(runtime,'community-drive-media'));
const {photoJpeg}=require(path.join(runtime,'media-validation'));
const {hashSessionToken}=require(path.join(runtime,'community-auth'));
const {MAX_PHOTO_BYTES,MAX_VIDEO_BYTES}=require(path.join(runtime,'media-limits'));
const THREAD='a'.repeat(32),MEMBER='member_'+'b'.repeat(64),ORIGIN='https://dreamofdreams.com';
const metadata=(type='image/png',size=MAX_PHOTO_BYTES)=>({threadId:THREAD,type,size,allowTikTokReshare:true});
function fakeDB(){
 const records=new Map([['community_discussion_threads/'+THREAD,{title:'Fixture topic'}]]);
 const ref=p=>({path:p,collection:n=>collection(p+'/'+n),async get(){return snapshot(p);},async create(v){if(records.has(p))throw Error('exists');records.set(p,{...v});},async update(v){records.set(p,{...records.get(p),...v});},async set(v){records.set(p,{...v});}});
 const snapshot=p=>({exists:records.has(p),id:p.split('/').pop(),data:()=>records.get(p)});
 const collection=p=>({doc:id=>ref(p+'/'+id),orderBy(){return this;},limit(){return this;},async get(){return {docs:[...records.keys()].filter(k=>k.startsWith(p+'/')&&!k.slice(p.length+1).includes('/')).map(snapshot)};}});
 return {records,collection,async runTransaction(fn){return fn({get:r=>r.get(),create:(r,v)=>records.set(r.path,{...v}),set:(r,v)=>records.set(r.path,{...records.get(r.path),...v}),update:(r,v)=>records.set(r.path,{...records.get(r.path),...v})});}};
}
function fakeDrive(){let offset=0,total=0,kind='';const calls=[];return {calls,
 async begin(id,type,size){total=size;kind=type;calls.push({begin:true,type,size});return 'https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture';},
 async uploadStatus(){return offset===total?{offset,fileId:'fixture-file'}:{offset};},
 async uploadChunk(url,bytes,start,size,type){assert.equal(start,offset);assert.equal(type,kind);offset+=bytes.length;calls.push({offset,bytes:bytes.length});return offset===size?{offset,fileId:'fixture-file'}:{offset};}
};}
async function fixture(t){
 const db=fakeDB(),drive=fakeDrive();const app=express();app.use(express.json({limit:'16kb'}));
 registerLargeUploads(app,{db,drive,member:async req=>{if(req.get('X-Test-Member')!=='owner')throw Error(req.get('X-Test-Member')?'FORBIDDEN':'LOGIN_REQUIRED');return {id:MEMBER,displayName:'Fixture reader'};},master:async()=> 'local-test-master-key-not-a-real-secret'});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port+'/community/discussions/media/upload';
 async function request(route,{body,method='POST',member='owner',offset}={}){
 const headers={'X-Test-Member':member};if(offset!==undefined)headers['X-Upload-Offset']=String(offset);
 if(body!==undefined)headers['Content-Type']=Buffer.isBuffer(body)?'application/octet-stream':'application/json';
 const response=await fetch(base+route,{method,headers,body:body===undefined?undefined:Buffer.isBuffer(body)?body:JSON.stringify(body)});
 return {status:response.status,data:await response.json()};
 }
 return {db,drive,request};
}
test('photo limits accept exact 300 MB JPEG/PNG/WebP and retain the 4 GB video limit',()=>{
 for(const type of ['image/jpeg','image/png','image/webp']){assert.ok(validMetadata(metadata(type)));assert.equal(validMetadata(metadata(type,MAX_PHOTO_BYTES+1)),false);}
 assert.ok(validMetadata(metadata('video/mp4',MAX_VIDEO_BYTES)));
 assert.equal(validMetadata(metadata('video/mp4',MAX_VIDEO_BYTES+1)),false);
 for(const type of ['image/svg+xml','application/pdf','image/gif'])assert.equal(validMetadata(metadata(type)),false);
 for(const size of [0,-1,NaN,Infinity,1.5])assert.equal(validMetadata(metadata('image/png',size)),false);
});
test('300 MB photo passes start, resumable chunks, completion and idempotent completion',async t=>{
 const f=await fixture(t);const start=await f.request('/start',{body:metadata()});assert.equal(start.status,201);assert.equal(start.data.size,MAX_PHOTO_BYTES);let offset=0;
 while(offset<MAX_PHOTO_BYTES){const chunk=Buffer.alloc(Math.min(CHUNK,MAX_PHOTO_BYTES-offset));if(offset===0)Buffer.from('89504e470d0a1a0a','hex').copy(chunk);const result=await f.request('/chunk?uploadId='+start.data.uploadId,{body:chunk,offset});assert.equal(result.status,200);offset+=chunk.length;assert.equal(result.data.offset,offset);}
 const complete=await f.request('/complete?uploadId='+start.data.uploadId,{body:{allowTikTokReshare:false}});assert.equal(complete.data.complete,true);
 const media=[...f.db.records.entries()].find(([k])=>k.includes('/media/'))[1];assert.equal(media.size,300000000);assert.equal(media.mimeType,'image/png');assert.equal(media.ownerId,MEMBER);assert.equal(media.allowTikTokReshare,false);
 assert.equal((await f.request('/complete?uploadId='+start.data.uploadId,{body:{allowTikTokReshare:false}})).data.complete,true);
 assert.equal([...f.db.records.keys()].filter(k=>k.includes('/media/')).length,1);
 assert.equal(f.drive.calls.filter(c=>c.bytes).reduce((a,c)=>a+c.bytes,0),MAX_PHOTO_BYTES);
});
test('invalid size, missing membership, wrong owner and invalid signatures stay rejected',async t=>{
 const f=await fixture(t);assert.equal((await f.request('/start',{body:metadata('image/png',MAX_PHOTO_BYTES+1)})).status,400);
 assert.equal(f.drive.calls.length,0);assert.equal((await f.request('/start',{body:metadata(),member:''})).status,401);
 const start=await f.request('/start',{body:metadata('image/png',CHUNK+1)});
 assert.equal((await f.request('/status?uploadId='+start.data.uploadId,{method:'GET',member:'other'})).status,403);
 const invalid=Buffer.alloc(CHUNK);assert.equal((await f.request('/chunk?uploadId='+start.data.uploadId,{body:invalid,offset:0})).status,400);
 assert.equal(f.drive.calls.filter(c=>c.bytes).length,0);
 assert.equal((await f.request('/complete?uploadId='+start.data.uploadId,{body:{allowTikTokReshare:true}})).data.error,'UPLOAD_INCOMPLETE');
});
test('partial image upload resumes from its acknowledged offset and rejects wrong offsets',async t=>{
 const f=await fixture(t);const start=await f.request('/start',{body:metadata('image/jpeg',CHUNK+13)}),first=Buffer.alloc(CHUNK);Buffer.from([255,216,255]).copy(first);
 await f.request('/chunk?uploadId='+start.data.uploadId,{body:first,offset:0});
 const state=await f.request('/status?uploadId='+start.data.uploadId,{method:'GET'});assert.equal(state.data.offset,CHUNK);
 const wrong=await f.request('/chunk?uploadId='+start.data.uploadId,{body:Buffer.alloc(13),offset:0});assert.equal(wrong.status,400);
 const last=await f.request('/chunk?uploadId='+start.data.uploadId,{body:Buffer.alloc(13),offset:state.data.offset});assert.equal(last.data.offset,CHUNK+13);
 assert.equal((await f.request('/complete?uploadId='+start.data.uploadId,{body:{allowTikTokReshare:true}})).data.complete,true);
});
async function makePng(){return (await promisify(execFile)('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=640x480','-frames:v','1','-threads','1','-f','image2pipe','-vcodec','png','pipe:1'],{encoding:'buffer',maxBuffer:2000000})).stdout;}
function streamedImage(png,total){return {body:(async function*(){yield png;let left=total-png.length;const block=Buffer.alloc(CHUNK);while(left>0){const count=Math.min(left,block.length);yield block.subarray(0,count);left-=count;}})()};}
test('real decoder renders a preview from a streamed 300 MB original without altering it',async()=>{
 const png=await makePng();const image=await photoJpeg(streamedImage(png,MAX_PHOTO_BYTES));assert.ok(matchesSignature(image,'image/jpeg'));assert.ok(image.length<20*1024*1024);
 const before=(await fs.readdir(os.tmpdir())).filter(n=>n.startsWith('community-photo-')).sort();
 await assert.rejects(photoJpeg(streamedImage(png,MAX_PHOTO_BYTES+1)),/MEDIA_TOO_LARGE/);
 const after=(await fs.readdir(os.tmpdir())).filter(n=>n.startsWith('community-photo-')).sort();assert.deepEqual(after,before);
});
test('large image list exposes its size, preview is authenticated and original bytes stay available',async t=>{
 const png=await makePng(),db=fakeDB(),id='c'.repeat(32),token='fixture-session';
 db.records.set('community_sessions/'+hashSessionToken(token),{memberId:MEMBER,expiresAt:Date.now()+60000});db.records.set('community_members/'+MEMBER,{displayName:'Fixture reader'});
 db.records.set('community_discussion_threads/'+THREAD+'/media/'+id,{driveFileId:'original',mimeType:'image/png',size:300000000,ownerId:MEMBER,author:'Fixture reader',createdAt:1});
 let downloads=0;const app=express();app.use((req,res,next)=>{req.cookies={community_session:req.get('X-Test-Session')};next();});registerCommunityDriveMedia(app,{firestore:db,drive:{async download(file){assert.equal(file,'original');downloads++;return new Response(png,{headers:{'Content-Length':String(png.length)}});}}});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port+'/community/discussions/media';
 const denied=await fetch(base+'/file?threadId='+THREAD+'&id='+id+'&preview=1');assert.equal(denied.status,401);assert.equal(downloads,0);
 const headers={'X-Test-Session':token};const list=await(await fetch(base+'?threadId='+THREAD,{headers})).json();assert.equal(list.media[0].size,300000000);
 const preview=await fetch(base+'/file?threadId='+THREAD+'&id='+id+'&preview=1',{headers});assert.equal(preview.status,200);assert.match(preview.headers.get('content-type'),/image\/jpeg/);assert.ok(matchesSignature(Buffer.from(await preview.arrayBuffer()),'image/jpeg'));
 const original=await fetch(base+'/file?threadId='+THREAD+'&id='+id,{headers});assert.match(original.headers.get('content-type'),/image\/png/);assert.deepEqual(Buffer.from(await original.arrayBuffer()),png);
});
