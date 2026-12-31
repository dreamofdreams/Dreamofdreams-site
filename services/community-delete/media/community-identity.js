'use strict';

const crypto = require('crypto');
const { promisify } = require('util');

const scryptAsync = promisify(crypto.scrypt);

const IDENTITY_PROVIDERS = Object.freeze({
    TIKTOK: 'tiktok',
    GOOGLE: 'google',
    EMAIL: 'email'
});
const ALLOWED_PROVIDERS = new Set(Object.values(IDENTITY_PROVIDERS));
const MEMBER_ID_PATTERN = /^(?:member|tiktok)_[a-f0-9]{64}$/;
const RANDOM_MEMBER_BYTES = 32;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const SCRYPT_VERSION = 1;
const SCRYPT_COST = 16384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;
const SCRYPT_KEY_LENGTH = 32;
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_MAX_MEMORY = 64 * 1024 * 1024;

function normalizeProvider(provider) {
    if (typeof provider !== 'string' || !ALLOWED_PROVIDERS.has(provider)) {
        throw new Error('INVALID_IDENTITY_PROVIDER');
    }
    return provider;
}

function normalizeEmail(value) {
    if (typeof value !== 'string') throw new Error('INVALID_EMAIL');

    const email = value.trim().toLowerCase();
    if (email.length < 3 || email.length > 254 ||
        /[^\x21-\x7e]/.test(email)) {
        throw new Error('INVALID_EMAIL');
    }

    const separator = email.lastIndexOf('@');
    if (separator < 1 || separator !== email.indexOf('@')) {
        throw new Error('INVALID_EMAIL');
    }

    const localPart = email.slice(0, separator);
    const domain = email.slice(separator + 1);
    if (localPart.length > 64 || !domain || domain.length > 253 ||
        localPart.startsWith('.') || localPart.endsWith('.') ||
        localPart.includes('..')) {
        throw new Error('INVALID_EMAIL');
    }

    const labels = domain.split('.');
    if (labels.length < 2 || labels.some(label =>
        !label || label.length > 63 ||
        !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) {
        throw new Error('INVALID_EMAIL');
    }

    return email;
}

function normalizeProviderUserId(provider, providerUserId) {
    const normalizedProvider = normalizeProvider(provider);
    if (normalizedProvider === IDENTITY_PROVIDERS.EMAIL) {
        return normalizeEmail(providerUserId);
    }

    if (typeof providerUserId !== 'string' || !providerUserId ||
        providerUserId.length > 255 || /[\u0000-\u001f\u007f]/.test(providerUserId)) {
        throw new Error('INVALID_PROVIDER_USER_ID');
    }
    return providerUserId;
}

function deriveIdentityId(provider, providerUserId) {
    const normalizedProvider = normalizeProvider(provider);
    const normalizedProviderUserId = normalizeProviderUserId(normalizedProvider, providerUserId);
    return crypto.createHash('sha256')
        .update(normalizedProvider, 'utf8')
        .update('\0', 'utf8')
        .update(normalizedProviderUserId, 'utf8')
        .digest('hex');
}

function generateMemberId(randomBytes = crypto.randomBytes) {
    const value = randomBytes(RANDOM_MEMBER_BYTES);
    if (!Buffer.isBuffer(value) || value.length !== RANDOM_MEMBER_BYTES) {
        throw new Error('INVALID_RANDOM_SOURCE');
    }
    return `member_${value.toString('hex')}`;
}

function isValidMemberId(memberId) {
    return typeof memberId === 'string' && MEMBER_ID_PATTERN.test(memberId);
}

function requireMemberId(memberId) {
    if (!isValidMemberId(memberId)) throw new Error('INVALID_MEMBER_ID');
    return memberId;
}

function validateTimestamp(now) {
    if (!Number.isSafeInteger(now) || now < 0) throw new Error('INVALID_TIMESTAMP');
}

function normalizeDisplayName(value) {
    if (typeof value !== 'string') throw new Error('INVALID_DISPLAY_NAME');
    const displayName = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);
    if (!displayName) throw new Error('INVALID_DISPLAY_NAME');
    return displayName;
}

function normalizeAvatarUrl(value) {
    if (value === undefined || value === null || value === '') return '';
    if (typeof value !== 'string' || value.length > 2048) return '';

    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.username || url.password) return '';
        url.hash = '';
        return url.toString();
    } catch (_) {
        return '';
    }
}

function buildMemberRecord({ memberId, displayName, avatarUrl = '' }, now = Date.now()) {
    validateTimestamp(now);
    requireMemberId(memberId);

    return {
        schemaVersion: 2,
        displayName: normalizeDisplayName(displayName),
        avatarUrl: normalizeAvatarUrl(avatarUrl),
        createdAt: now,
        updatedAt: now
    };
}

function buildIdentityRecord({ memberId, provider, providerUserId }, now = Date.now()) {
    validateTimestamp(now);
    requireMemberId(memberId);
    const normalizedProvider = normalizeProvider(provider);
    const normalizedProviderUserId = normalizeProviderUserId(normalizedProvider, providerUserId);

    return {
        schemaVersion: 1,
        memberId,
        provider: normalizedProvider,
        providerUserId: normalizedProviderUserId,
        createdAt: now,
        updatedAt: now
    };
}

function validatePassword(password) {
    if (typeof password !== 'string' ||
        Array.from(password).length < MIN_PASSWORD_LENGTH ||
        Array.from(password).length > MAX_PASSWORD_LENGTH ||
        Buffer.byteLength(password, 'utf8') > 1024) {
        throw new Error('INVALID_PASSWORD');
    }
    return password;
}

function encodePasswordHash(salt, derivedKey) {
    return [
        'scrypt',
        `v=${SCRYPT_VERSION}`,
        `N=${SCRYPT_COST},r=${SCRYPT_BLOCK_SIZE},p=${SCRYPT_PARALLELIZATION}`,
        salt.toString('base64url'),
        derivedKey.toString('base64url')
    ].join('$');
}

async function hashPassword(password, randomBytes = crypto.randomBytes) {
    validatePassword(password);
    const salt = randomBytes(SCRYPT_SALT_BYTES);
    if (!Buffer.isBuffer(salt) || salt.length !== SCRYPT_SALT_BYTES) {
        throw new Error('INVALID_RANDOM_SOURCE');
    }

    const derivedKey = await scryptAsync(password, salt, SCRYPT_KEY_LENGTH, {
        N: SCRYPT_COST,
        r: SCRYPT_BLOCK_SIZE,
        p: SCRYPT_PARALLELIZATION,
        maxmem: SCRYPT_MAX_MEMORY
    });
    return encodePasswordHash(salt, derivedKey);
}

function parsePasswordHash(encodedHash) {
    if (typeof encodedHash !== 'string' || encodedHash.length > 512) return null;
    const match = /^scrypt\$v=1\$N=16384,r=8,p=1\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/.exec(encodedHash);
    if (!match) return null;

    try {
        const salt = Buffer.from(match[1], 'base64url');
        const derivedKey = Buffer.from(match[2], 'base64url');
        if (salt.length !== SCRYPT_SALT_BYTES || derivedKey.length !== SCRYPT_KEY_LENGTH) return null;
        return { salt, derivedKey };
    } catch (_) {
        return null;
    }
}

async function verifyPassword(password, encodedHash) {
    if (typeof password !== 'string' || Buffer.byteLength(password, 'utf8') > 1024) return false;
    const parsed = parsePasswordHash(encodedHash);
    if (!parsed) return false;

    const candidate = await scryptAsync(password, parsed.salt, SCRYPT_KEY_LENGTH, {
        N: SCRYPT_COST,
        r: SCRYPT_BLOCK_SIZE,
        p: SCRYPT_PARALLELIZATION,
        maxmem: SCRYPT_MAX_MEMORY
    });
    return crypto.timingSafeEqual(candidate, parsed.derivedKey);
}

module.exports = {
    IDENTITY_PROVIDERS,
    MIN_PASSWORD_LENGTH,
    MAX_PASSWORD_LENGTH,
    normalizeProvider,
    normalizeEmail,
    normalizeProviderUserId,
    deriveIdentityId,
    generateMemberId,
    isValidMemberId,
    buildMemberRecord,
    buildIdentityRecord,
    validatePassword,
    hashPassword,
    verifyPassword
};
