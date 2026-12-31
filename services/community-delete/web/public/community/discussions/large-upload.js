'use strict';
(function(root){
 const BASE='/community/dashboard/api/discussions/media/upload',memory=new Map();
 function save(key,value){if(value===null)memory.delete(key);else memory.set(key,value);try{if(value===null)root.sessionStorage.removeItem(key);else root.sessionStorage.setItem(key,JSON.stringify(value));}catch(_){}}
 function read(key){if(memory.has(key))return memory.get(key);try{return JSON.parse(root.sessionStorage.getItem(key)||'null');}catch(_){return null;}}
 async function request(path,options={},signal){const timeout=AbortSignal.timeout(150000),response=await root.fetch(BASE+path,{credentials:'include',cache:'no-store',...options,signal:signal?AbortSignal.any([signal,timeout]):timeout});let value;try{value=await response.json();}catch(_){throw Error('UPLOAD_UNAVAILABLE');}if(!response.ok)throw Error(response.status===401?'LOGIN_REQUIRED':value.error||'UPLOAD_UNAVAILABLE');return value;}
 async function upload({file,type,threadId,allowTikTokReshare,onProgress,signal}){
  const head=await file.slice(0,65536).arrayBuffer(),hash=Array.from(new Uint8Array(await root.crypto.subtle.digest('SHA-256',head)),x=>x.toString(16).padStart(2,'0')).join('');
  const key=(type.startsWith('image/')?'dod-image-upload:':'dod-video-upload:')+threadId+':'+file.size+':'+file.lastModified+':'+hash;
  let entry=read(key),state;
  if(entry){try{state=await request('/status?uploadId='+encodeURIComponent(entry.id),{},signal);}catch(e){if(['FORBIDDEN','UPLOAD_EXPIRED'].includes(e.message)){save(key,null);entry=null;}else throw e;}}
  if(!entry){state=await request('/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({threadId,type,size:file.size,allowTikTokReshare})},signal);entry={id:state.uploadId};save(key,entry);}
  if(state.size!==file.size||!Number.isSafeInteger(state.offset)||state.offset<0||state.offset>file.size)throw Error('UPLOAD_UNAVAILABLE');
  let errors=0,busyChecks=0;
  while(state.offset<file.size&&!state.complete){
   if(signal?.aborted)throw new DOMException('Upload paused','AbortError');
   onProgress?.(state.offset,file.size);
   if(state.busy){if(++busyChecks>180)throw Error('UPLOAD_BUSY');await new Promise(r=>setTimeout(r,1000));state=await request('/status?uploadId='+entry.id,{},signal);continue;}
   busyChecks=0;const offset=state.offset,chunk=file.slice(offset,Math.min(offset+state.chunkSize,file.size));
   try{state=await request('/chunk?uploadId='+entry.id,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Upload-Offset':String(offset)},body:chunk},signal);if(state.offset<=offset&&!state.readyToFinish)throw Error('UPLOAD_UNAVAILABLE');errors=0;}catch(e){if(signal?.aborted||e.message==='LOGIN_REQUIRED'||e.message==='UPLOAD_EXPIRED')throw e;if(++errors>3)throw e;await new Promise(r=>setTimeout(r,1000*errors));state=await request('/status?uploadId='+entry.id,{},signal);}
  }
  if(!state.complete)state=await request('/complete?uploadId='+entry.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({allowTikTokReshare})},signal);
  if(state.complete!==true)throw Error('UPLOAD_INCOMPLETE');save(key,null);onProgress?.(file.size,file.size);return state;
 }
 root.DODLargeMediaUpload=upload;
 root.DODLargeVideoUpload=upload;
})(typeof window!=='undefined'?window:globalThis);
