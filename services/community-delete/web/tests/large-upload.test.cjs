'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const source=fs.readFileSync(path.resolve(__dirname,'../public/community/discussions/large-upload.js'),'utf8');
function fixture(){
 const storage=new Map(),calls=[];let offset=0,size=0,id='fixture',completed=false;
 const state=()=>({uploadId:id,size,offset,chunkSize:5*1024*1024,complete:completed,readyToFinish:offset===size});
 const context={crypto:crypto.webcrypto,AbortSignal,DOMException,setTimeout,sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},fetch:async(url,options)=>{
  if(options.signal?.aborted)throw new DOMException('Paused','AbortError');
  calls.push({url,body:options.body});assert.equal(options.credentials,'include');
  if(url.endsWith('/start')){const b=JSON.parse(options.body);size=b.size;}
  else if(url.includes('/chunk?')){assert.equal(Number(options.headers['X-Upload-Offset']),offset);offset+=options.body.size;}
  else if(url.includes('/complete?'))completed=true;
  return {ok:true,status:200,json:async()=>state()};
 }};
 vm.runInNewContext(source,context);
 return {context,storage,calls,state};
}
function file(size,type){return {size,type,lastModified:123,name:type.startsWith('image/')?'large.png':'clip.mp4',slice:(start,end)=>new Blob([Buffer.alloc(Math.max(0,Math.min(end,size)-start))])};}
test('300 MB photo pauses and resumes through 5 MiB requests without restarting the upload',async()=>{
 const f=fixture(),controller=new AbortController(),image=file(300000000,'image/png');
 assert.equal(f.context.DODLargeMediaUpload,f.context.DODLargeVideoUpload);
 const options={file:image,type:image.type,threadId:'a'.repeat(32),allowTikTokReshare:true};
 await assert.rejects(f.context.DODLargeMediaUpload({...options,signal:controller.signal,onProgress:sent=>{if(sent>0)controller.abort();}}),{name:'AbortError'});
 assert.ok(f.storage.size);assert.equal(f.state().offset,5*1024*1024);
 const result=await f.context.DODLargeMediaUpload(options);assert.equal(result.complete,true);assert.equal(result.offset,300000000);assert.equal(f.storage.size,0);
 assert.equal(f.calls.filter(c=>c.url.endsWith('/start')).length,1);
 assert.ok(f.calls.some(c=>c.url.includes('/status?')));
 assert.ok(f.calls.filter(c=>c.url.includes('/chunk?')).every(c=>c.body.size<=5*1024*1024));
 assert.equal(JSON.parse(f.calls.find(c=>c.url.endsWith('/start')).body).type,'image/png');
});
test('video uploads retain their established resume-key prefix and compatibility export',async()=>{
 const f=fixture(),controller=new AbortController(),video=file(10000000,'video/mp4');
 await assert.rejects(f.context.DODLargeVideoUpload({file:video,type:video.type,threadId:'b'.repeat(32),allowTikTokReshare:false,signal:controller.signal,onProgress:sent=>{if(sent>0)controller.abort();}}),{name:'AbortError'});
 assert.ok([...f.storage.keys()][0].startsWith('dod-video-upload:'));
});
