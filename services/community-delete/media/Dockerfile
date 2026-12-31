FROM us-central1-docker.pkg.dev/meta-triode-498617-f8/cloud-run-source-deploy/community-tiktok@sha256:8bcd81fed70a6b0ef07d4bb9f8100c95b2419620e449dae6ef46d6f39af61a5b AS runtime
COPY community-drive-media.js community-discussions.js delete-content.js large-uploads.js community-notifications.js server.js tiktok-errors.js media-limits.js media-validation.js /app/
FROM runtime AS tests
COPY tests/ /app/activity-tests/
RUN DOD_ACTIVITY_RUNTIME=/app DOD_ACTIVITY_MEDIA=1 node --test /app/activity-tests/notifications.test.cjs /app/activity-tests/delete.test.cjs
RUN DOD_ACTIVITY_RUNTIME=/app node --test /app/activity-tests/tiktok-errors.test.cjs
RUN node --test /app/activity-tests/photos.test.cjs
FROM runtime AS release
