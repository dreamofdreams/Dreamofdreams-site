'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{execFile}=require('node:child_process'),{promisify}=require('node:util');
const {createWriteStream}=require('node:fs');
const {Readable,Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {MAX_PHOTO_BYTES}=require('./media-limits');
const run=promisify(execFile),MAX=20*1024*1024;
async function bytes(response){const chunks=[];let size=0;for await(const chunk of response.body){size+=chunk.length;if(size>MAX)throw Error('MEDIA_TOO_LARGE');chunks.push(chunk);}return Buffer.concat(chunks);}
async function withFile(body,action){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'community-media-'));const file=path.join(dir,'media');try{await fs.writeFile(file,body,{mode:0o600});return await action(file);}finally{await fs.rm(dir,{recursive:true,force:true});}}
// Spool originals to private temporary storage instead of buffering up to 300 MB in memory.
async function withPhotoFile(response,action){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'community-photo-')),file=path.join(dir,'media');
 let size=0;
 const bounded=new Transform({transform(chunk,encoding,done){size+=chunk.length;done(size>MAX_PHOTO_BYTES?Error('MEDIA_TOO_LARGE'):null,chunk);}});
 try{
  await pipeline(Readable.from(response.body),bounded,createWriteStream(file,{mode:0o600}));
  if(!size)throw Error('INVALID_PHOTO');
  return await action(file);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
async function photoJpeg(response){return withPhotoFile(response,async file=>{const {stdout}=await run('ffmpeg',['-v','error','-i',file,'-frames:v','1','-vf','scale=\'min(1080,iw)\':\'min(1080,ih)\':force_original_aspect_ratio=decrease','-f','image2pipe','-vcodec','mjpeg','-q:v','2','pipe:1'],{encoding:'buffer',maxBuffer:MAX,timeout:20000});if(!stdout.length)throw Error('INVALID_PHOTO');return stdout;});}
async function videoDuration(response){const probe=async file=>{const {stdout}=await run('ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type,codec_name,width,height,r_frame_rate','-of','json',file],{maxBuffer:64000,timeout:60000});const v=JSON.parse(stdout),stream=v.streams?.find(s=>s.codec_type==='video'),duration=Number(v.format?.duration);if(!stream||!['h264','hevc','vp8','vp9'].includes(stream.codec_name)||!Number.isFinite(duration)||duration<=0||duration>600||Math.min(stream.width,stream.height)<360||Math.max(stream.width,stream.height)>4096)throw Error('VIDEO_FORMAT');const [n,d]=stream.r_frame_rate.split('/').map(Number),fps=n/d;if(fps<23||fps>60)throw Error('VIDEO_FORMAT');return duration;};return typeof response==='string'?probe(response):withFile(await bytes(response),probe);}
module.exports={photoJpeg,videoDuration};
