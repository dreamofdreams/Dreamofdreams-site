'use strict';

const crypto = require('crypto');
const {prepareActivity,registerNotifications}=require('./community-notifications');
const { COMMUNITY_SESSION_COOKIE, hashSessionToken } = require('./community-auth');
const { isValidMemberId } = require('./community-identity');

const ORIGIN = 'https://dreamofdreams.com';
const THREADS = '/community/discussions/threads';
const REPLIES = '/community/discussions/replies';
const TOPICS = new Set(['reading-circle', 'worlds-and-wonder', 'creators-corner']);
const THREAD_ID = /^[a-f0-9]{32}$/;

function cleanText(value, max) {
    if (typeof value !== 'string' || value.length > max * 2) return null;
    const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    return text && text.length <= max ? text : null;
}

function cors(req, res, requireOrigin) {
    const origin = req.get('Origin');
    if (!origin) return !requireOrigin;
    if (origin !== ORIGIN) return false;
    res.vary('Origin');
    res.set('Access-Control-Allow-Origin', ORIGIN);
    res.set('Access-Control-Allow-Credentials', 'true');
    return true;
}

async function memberForSession(req, firestore) {
    const token = req.cookies && req.cookies[COMMUNITY_SESSION_COOKIE];
    if (typeof token !== 'string' || !token) return null;
    const session = await firestore.collection('community_sessions').doc(hashSessionToken(token)).get();
    if (!session.exists) return null;
    const record = session.data();
    if (!record || record.revoked || !Number.isSafeInteger(record.expiresAt) ||
        record.expiresAt <= Date.now() || !isValidMemberId(record.memberId)) return null;
    const member = await firestore.collection('community_members').doc(record.memberId).get();
    if (!member.exists) return null;
    const displayName = cleanText(member.data()?.displayName, 100);
    return displayName ? { id: record.memberId, displayName } : null;
}

function serialize(snapshot, member) {
    const value = snapshot.data();
    return {
        id: snapshot.id,
        author: value.author,
        body: value.deletedAt ? '' : value.body,
        deleted: !!value.deletedAt,
        canDelete: !value.deletedAt && value.authorId === member?.id,
        createdAt: value.createdAt,
        ...(value.title ? { title: value.title, topic: value.topic } : {})
    };
}

function registerCommunityDiscussions(app, { firestore }) {
    if (!app || !firestore || typeof firestore.runTransaction !== 'function') {
        throw new Error('INVALID_DISCUSSIONS_DEPENDENCIES');
    }

    async function guard(req, res, requireOrigin) {
        if (!cors(req, res, requireOrigin)) { res.sendStatus(403); return null; }
        res.set('Cache-Control', 'no-store');
        const member = await memberForSession(req, firestore);
        if (!member) res.status(401).json({ error: 'LOGIN_REQUIRED' });
        return member;
    }

    registerNotifications(app,{firestore,guard});
    require('./delete-content').registerTextDeletion(app, {firestore, guard, cors});

    const preflight = (req, res) => {
        if (!cors(req, res, true)) return res.sendStatus(403);
        res.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        res.set('Access-Control-Allow-Headers', 'Content-Type');
        res.set('Access-Control-Max-Age', '600');
        return res.sendStatus(204);
    };

    for (const path of [THREADS, REPLIES]) app.options(path, preflight);

    app.get(THREADS, async (req, res) => {
        try {
            const member = await guard(req, res, false);
            if (!member) return;
            if(req.query.threadId!==undefined){
                if(typeof req.query.threadId!=='string'||!THREAD_ID.test(req.query.threadId))return res.status(400).json({error:'INVALID_THREAD'});
                const topic=await firestore.collection('community_discussion_threads').doc(req.query.threadId).get();
                if(!topic.exists)return res.status(404).json({error:'THREAD_NOT_FOUND'});
                return res.json({threads:[serialize(topic, member)]});
            }
            const result = await firestore.collection('community_discussion_threads')
                .orderBy('createdAt', 'desc').limit(40).get();
            return res.json({ threads: result.docs.map(doc => serialize(doc, member)) });
        } catch (_) { return res.status(503).json({ error: 'DISCUSSIONS_UNAVAILABLE' }); }
    });

    app.post(THREADS, async (req, res) => {
        try {
            const member = await guard(req, res, true);
            if (!member) return;
            if (!req.is('application/json')) return res.status(415).json({ error: 'UNSUPPORTED_MEDIA_TYPE' });
            const title = cleanText(req.body?.title, 120);
            const body = cleanText(req.body?.body, 4000);
            const topic = req.body?.topic;
            if (!title || !body || !TOPICS.has(topic)) return res.status(400).json({ error: 'INVALID_POST' });
            const now = Date.now();
            const doc = firestore.collection('community_discussion_threads').doc(crypto.randomBytes(16).toString('hex'));
            const limit = firestore.collection('community_discussion_limits').doc(member.id);
            let throttled = false;
            await firestore.runTransaction(async tx => {
                const last = await tx.get(limit);
                if (last.exists && now - last.data().lastThreadAt < 15000) { throttled = true; return; }
                tx.create(doc, { title, body, topic, author: member.displayName, authorId: member.id, createdAt: now });
                tx.set(limit, { lastThreadAt: now }, { merge: true });
            });
            if (throttled) return res.status(429).json({ error: 'PLEASE_WAIT' });
            return res.status(201).json({ thread: { id: doc.id, title, body, topic, author: member.displayName, canDelete: true, createdAt: now } });
        } catch (_) { return res.status(503).json({ error: 'DISCUSSIONS_UNAVAILABLE' }); }
    });

    app.get(REPLIES, async (req, res) => {
        try {
            const member = await guard(req, res, false);
            if (!member) return;
            const threadId = req.query.threadId;
            if (typeof threadId !== 'string' || !THREAD_ID.test(threadId)) return res.status(400).json({ error: 'INVALID_THREAD' });
            const thread = firestore.collection('community_discussion_threads').doc(threadId);
            if (!(await thread.get()).exists) return res.status(404).json({ error: 'THREAD_NOT_FOUND' });
            const result = await thread.collection('replies').orderBy('createdAt', 'asc').limit(100).get();
            return res.json({ replies: result.docs.map(doc => serialize(doc, member)) });
        } catch (_) { return res.status(503).json({ error: 'DISCUSSIONS_UNAVAILABLE' }); }
    });

    app.post(REPLIES, async (req, res) => {
        try {
            const member = await guard(req, res, true);
            if (!member) return;
            if (!req.is('application/json')) return res.status(415).json({ error: 'UNSUPPORTED_MEDIA_TYPE' });
            const threadId = req.body?.threadId;
            const body = cleanText(req.body?.body, 2000);
            if (typeof threadId !== 'string' || !THREAD_ID.test(threadId) || !body) {
                return res.status(400).json({ error: 'INVALID_REPLY' });
            }
            const now = Date.now();
            const thread = firestore.collection('community_discussion_threads').doc(threadId);
            const reply = thread.collection('replies').doc(crypto.randomBytes(16).toString('hex'));
            const limit = firestore.collection('community_discussion_limits').doc(member.id);
            let missing = false;
            let throttled = false;
            await firestore.runTransaction(async tx => {
                const [parent, last] = await Promise.all([tx.get(thread), tx.get(limit)]);
                if (!parent.exists) { missing = true; return; }
                if (last.exists && now - last.data().lastReplyAt < 5000) { throttled = true; return; }
                const notify=await prepareActivity(tx,firestore,{parent,threadId,eventId:'reply_'+reply.id,actor:member,kind:'reply',createdAt:now});
                tx.create(reply, { body, author: member.displayName, authorId: member.id, createdAt: now });
                notify();
                tx.set(limit, { lastReplyAt: now }, { merge: true });
            });
            if (missing) return res.status(404).json({ error: 'THREAD_NOT_FOUND' });
            if (throttled) return res.status(429).json({ error: 'PLEASE_WAIT' });
            return res.status(201).json({ reply: { id: reply.id, body, author: member.displayName, canDelete: true, createdAt: now } });
        } catch (_) { return res.status(503).json({ error: 'DISCUSSIONS_UNAVAILABLE' }); }
    });
}

module.exports = { registerCommunityDiscussions, cleanText, cors, memberForSession };
