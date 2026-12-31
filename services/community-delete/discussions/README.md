# Community activity notifications

Overlay for the existing `community-discussions` Cloud Run revision. Adds member-scoped in-app alerts for replies and completed photo/video uploads on a member's own topics. Own activity produces no notification. Notifications are created atomically with the event and unread count, with deterministic IDs for retry deduplication. Existing activity is not backfilled. No email, browser push, or background publishing is enabled.

`GET /community/notifications` returns 20 alerts with document-cursor pagination; `?summary=1` returns the unread count. `POST /community/notifications/read` accepts up to 50 event IDs and idempotently marks only the authenticated recipient's alerts. Existing cookie/session/origin guards are retained. Single-field Firestore ordering uses `createdAt`; no composite index is required. Topic deep links can fetch one older topic outside the existing newest-40 listing.

The additive `gateway.yaml` preserves the original 49 paths and adds authenticated GET/POST/OPTIONS routing for notifications through the existing gateway; no custom domains or reverse proxy infrastructure are introduced.

Build `Dockerfile --target tests` for transaction, recipient isolation, deduplication, pagination, session/origin and deep-link tests. The media overlay contains corresponding upload-completion tests. Deploy this revision and the additive gateway config before the web overlay. Preserve every other traffic tag and default revision.
