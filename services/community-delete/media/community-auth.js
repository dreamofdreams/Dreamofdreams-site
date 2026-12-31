'use strict';

const crypto = require('crypto');
const { isValidMemberId, normalizeProvider } = require('./community-identity');

const TIKTOK_FLOW = Object.freeze({
    ADMIN_PUBLISH: 'admin_publish',
    COMMUNITY_LOGIN: 'community_login'
});

const COMMUNITY_AUTH_INTENT = Object.freeze({
    LOGIN: 'login',
    SIGNUP: 'signup'
});

const COMMUNITY_STATE_PREFIX = 'community-';
const COMMUNITY_OAUTH_COOKIE = 'community_tiktok_oauth_state';
const COMMUNITY_SESSION_COOKIE = 'community_session';
const COMMUNITY_OAUTH_TTL_MS = 10 * 60 * 1000;
const COMMUNITY_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RANDOM_TOKEN_BYTES = 32;

function generateCommunityStateNonce(randomBytes = crypto.randomBytes) {
    const value = randomBytes(RANDOM_TOKEN_BYTES);
    if (!Buffer.isBuffer(value) || value.length !== RANDOM_TOKEN_BYTES) {
        throw new Error('INVALID_RANDOM_SOURCE');
    }
    return COMMUNITY_STATE_PREFIX + value.toString('hex');
}

function resolveTikTokOAuthFlow(rawState, stateRecord) {
    if (typeof rawState !== 'string' || !rawState) {
        throw new Error('INVALID_TIKTOK_STATE');
    }
    if (!stateRecord || typeof stateRecord !== 'object' || Array.isArray(stateRecord)) {
        throw new Error('INVALID_TIKTOK_STATE_RECORD');
    }

    const stateClaimsCommunity = rawState.startsWith(COMMUNITY_STATE_PREFIX);
    const storedFlow = stateRecord.flow;

    if (storedFlow === undefined || storedFlow === null) {
        if (stateClaimsCommunity) throw new Error('TIKTOK_FLOW_MISMATCH');
        return TIKTOK_FLOW.ADMIN_PUBLISH;
    }

    if (storedFlow !== TIKTOK_FLOW.ADMIN_PUBLISH && storedFlow !== TIKTOK_FLOW.COMMUNITY_LOGIN) {
        throw new Error('UNKNOWN_TIKTOK_FLOW');
    }

    const recordClaimsCommunity = storedFlow === TIKTOK_FLOW.COMMUNITY_LOGIN;
    if (stateClaimsCommunity !== recordClaimsCommunity) {
        throw new Error('TIKTOK_FLOW_MISMATCH');
    }

    return storedFlow;
}

function resolveCommunityAuthIntent(stateRecord) {
    if (!stateRecord || typeof stateRecord !== 'object' || Array.isArray(stateRecord) ||
        stateRecord.flow !== TIKTOK_FLOW.COMMUNITY_LOGIN) {
        throw new Error('INVALID_COMMUNITY_AUTH_INTENT_RECORD');
    }

    if (stateRecord.intent === undefined) return null;
    if (stateRecord.intent === COMMUNITY_AUTH_INTENT.LOGIN ||
        stateRecord.intent === COMMUNITY_AUTH_INTENT.SIGNUP) {
        return stateRecord.intent;
    }

    throw new Error('UNKNOWN_COMMUNITY_AUTH_INTENT');
}

function generateSessionToken(randomBytes = crypto.randomBytes) {
    const value = randomBytes(RANDOM_TOKEN_BYTES);
    if (!Buffer.isBuffer(value) || value.length !== RANDOM_TOKEN_BYTES) {
        throw new Error('INVALID_RANDOM_SOURCE');
    }
    return value.toString('base64url');
}

function hashSessionToken(token) {
    if (typeof token !== 'string' || !token || token.length > 4096) {
        throw new Error('INVALID_SESSION_TOKEN');
    }
    return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function normalizeCommunityProfile(profile) {
    if (!profile || typeof profile !== 'object' ||
        typeof profile.openId !== 'string' || !profile.openId || profile.openId.length > 255 ||
        typeof profile.name !== 'string') {
        throw new Error('INVALID_COMMUNITY_PROFILE');
    }

    const displayName = profile.name
        .replace(/[\u0000-\u001F\u007F]/g, '')
        .trim()
        .slice(0, 100);

    if (!displayName) throw new Error('INVALID_COMMUNITY_PROFILE');

    return {
        openId: profile.openId,
        displayName,
        avatarUrl: normalizeAvatarUrl(profile.avatar)
    };
}

function normalizeAvatarUrl(value) {
    if (typeof value !== 'string' || !value || value.length > 2048) return '';

    try {
        const url = new URL(value);
        if (url.protocol !== 'https:') return '';
        url.username = '';
        url.password = '';
        url.hash = '';
        return url.toString();
    } catch (_) {
        return '';
    }
}

function deriveMemberId(openId) {
    if (typeof openId !== 'string' || !openId || openId.length > 255) {
        throw new Error('INVALID_PROVIDER_USER_ID');
    }
    const digest = crypto.createHash('sha256').update(openId, 'utf8').digest('hex');
    return `tiktok_${digest}`;
}

function validateTimestamp(now) {
    if (!Number.isSafeInteger(now) || now < 0) throw new Error('INVALID_TIMESTAMP');
}

function buildMemberRecord(memberId, profile, now = Date.now()) {
    validateTimestamp(now);
    if (typeof memberId !== 'string' || !/^tiktok_[a-f0-9]{64}$/.test(memberId) ||
        !profile || typeof profile !== 'object' ||
        typeof profile.openId !== 'string' || !profile.openId ||
        typeof profile.displayName !== 'string' || !profile.displayName) {
        throw new Error('INVALID_MEMBER_RECORD');
    }

    return {
        schemaVersion: 1,
        provider: 'tiktok',
        providerUserId: profile.openId,
        displayName: profile.displayName,
        avatarUrl: typeof profile.avatarUrl === 'string' ? profile.avatarUrl : '',
        createdAt: now,
        updatedAt: now
    };
}

function buildSessionRecord(memberId, now = Date.now(), provider) {
    validateTimestamp(now);
    if (!isValidMemberId(memberId)) throw new Error('INVALID_MEMBER_ID');

    const record = {
        schemaVersion: 1,
        memberId,
        createdAt: now,
        expiresAt: now + COMMUNITY_SESSION_TTL_MS,
        revoked: false
    };
    if (memberId.startsWith('member_')) {
        record.provider = normalizeProvider(provider);
    }
    return record;
}

function communityOAuthCookieOptions() {
    return {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/tiktok/callback',
        maxAge: COMMUNITY_OAUTH_TTL_MS
    };
}

function communitySessionCookieOptions() {
    return {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        path: '/community',
        maxAge: COMMUNITY_SESSION_TTL_MS
    };
}

module.exports = {
    TIKTOK_FLOW,
    COMMUNITY_AUTH_INTENT,
    COMMUNITY_OAUTH_COOKIE,
    COMMUNITY_SESSION_COOKIE,
    COMMUNITY_OAUTH_TTL_MS,
    COMMUNITY_SESSION_TTL_MS,
    generateCommunityStateNonce,
    resolveTikTokOAuthFlow,
    resolveCommunityAuthIntent,
    generateSessionToken,
    hashSessionToken,
    normalizeCommunityProfile,
    deriveMemberId,
    buildMemberRecord,
    buildSessionRecord,
    communityOAuthCookieOptions,
    communitySessionCookieOptions
};
