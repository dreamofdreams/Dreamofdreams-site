'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),Module=require('node:module');
const runtime=process.env.DOD_ACTIVITY_RUNTIME||path.resolve(__dirname,'..');
const {apiError,failureDetails}=require(path.join(runtime,'tiktok-errors'));
const {hashSessionToken}=require(path.join(runtime,'community-auth')),security=require(path.join(runtime,'share-security'));
const MASTER='local-test-master-not-a-real-secret',MEMBER='member_'+'a'.repeat(64),THREAD='b'.repeat(32),MEDIA='c'.repeat(32);
// Replace only the local video probe/transfer: no media is uploaded or published by these tests.
const originalLoad=Module._load;
Module._load=function(name,parent,...args){if(parent?.filename===path.join(runtime,'server.js')){if(name==='./media-validation')return {videoDuration:async()=>10};if(name==='./tiktok-video-transfer')return {plan:()=>({source:'FILE_UPLOAD'}),transfer:async()=>{throw Error('VIDEO_TRANSFER_FAILED');}};}return originalLoad.call(this,name,parent,...args);};
const {createApp}=require(path.join(runtime,'server'));Module._load=originalLoad;
function database(){
 const records=new Map();
 const ref=p=>({path:p,id:p.split('/').pop(),collection:n=>collection(p+'/'+n),get:async()=>({exists:records.has(p),data:()=>records.get(p)}),set:async v=>records.set(p,v),update:async v=>records.set(p,{...records.get(p),...v})});
 const collection=p=>({doc:id=>ref(p+'/'+id)});
 return {records,collection,runTransaction:async fn=>fn({get:r=>r.get(),create:(r,v)=>records.set(r.path,v),set:(r,v)=>records.set(r.path,v)})};
}
async function setup(t,{reject=false,unknown=false}={}){
 const db=database(),calls=[];
 db.records.set('community_members/'+MEMBER,{displayName:'Reader'});
 db.records.set('community_sessions/'+hashSessionToken('test-session'),{memberId:MEMBER,expiresAt:Date.now()+600000});
 db.records.set('community_discussion_threads/'+THREAD+'/media/'+MEDIA,{ownerId:MEMBER,mimeType:'video/mp4',size:24});
 db.records.set('community_tiktok_connections/'+MEMBER,{sealed:security.seal({access_token:'test-access',refresh_token:'test-refresh',open_id:'test-id',expiresAt:Date.now()+600000,scope:'video.publish,video.upload'},MASTER)});
 const app=createApp({db,drive:{},getSecret:async()=>MASTER,verified:true,fetchImpl:async(url,opts)=>{
  calls.push(url);
  if(url.endsWith('/creator_info/query/'))return Response.json({error:{code:'ok'},data:{privacy_level_options:['SELF_ONLY'],max_video_post_duration_sec:60}});
  if(url.endsWith('/video/init/')){if(unknown)throw Error('network timeout');return reject?Response.json({error:{code:'unaudited_client_can_only_post_to_private_accounts',log_id:'safe-log-123'}},{status:403}):Response.json({error:{code:'ok'},data:{publish_id:'test-publish',upload_url:'https://upload.invalid'}});}
  if(url.endsWith('/status/fetch/'))return Response.json({error:{code:'ok'},data:{status:'PUBLISH_COMPLETE'}});
  throw Error('Unexpected endpoint');
 }});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const request=async(route,body)=>{const res=await fetch('http://127.0.0.1:'+server.address().port+'/community/discussions/tiktok/'+route,{method:body?'POST':'GET',headers:{Cookie:'community_session=test-session',Origin:'https://dreamofdreams.com','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:res.status,data:await res.json()};};
 const body={threadId:THREAD,mediaId:MEDIA,mode:'DIRECT_POST',requestId:'local-test-request-001',caption:'Test',confirmed:true,privacyLevel:'SELF_ONLY',musicConsent:true,allowComments:false,allowDuet:false,allowStitch:false,isAigc:false,brandOrganic:false,brandContent:false};
 return {db,calls,request,body};
}
test('TikTok error metadata retains only bounded safe codes and correlation IDs',()=>{const e=apiError({error:{code:'scope_not_authorized',log_id:'safe-123'}},403);assert.deepEqual(failureDetails(e,'INITIALIZE'),{status:'REJECTED',failureStage:'INITIALIZE',failReason:'scope_not_authorized',tiktokLogId:'safe-123'});assert.equal(apiError({error:{code:'<script>secret',log_id:'unsafe\nvalue'}},400).tiktokLogId,undefined);assert.equal(apiError({},500).tiktokCode,'tiktok_api_error');});
test('initialization rejections preserve the exact safe reason and do not claim a transfer happened',async t=>{const f=await setup(t,{reject:true});const r=await f.request('posts',f.body);assert.equal(r.status,202);assert.equal(r.data.status,'REJECTED');assert.equal(r.data.failureStage,'INITIALIZE');assert.equal(r.data.failReason,'unaudited_client_can_only_post_to_private_accounts');const stored=f.db.records.get('community_tiktok_attempts/'+r.data.attemptId);assert.equal(stored.publishId,undefined);assert.equal(stored.failReason,r.data.failReason);const duplicate=await f.request('posts',f.body);assert.equal(duplicate.data.status,'REJECTED');assert.equal(f.calls.filter(u=>u.endsWith('/video/init/')).length,1);});
test('an unconfirmed initialization is reported without advising an automatic retry',async t=>{const f=await setup(t,{unknown:true});const r=await f.request('posts',f.body);assert.equal(r.data.status,'UNKNOWN');assert.equal(r.data.failReason,'initialization_unconfirmed');});
test('a failed transfer retains its publish ID so a read-only status check can reconcile completion',async t=>{const f=await setup(t);const r=await f.request('posts',f.body);assert.equal(r.data.status,'TRANSFER_FAILED');assert.equal(r.data.failureStage,'TRANSFER');const next=await f.request('posts/status?attemptId='+r.data.attemptId);assert.equal(next.data.status,'PUBLISH_COMPLETE');assert.equal(f.calls.filter(u=>u.endsWith('/video/init/')).length,1);assert.equal(f.calls.filter(u=>u.endsWith('/status/fetch/')).length,1);});
test('legacy failures without a publish ID are identified as initialization failures without starting another post',async t=>{const f=await setup(t);const id='d'.repeat(64);f.db.records.set('community_tiktok_attempts/'+id,{memberId:MEMBER,status:'TRANSFER_FAILED'});const r=await f.request('posts/status?attemptId='+id);assert.equal(r.data.failureStage,'INITIALIZE');assert.equal(f.calls.length,0);});

test('deleted community media cannot be reshared or served to TikTok',async t=>{
 const f=await setup(t);f.db.records.get('community_discussion_threads/'+THREAD+'/media/'+MEDIA).deletedAt=Date.now();
 assert.equal((await f.request('posts',f.body)).status,403);
 assert.equal((await f.request('creator?threadId='+THREAD+'&mediaId='+MEDIA)).status,403);assert.equal(f.calls.length,0);
});
