FROM us-central1-docker.pkg.dev/meta-triode-498617-f8/cloud-run-source-deploy/community-discussions@sha256:a5fb1591ec3fdb69a7181ccf739e5ee3f922db7366eeb9b60a86661c3de94fb8 AS runtime
COPY community-discussions.js community-notifications.js delete-content.js /app/
FROM runtime AS tests
COPY tests/ /app/activity-tests/
RUN DOD_ACTIVITY_RUNTIME=/app node --test /app/activity-tests/notifications.test.cjs /app/activity-tests/delete.test.cjs
FROM runtime AS release
