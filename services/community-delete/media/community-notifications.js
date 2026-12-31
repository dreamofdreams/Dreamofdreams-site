'use strict';
const {isValidMemberId}=require('./community-identity');
const ID=/^(?:reply|media)_[a-f0-9]{32}$/;
const THREAD=/^[a-f0-9]{32}$/;
const PAGE_SIZE=20;
const stateRef=(db,id)=>db.collection('community_members').doc(id).collection('notification_state').doc('activity');
const listRef=(db,id)=>db.collection('community_members').doc(id).collection('notifications');
const safeCount=value=>Number.isSafeInteger(value)&&value>=0?value:0;

// Call before the transaction makes any writes. The returned function queues the event and count atomically.
async function prepareActivity(tx,db,{parent,threadId,eventId,actor,kind,createdAt}){
 const owner=parent?.data()?.authorId;
 if(!parent?.exists||!isValidMemberId(owner)||owner===actor.id||!THREAD.test(threadId)||!ID.test(eventId)||!['reply','photo','video'].includes(kind))return ()=>{};
 const event=listRef(db,owner).doc(eventId),state=stateRef(db,owner);
 const [previous,count]=await Promise.all([tx.get(event),tx.get(state)]);
 if(previous.exists)return ()=>{};
 const title=String(parent.data().title||'Your topic').slice(0,120);
 return ()=>{
  tx.create(event,{threadId,title,actor:String(actor.displayName||'A community member').slice(0,100),kind,createdAt,readAt:null});
  tx.set(state,{unreadCount:safeCount(count.data()?.unreadCount)+1,updatedAt:createdAt},{merge:true});
 };
}

function registerNotifications(app,{firestore,guard}){
 const ROOT='/community/notifications';
 app.options([ROOT,ROOT+'/read'],(req,res)=>{
  if(req.get('Origin')!=='https://dreamofdreams.com')return res.sendStatus(403);
  res.vary('Origin');res.set('Access-Control-Allow-Origin','https://dreamofdreams.com');res.set('Access-Control-Allow-Credentials','true');
  res.set('Access-Control-Allow-Methods','GET, POST, OPTIONS');res.set('Access-Control-Allow-Headers','Content-Type');res.sendStatus(204);
 });
 app.get(ROOT,async(req,res)=>{
  try{
   const member=await guard(req,res,false);if(!member)return;
   const state=await stateRef(firestore,member.id).get();
   const unreadCount=safeCount(state.data()?.unreadCount);
   if(req.query.summary==='1')return res.json({unreadCount});
   let query=listRef(firestore,member.id).orderBy('createdAt','desc');
   if(req.query.before!==undefined){
    if(typeof req.query.before!=='string'||!ID.test(req.query.before))return res.status(400).json({error:'INVALID_CURSOR'});
    const before=await listRef(firestore,member.id).doc(req.query.before).get();
    if(!before.exists)return res.status(400).json({error:'INVALID_CURSOR'});
    query=query.startAfter(before);
   }
   const page=await query.limit(PAGE_SIZE).get();
   const notifications=page.docs.map(doc=>{const v=doc.data();return {id:doc.id,threadId:v.threadId,title:v.title,actor:v.actor,kind:v.kind,createdAt:v.createdAt,read:v.readAt!==null&&v.readAt!==undefined};});
   return res.json({unreadCount,notifications,nextCursor:page.docs.length===PAGE_SIZE?page.docs[page.docs.length-1].id:null});
  }catch(_){return res.status(503).json({error:'NOTIFICATIONS_UNAVAILABLE'});}
 });
 app.post(ROOT+'/read',async(req,res)=>{
  try{
   const member=await guard(req,res,true);if(!member)return;
   if(!req.is('application/json'))return res.status(415).json({error:'UNSUPPORTED_MEDIA_TYPE'});
   const ids=req.body?.ids;
   if(!Array.isArray(ids)||!ids.length||ids.length>50||ids.some(id=>typeof id!=='string'||!ID.test(id)))return res.status(400).json({error:'INVALID_NOTIFICATIONS'});
   const refs=[...new Set(ids)].map(id=>listRef(firestore,member.id).doc(id)),state=stateRef(firestore,member.id);
   let unreadCount=0;
   await firestore.runTransaction(async tx=>{
    const [count,...items]=await Promise.all([tx.get(state),...refs.map(ref=>tx.get(ref))]);
    const unread=items.map((item,index)=>({item,ref:refs[index]})).filter(({item})=>item.exists&&item.data().readAt==null);
    unreadCount=Math.max(0,safeCount(count.data()?.unreadCount)-unread.length);
    for(const {ref} of unread)tx.update(ref,{readAt:Date.now()});
    if(unread.length)tx.set(state,{unreadCount,updatedAt:Date.now()},{merge:true});
   });
   return res.json({unreadCount});
  }catch(_){return res.status(503).json({error:'NOTIFICATIONS_UNAVAILABLE'});}
 });
}
module.exports={prepareActivity,registerNotifications,stateRef,listRef};
