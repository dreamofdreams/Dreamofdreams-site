FROM us-central1-docker.pkg.dev/meta-triode-498617-f8/cloud-run-source-deploy/community-web@sha256:62d88a73a1a2f34d6c72ff577f192a7189e512c53416d05425d8e146dcf2ddbc AS runtime
COPY server.js /app/server.js
COPY public/ /app/public/
FROM runtime AS tests
COPY tests/proxy.test.cjs /app/tests/proxy.test.cjs
RUN node --test /app/tests/proxy.test.cjs
FROM runtime AS release
