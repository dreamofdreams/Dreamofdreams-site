'use strict';

const crypto = require('crypto');
const {prepareActivity}=require('./community-notifications');
const express = require('express');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { cors, memberForSession } = require('./community-discussions');
const { photoJpeg } = require('./media-validation');

const ROOT = '/community/discussions/media';
const FILE = ROOT + '/file';
const THREAD_ID = /^[a-f0-9]{32}$/;
const MEDIA_ID = /^[a-f0-9]{32}$/;
const MAX_BYTES = 20 * 1024 * 1024;
const FOLDER_ID = '1eGb76Ila4gmE036tX9wyNeqB7LXPHPVC';
const MIME = Object.freeze({
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
    'video/mp4': '.mp4', 'video/webm': '.webm'
});

function matchesSignature(data, type) {
    if (!Buffer.isBuffer(data) || data.length < 12) return false;
    if (type === 'image/jpeg') return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    if (type === 'image/png') return data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
    if (type === 'image/webp') return data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
    if (type === 'video/mp4') return data.toString('ascii', 4, 8) === 'ftyp';
    if (type === 'video/webm') return data.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'));
    return false;
}

function createDriveStore(fetchImpl = fetch) {
    let credential;
    async function accessToken() {
        if (credential && credential.expiry > Date.now() + 60_000) return credential.token;
        const metadata = { 'Metadata-Flavor': 'Google' };
        const [identity, metadataToken] = await Promise.all([
            fetchImpl('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email',
                { headers: metadata, signal: AbortSignal.timeout(10000) }),
            fetchImpl('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
                { headers: metadata, signal: AbortSignal.timeout(10000) })
        ]);
        if (!identity.ok || !metadataToken.ok) throw new Error('DRIVE_CREDENTIALS_UNAVAILABLE');
        const email = (await identity.text()).trim();
        const bearer = (await metadataToken.json()).access_token;
        if (!/^[\w.+-]+@[\w.-]+\.iam\.gserviceaccount\.com$/.test(email) || !bearer) {
            throw new Error('DRIVE_CREDENTIALS_UNAVAILABLE');
        }
        const url = 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' +
            encodeURIComponent(email) + ':generateAccessToken';
        const response = await fetchImpl(url, {
            method: 'POST', headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
            body: JSON.stringify({ scope: ['https://www.googleapis.com/auth/drive'], lifetime: '3600s' }),
            signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) throw new Error('DRIVE_CREDENTIALS_UNAVAILABLE');
        const result = await response.json();
        if (!result.accessToken) throw new Error('DRIVE_CREDENTIALS_UNAVAILABLE');
        credential = { token: result.accessToken, expiry: Date.parse(result.expireTime) || Date.now() + 300_000 };
        return credential.token;
    }

    function sessionUrl(url) { const u=new URL(url); if(u.protocol!=='https:' || !['www.googleapis.com','content.googleapis.com'].includes(u.hostname) || !u.pathname.startsWith('/upload/drive/')) throw Error('INVALID_UPLOAD_SESSION'); return u.toString(); }
    async function uploadResult(response,total,type) {
        if(response.status===308) { const range=response.headers.get('range'); const match=/^bytes=0-(\d+)$/.exec(range||''); const offset=match?Number(match[1])+1:0; if(!Number.isSafeInteger(offset)||offset>total)throw Error('INVALID_UPLOAD_OFFSET');return {offset}; }
        if(response.status===404)throw Error('UPLOAD_EXPIRED');
        if(!response.ok)throw Error('DRIVE_UPLOAD_FAILED');
        const v=await response.json();if(!v.id||v.mimeType!==type||Number(v.size)!==total||!v.parents?.includes(FOLDER_ID))throw Error('DRIVE_UPLOAD_INCOMPLETE');return {offset:total,fileId:v.id};
    }
    return {
        async begin(id,type,size) {
            const response=await fetchImpl('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,size,mimeType,parents',{method:'POST',headers:{Authorization:'Bearer '+await accessToken(),'Content-Type':'application/json','X-Upload-Content-Type':type,'X-Upload-Content-Length':String(size)},body:JSON.stringify({name:id+MIME[type],mimeType:type,parents:[FOLDER_ID]}),signal:AbortSignal.timeout(20000)});
            if(!response.ok)throw Error('DRIVE_UPLOAD_FAILED');return sessionUrl(response.headers.get('location'));
        },
        async uploadStatus(url,total,type) {const r=await fetchImpl(sessionUrl(url),{method:'PUT',headers:{Authorization:'Bearer '+await accessToken(),'Content-Length':'0','Content-Range':'bytes */'+total},body:Buffer.alloc(0),redirect:'manual',signal:AbortSignal.timeout(20000)});return uploadResult(r,total,type);},
        async uploadChunk(url,bytes,offset,total,type) {const r=await fetchImpl(sessionUrl(url),{method:'PUT',headers:{Authorization:'Bearer '+await accessToken(),'Content-Type':type,'Content-Length':String(bytes.length),'Content-Range':'bytes '+offset+'-'+(offset+bytes.length-1)+'/'+total},body:bytes,redirect:'manual',signal:AbortSignal.timeout(120000)});return uploadResult(r,total,type);},
        async upload(id, type, bytes) {
            const metadata = { name: id + MIME[type], mimeType: type, parents: [FOLDER_ID] };
            const credential = await accessToken();
            const start = await fetchImpl('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,size,mimeType,parents', {
                method: 'POST', headers: {
                    Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json; charset=UTF-8',
                    'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(bytes.length)
                }, body: JSON.stringify(metadata), signal: AbortSignal.timeout(15000)
            });
            if (!start.ok) throw new Error('DRIVE_UPLOAD_FAILED');
            const location = start.headers.get('location');
            if (!location || !['www.googleapis.com', 'content.googleapis.com'].includes(new URL(location).hostname) ||
                new URL(location).protocol !== 'https:') throw new Error('DRIVE_UPLOAD_SESSION_INVALID');
            const response = await fetchImpl(location, {
                method: 'PUT', headers: {
                    Authorization: 'Bearer ' + credential, 'Content-Type': type,
                    'Content-Length': String(bytes.length),
                    'Content-Range': `bytes 0-${bytes.length - 1}/${bytes.length}`
                }, body: bytes, signal: AbortSignal.timeout(120000)
            });
            if (!response.ok) throw new Error('DRIVE_UPLOAD_FAILED');
            const result = await response.json();
            if (!result.id || result.mimeType !== type || !result.parents?.includes(FOLDER_ID) ||
                Number(result.size) !== bytes.length) throw new Error('DRIVE_UPLOAD_INCOMPLETE');
            return result.id;
        },
        async download(id, range) {
            const url = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media&supportsAllDrives=true';
            const response = await fetchImpl(url, {
                headers: { Authorization: 'Bearer ' + await accessToken(), ...(range ? { Range: range } : {}) },
                signal: AbortSignal.timeout(3600000)
            });
            if (![200, 206].includes(response.status) || !response.body) throw new Error('DRIVE_DOWNLOAD_FAILED');
            return response;
        },
        async remove(id) {
            const response = await fetchImpl('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?supportsAllDrives=true', {
                method: 'PATCH', headers: { Authorization: 'Bearer ' + await accessToken(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ trashed: true }),
                signal: AbortSignal.timeout(10000)
            });
            if (!response.ok) throw new Error('DRIVE_CLEANUP_FAILED');
        }
    };
}

function registerCommunityDriveMedia(app, { firestore, drive = createDriveStore() }) {
    async function guard(req, res, write = false) {
        if (!cors(req, res, write)) { res.sendStatus(403); return null; }
        res.set('Cache-Control', 'private, no-store');
        const member = await memberForSession(req, firestore);
        if (!member) res.status(401).json({ error: 'LOGIN_REQUIRED' });
        return member;
    }
    require('./delete-content').registerMediaDeletion(app, {firestore, drive, guard});
    function error(res) { return res.status(503).json({ error: 'MEDIA_UNAVAILABLE' }); }
    const preflight = (req, res) => {
        if (!cors(req, res, true)) return res.sendStatus(403);
        res.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        res.set('Access-Control-Allow-Headers', 'Content-Type, X-Media-Type, X-Discussion-Thread, X-Allow-TikTok-Reshare, Range');
        return res.sendStatus(204);
    };
    for (const path of [ROOT, FILE]) app.options(path, preflight);

    app.get(ROOT, async (req, res) => {
        try {
            const member = await guard(req, res);
            if (!member) return;
            const threadId = req.query.threadId;
            if (typeof threadId !== 'string' || !THREAD_ID.test(threadId)) return res.status(400).json({ error: 'INVALID_THREAD' });
            const thread = firestore.collection('community_discussion_threads').doc(threadId);
            if (!(await thread.get()).exists) return res.status(404).json({ error: 'THREAD_NOT_FOUND' });
            const files = await thread.collection('media').orderBy('createdAt', 'desc').limit(25).get();
            return res.json({ media: files.docs.filter(doc => !doc.data().deletedAt).map(doc => ({ id: doc.id, type: doc.data().mimeType, size: doc.data().size,
                canDelete: doc.data().ownerId === member.id, author: doc.data().author, ownerId: doc.data().ownerId,
                allowTikTokReshare: doc.data().allowTikTokReshare, createdAt: doc.data().createdAt })) });
        } catch (_) { return error(res); }
    });

    app.post(ROOT, express.raw({ type: 'application/octet-stream', limit: MAX_BYTES }), async (req, res) => {
        let fileId;
        try {
            const member = await guard(req, res, true);
            if (!member) return;
            const threadId = req.get('X-Discussion-Thread');
            const type = req.get('X-Media-Type');
            const choice = req.get('X-Allow-TikTok-Reshare');
            if (!THREAD_ID.test(threadId || '') || !Object.hasOwn(MIME, type) ||
                !['true', 'false'].includes(choice) || !matchesSignature(req.body, type) ||
                req.body.length > MAX_BYTES) return res.status(400).json({ error: 'INVALID_MEDIA' });
            const now = Date.now();
            const id = crypto.randomBytes(16).toString('hex');
            const thread = firestore.collection('community_discussion_threads').doc(threadId);
            const limit = firestore.collection('community_discussion_limits').doc(member.id);
            let missing = false;
            let throttled = false;
            await firestore.runTransaction(async tx => {
                const [parent, last] = await Promise.all([tx.get(thread), tx.get(limit)]);
                if (!parent.exists) { missing = true; return; }
                if (last.exists && now - last.data().lastMediaAt < 20000) { throttled = true; return; }
                tx.set(limit, { lastMediaAt: now }, { merge: true });
            });
            if (missing) return res.status(404).json({ error: 'THREAD_NOT_FOUND' });
            if (throttled) return res.status(429).json({ error: 'PLEASE_WAIT' });
            fileId = await drive.upload(id, type, req.body);
            const doc = thread.collection('media').doc(id);
            await firestore.runTransaction(async tx=>{
                const parent=await tx.get(thread);if(!parent.exists)throw Error('THREAD_NOT_FOUND');
                const notify=await prepareActivity(tx,firestore,{parent,threadId,eventId:'media_'+id,actor:member,kind:type.startsWith('image/')?'photo':'video',createdAt:now});
                tx.create(doc,{driveFileId:fileId,mimeType:type,size:req.body.length,ownerId:member.id,author:member.displayName,allowTikTokReshare:choice==='true',createdAt:now});
                notify();
            });
            fileId = null;
            return res.status(201).json({ media: { id, type, author: member.displayName,
                allowTikTokReshare: choice === 'true', createdAt: now } });
        } catch (_) {
            if (fileId) await drive.remove(fileId).catch(() => {});
            return error(res);
        }
    });

    app.get(FILE, async (req, res) => {
        try {
            if (!await guard(req, res)) return;
            const id = req.query.id;
            const threadId = req.query.threadId;
            if (typeof id !== 'string' || !MEDIA_ID.test(id) || typeof threadId !== 'string' ||
                !THREAD_ID.test(threadId)) return res.status(400).json({ error: 'INVALID_MEDIA' });
            const record = await firestore.collection('community_discussion_threads').doc(threadId).collection('media').doc(id).get();
            if (!record.exists || record.data().deletedAt) return res.status(404).json({ error: 'MEDIA_NOT_FOUND' });
            const { driveFileId, mimeType, size } = record.data();
            if (!Object.hasOwn(MIME, mimeType) || typeof driveFileId !== 'string') return error(res);
            // Original remains private in Drive; return a bounded preview for large inline photos.
            if (req.query.preview === '1' && mimeType.startsWith('image/') && size > MAX_BYTES) {
                const image = await photoJpeg(await drive.download(driveFileId));
                res.set('X-Content-Type-Options', 'nosniff');
                return res.type('image/jpeg').send(image);
            }
            const range = req.get('Range');
            if (range && !/^bytes=\d+-\d*$/.test(range)) return res.sendStatus(416);
            // Keep video range responses below the gateway response-size limit.
            let deliveryRange = range;
            if (mimeType.startsWith('video/') && range) {
                const [start, end] = range.slice(6).split('-').map(value => value === '' ? null : Number(value));
                if (!Number.isSafeInteger(start) || (end !== null && (!Number.isSafeInteger(end) || end < start))) return res.sendStatus(416);
                deliveryRange = 'bytes=' + start + '-' + Math.min(end ?? Infinity, start + 4 * 1024 * 1024 - 1);
            }
            const response = await drive.download(driveFileId, deliveryRange);
            res.status(response.status);
            res.set('Content-Type', mimeType);
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('Accept-Ranges', 'bytes');
            for (const header of ['content-range', 'content-length']) {
                const value = response.headers.get(header);
                if (value) res.set(header, value);
            }
            await pipeline(Readable.fromWeb(response.body), res);
        } catch (_) { if (!res.headersSent) return error(res); res.destroy(); }
    });
}

module.exports = { registerCommunityDriveMedia, createDriveStore, matchesSignature, MAX_BYTES };

