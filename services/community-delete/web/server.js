'use strict';
const {Readable}=require('node:stream'),{pipeline}=require('node:stream/promises');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const ORIGIN='https://dod-social-auth-gateway-190c9rby.uc.gateway.dev';
const SITE_ORIGIN='https://dreamofdreams.com';
const routes=new Map([
 ['/auth/me',['GET']],['/auth/logout',['POST']],['/email/login',['POST']],['/email/signup',['POST']],
 ['/email/password-reset/request',['POST']],['/email/password-reset/confirm',['POST']],
 ['/notifications',['GET']],['/notifications/read',['POST']],
 ['/reviews',['GET','POST']],['/reviews/me',['GET','DELETE']],
 ['/discussions/threads',['GET','POST']],['/discussions/threads/content',['DELETE']],['/discussions/replies',['GET','POST','DELETE']],
 ['/discussions/media',['GET','POST','DELETE']],['/discussions/media/file',['GET']],
 ['/discussions/media/upload/start',['POST']],['/discussions/media/upload/chunk',['POST']],
 ['/discussions/media/upload/status',['GET']],['/discussions/media/upload/complete',['POST']],
 ['/discussions/tiktok/capabilities',['GET']],['/discussions/tiktok/creator',['GET']],
 ['/discussions/tiktok/posts',['GET','POST']],['/discussions/tiktok/posts/status',['GET']]
]);
const allowedAssets=new Set(['community/activity.js','community/activity.css','website-analytics.js','community/community.css','community/dashboard.css','community/community-email-auth.css','community/community.js','community/community-email-auth.js','community/auth-choice.js','community/discussions/discussions.css','community/discussions/discussions.js','community/discussions/large-upload.js','book-reviews.css','book-reviews.js']);
function respond(res,status,message){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:message}));}
function sessionCookie(raw){return typeof raw==='string'?raw.split(';').map(s=>s.trim()).filter(s=>/^community_session=[A-Za-z0-9_-]{1,4096}$/.test(s)).join('; '):'';}
function createServer(fetchImpl=fetch){return http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,ORIGIN);
  if(url.pathname==='/health'){res.writeHead(200,{'Content-Type':'application/json'});return res.end('{"status":"ok","service":"community-web"}');}
  if(url.pathname.startsWith('/community/dashboard/api/')){
   const route=url.pathname.slice('/community/dashboard/api'.length);
   if(!routes.has(route)||!routes.get(route).includes(req.method))return respond(res,404,'Not found.');
   if(req.method!=='GET'&&req.headers.origin!==ORIGIN)return respond(res,403,'Request origin is not allowed.');
   const headers={Accept:'application/json',Origin:SITE_ORIGIN};
   const cookie=sessionCookie(req.headers.cookie);if(cookie)headers.Cookie=cookie;
   for(const name of ['content-type','x-media-type','x-discussion-thread','x-allow-tiktok-reshare','range','x-upload-offset'])if(req.headers[name])headers[name]=req.headers[name];
   let body;
   if(req.method!=='GET'){
    const chunks=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>21*1024*1024)return respond(res,413,'Request is too large.');chunks.push(chunk);}
    body=Buffer.concat(chunks);
   }
   const disconnected=new AbortController();res.on('close',()=>disconnected.abort());
   const upstream=await fetchImpl(ORIGIN+'/community'+route+url.search,{method:req.method,headers,body,redirect:'manual',signal:AbortSignal.any([disconnected.signal,AbortSignal.timeout(route==='/discussions/media/file'?600000:route.startsWith('/discussions/media')||route==='/discussions/tiktok/posts'?150000:20000)])});
   res.statusCode=upstream.status;res.setHeader('Cache-Control','no-store');
   for(const name of ['content-type','content-disposition','retry-after','content-range','accept-ranges','content-length']){const value=upstream.headers.get(name);if(value)res.setHeader(name,value);}
   const cookies=upstream.headers.getSetCookie?upstream.headers.getSetCookie().filter(v=>v.startsWith('community_session=')):[];
   if(cookies.length)res.setHeader('Set-Cookie',cookies);
   if(upstream.status===204)return res.end();
   if(upstream.body){await pipeline(Readable.fromWeb(upstream.body),res);return;}
   return res.end();
  }
  let file;
  if(['/community/dashboard','/community/dashboard/'].includes(url.pathname))file='community/index.html';
  else if(['/community/dashboard/discussions','/community/dashboard/discussions/'].includes(url.pathname))file='community/discussions/index.html';
  else if(url.pathname.startsWith('/community/dashboard/assets/')){const name=url.pathname.slice('/community/dashboard/assets/'.length);if(allowedAssets.has(name))file=name;}
  if(!file||req.method!=='GET')return respond(res,404,'Not found.');
  const mime=file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8';
  res.writeHead(200,{'Content-Type':mime,'Cache-Control':file.endsWith('.html')?'no-store':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'});
  res.end(fs.readFileSync(path.join(__dirname,'public',file)));
 }catch(_){if(res.headersSent||res.destroyed){res.destroy();return;}respond(res,502,'The community service could not complete this request. Please try again.');}
});}
if(require.main===module)createServer().listen(process.env.PORT||8080,'0.0.0.0');
module.exports={createServer,sessionCookie};
