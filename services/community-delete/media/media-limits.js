'use strict';
const MAX_PHOTO_BYTES = 300_000_000;
const MAX_VIDEO_BYTES = 4_000_000_000;
function limitForType(type) {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(type)) return MAX_PHOTO_BYTES;
    if (['video/mp4', 'video/webm'].includes(type)) return MAX_VIDEO_BYTES;
    return 0;
}
module.exports = { MAX_PHOTO_BYTES, MAX_VIDEO_BYTES, limitForType };
