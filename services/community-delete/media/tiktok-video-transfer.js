'use strict';
const CHUNK=8*1024*1024;
function plan(size){if(!Number.isSafeInteger(size)||size<=0||size>4000000000)throw Error('INVALID_VIDEO');const chunkSize=Math.min(size,CHUNK);return {source:'FILE_UPLOAD',video_size:size,chunk_size:chunkSize,total_chunk_count:Math.max(1,Math.floor(size/chunkSize))};}
async function transfer({url,media,drive,fetchImpl=fetch}){
 const target=new URL(url);if(target.protocol!=='https:'||!/(^|\.)tiktokapis\.(com|us)$/.test(target.hostname)||target.username||target.password)throw Error('INVALID_UPLOAD_URL');
 const p=plan(media.size);
 for(let index=0;index<p.total_chunk_count;index++){
  const start=index*p.chunk_size,end=index===p.total_chunk_count-1?media.size-1:start+p.chunk_size-1;
  const source=await drive.download(media.driveFileId,`bytes=${start}-${end}`);
  if(source.status!==206||source.headers.get('content-range')!==`bytes ${start}-${end}/${media.size}`)throw Error('VIDEO_TRANSFER_FAILED');
  const bytes=Buffer.from(await source.arrayBuffer());if(bytes.length!==end-start+1)throw Error('VIDEO_TRANSFER_FAILED');
  const response=await fetchImpl(url,{method:'PUT',headers:{'Content-Type':media.mimeType,'Content-Length':String(bytes.length),'Content-Range':`bytes ${start}-${end}/${media.size}`},body:bytes,redirect:'error',signal:AbortSignal.timeout(120000)});
  if(response.status!==(index===p.total_chunk_count-1?201:206))throw Error('VIDEO_TRANSFER_FAILED');
 }
}
module.exports={plan,transfer};
