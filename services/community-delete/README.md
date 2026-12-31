# Community member deletion

Members can delete their own opening post text, replies, photos and videos. A topic is a persistent conversation container: its title, category, ID and other members’ contributions remain even when the topic starter removes their own opening post. Text is cleared and replaced in the UI by a deleted-by-author notice. Deleting a topic is not exposed in either the proxy or API.

## Server contract

- `DELETE /community/discussions/threads/content?threadId=<id>` clears the authenticated author’s opening message only.
- `DELETE /community/discussions/replies?threadId=<id>&id=<reply-id>` clears an individual author-owned reply.
- `DELETE /community/discussions/media?threadId=<id>&id=<media-id>` revokes access/resharing atomically, then moves the private Drive file to trash. Failed cleanup returns 503 and can be retried by its owner without restoring access. Already downloaded copies or posts previously published to third-party platforms are not recalled.
- IDs must be 32 lowercase hexadecimal characters. Owner IDs come from the stored content, never client-supplied fields. Session, origin and no-store guards apply. A topic starter has no authority over others’ replies/media.
- Authenticated list responses supply a per-record `canDelete` flag; controls do not depend on TikTok availability. Backend checks remain authoritative. Legacy records without a stored owner ID cannot be deleted by matching display names.

## Source and scope

This folder preserves the Cloud Run activity/topic/300 MB upload/sign-out source. The deployed image sources were recovered and compared on December 31, 2026; the patch changes only the documented deletion behavior, rather than replacing the runtime with the older flat discussion assets in the static site. Files unchanged from those snapshots are included to make the service patch and regression checks reviewable. Runtime base images retain other existing modules; do not repoint the entire service or replace unrelated traffic tags.

Functional changes are in `discussions/community-discussions.js`, shared `delete-content.js`, `media/community-drive-media.js`, media `server.js` (reject revoked media), `web/server.js`, and the discussion controller/style/HTML. The corresponding Dockerfiles include the new module/tests. `gateway.yaml` is an additive candidate based on the saved activity gateway snapshot: all 51 prior paths/methods are preserved, with three DELETE operations and one OPTIONS operation added. Compare with the actual live gateway before deployment; merge the additions into a newer config if it has changed.

## Checks

Use Node 22+ and ffmpeg/ffprobe (required by existing 300 MB image/video regression tests):

```sh
npm ci --ignore-scripts
npm test
```

The tests use synthetic member sessions, an in-memory transactional database, mocked Drive/TikTok APIs and jsdom. No real community content is created or deleted. Verified 58 tests passing (39 discussion/frontend/proxy checks and 19 media/TikTok checks). Coverage includes foreign-owner denial (including topic creators), expired sessions, CSRF, malformed IDs, repeated deletion, cleanup failure/retry, revoked file URLs, revoked TikTok sharing, confirmation cancel/error UI, topic/reply preservation, proxy routing, upload limits, notifications and logout.

## Publication

Owner approved the standalone `community-delete-preview.html` on December 31, 2026. All 58 local regression tests passed again. The three Cloud Build test/release image builds also succeeded. Deployed and verified on December 31, 2026, using the existing community service and gateway. See `release-verification.json` for image digests, builds, route preservation and live checks. The preview uses only sample content and simulated deletion. Visual browser rendering is unverified because the browser download was blocked; controller/DOM behavior and HTTP delivery were tested.

The current Cloud Run discussion/media/web image sources were recovered and compared before building. Unrelated runtime assets match; only the documented deletion changes differ. Docker bases now use the exact current live image digests. The prior live gateway had 51 paths; all existing paths/methods were preserved, with the new content-only deletion operations added. The discussion/media revisions were promoted first, followed by the additive gateway config and then the web revision. Only `community-discussions`, `community-tiktok` and `community-web` traffic targets changed; all other targets/default traffic, runtime accounts/configuration and secret references were verified unchanged. Live release assets match source hashes, signed-out deletion returns 401, foreign-origin deletion returns 403 and whole-thread deletion remains blocked with 404 at the proxy. Owner/foreign-owner functional checks use synthetic database fixtures locally and in the Cloud Build test images. No real member content was created or deleted for verification. Static homepage and pending Books-page polish are separate changes.
