'use strict';

const ROOT = '/community/discussions';
const ID = /^[a-f0-9]{32}$/;
const valid = value => typeof value === 'string' && ID.test(value);

// Ownership always comes from the stored record and authenticated session.
// A topic is never deleted: only its initial message can be cleared.
async function clearOwnedContent(firestore, ref, member, media = false) {
    return firestore.runTransaction(async tx => {
        const snapshot = await tx.get(ref);
        if (!snapshot.exists) return {status: 404, error: 'CONTENT_NOT_FOUND'};
        const value = snapshot.data();
        if (value[media ? 'ownerId' : 'authorId'] !== member.id) {
            return {status: 403, error: 'NOT_CONTENT_OWNER'};
        }
        if (!value.deletedAt) tx.update(ref, media ? {
            deletedAt: Date.now(), allowTikTokReshare: false
        } : {body: '', deletedAt: Date.now()});
        return {status: 200, value};
    });
}

function registerTextDeletion(app, {firestore, guard, cors}) {
    const content = ROOT + '/threads/content';
    app.options(content, (req, res) => {
        if (!cors(req, res, true)) return res.sendStatus(403);
        res.set('Access-Control-Allow-Methods', 'DELETE, OPTIONS');
        res.set('Access-Control-Allow-Headers', 'Content-Type');
        return res.sendStatus(204);
    });
    for (const [route, reply] of [[content, false], [ROOT + '/replies', true]]) {
        app.delete(route, async (req, res) => {
            try {
                const member = await guard(req, res, true);
                if (!member) return;
                if (!valid(req.query.threadId) || (reply && !valid(req.query.id))) {
                    return res.status(400).json({error: 'INVALID_CONTENT'});
                }
                let ref = firestore.collection('community_discussion_threads').doc(req.query.threadId);
                if (reply) ref = ref.collection('replies').doc(req.query.id);
                const result = await clearOwnedContent(firestore, ref, member);
                if (result.error) return res.status(result.status).json({error: result.error});
                return res.json({deleted: true});
            } catch (_) { return res.status(503).json({error: 'DELETE_UNAVAILABLE'}); }
        });
    }
}

function registerMediaDeletion(app, {firestore, drive, guard}) {
    app.delete(ROOT + '/media', async (req, res) => {
        try {
            const member = await guard(req, res, true);
            if (!member) return;
            if (!valid(req.query.threadId) || !valid(req.query.id)) {
                return res.status(400).json({error: 'INVALID_CONTENT'});
            }
            const ref = firestore.collection('community_discussion_threads').doc(req.query.threadId)
                .collection('media').doc(req.query.id);
            // Revoke file access and resharing before storage cleanup. If Drive fails,
            // the owner can retry; the file remains inaccessible in the community.
            const result = await clearOwnedContent(firestore, ref, member, true);
            if (result.error) return res.status(result.status).json({error: result.error});
            if (!result.value.storageDeletedAt) {
                await drive.remove(result.value.driveFileId);
                await ref.update({storageDeletedAt: Date.now()});
            }
            return res.json({deleted: true});
        } catch (_) { return res.status(503).json({error: 'DELETE_UNAVAILABLE'}); }
    });
}

module.exports = {registerTextDeletion, registerMediaDeletion};
