# Community media activity and TikTok error reporting

Overlay on the deployed 300 MB photo implementation. Keep `media-limits.js` and `media-validation.js` from the existing base. This change atomically notifies the topic author when someone else's direct or resumable media upload completes. No alerts are created for partial/failed uploads, retries, or self uploads. Shared notification logic is identical to the discussions overlay.

TikTok initialization errors now preserve bounded error codes and correlation IDs, distinguishing `REJECTED`, `UNKNOWN`, and actual `TRANSFER_FAILED`. Existing attempt IDs remain idempotent. A read-only status request can reconcile an existing publish ID after a transfer error; it never starts a post. Legacy failures without publish IDs are identified as initialization failures, but their lost error reasons cannot be reconstructed. No live TikTok retry or publication was performed to test this change.

`Dockerfile --target tests` runs upload-activity, TikTok mocked-API, and 300 MB photo regression tests in the pinned runtime. Deploy only the `community-tiktok` tag; retain production secret references, callback URLs, and all unrelated routes/traffic.
