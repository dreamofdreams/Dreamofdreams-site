# Community web

Overlay for the existing community dashboard/review and discussions pages. Preserves the topic-based layout, visible guidelines, inline media gallery, search/sorting/drafts, 300 MB resumable photo uploads, and existing authentication and review flows.

Authenticated pages share Notifications (unread count, paginated list, topic links, per-alert and displayed-alert mark-read) and Sign out controls. An existing logout button is reused; pages without one call the existing authenticated logout endpoint. Alerts poll every 60 seconds while the page is visible. They and discussion state clear on logout or session expiry, and late requests cannot restore private content. New notification API proxy routes preserve the existing cookie filtering and same-origin mutation checks.

TikTok errors distinguish rejected initialization, unconfirmed requests and actual transfer failures; status checks do not republish. Old attempts may lack a saved rejection reason.

Validation: `DOD_DOM_MODULE=/path/to/jsdom node --test tests/*.test.cjs` (27 tests: notifications, logout cleanup, proxy auth/origin and cookie behavior, topic layout and 300 MB upload regression). Docker's `tests` target runs the native-HTTP proxy tests with the deployed Node runtime. Deploy after the discussion/media overlays and additive gateway config. Only the `community-web` traffic tag changes; no domain or proxy routing is added.

Logout regression: the authenticated logout endpoint returns HTTP 204 with no body. The shared header accepts a successful acknowledgement without parsing JSON. Failed logout requests display a dedicated account alert and leave Notifications closed. Tests include real bodyless 204/200 Response objects, expired sessions, network/server failures, proxy cookie clearing, and both full page controllers with authenticated fixture sessions.
