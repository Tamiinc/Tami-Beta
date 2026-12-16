# Security Summary

This walkthrough documents the P0 fixes and system hardening across authentication/session revocation, post-login Firestore permissions and queries, WebRTC/LiveKit video call quality and telemetry, backend API/CORS access control, Firestore RBAC rules, and dependency hygiene.

## 1. Account Logout, Multi-Device Revocation & Route Gating (CRITICAL)
- **Single-device logout (`logoutSession`)**: Revokes current session markers, clears registered device push/presence tokens on the server, cancels active listeners and socket connections, purges client persistence (`localStorage`, `sessionStorage`, IndexedDB Firebase auth caches, and Service Worker device caches), signs out of Firebase Auth, clears in-memory state, and prevents silent auto-login on reload.
- **Multi-device logout (`logoutAllDevices` / `"Đăng xuất tất cả thiết bị"`)**: Added authenticated `POST /api/account` (`action: 'logout_all_devices'`) handling in `lib/server/accountLifecycleHandler.ts` that stamps `sessionRevokedAtMs` on `users/{uid}`, revokes Firebase refresh tokens via Identity Toolkit (`revokeUserRefreshTokensServer`), writes an immutable audit log entry, and pushes an immediate Socket.IO `auth:session_revoked` event (`emitSessionRevokedToUser`) so every connected device invalidates its session and returns to login.
- **Private Route Protection**: Removed the guest bypass entry (`"Tiếp tục với tư cách khách"`) from `src/pages/AuthPages.tsx`, gated private routes and route prefetching strictly on `isAuthenticated` in `src/App.tsx` (redirecting unauthenticated callers to `LoginPage`/`RegisterPage` while `isAuthLoading` shows a neutral skeleton), and replaced pre-seeded conversation fallback state in `src/context/AppStateContext.tsx` with empty initial arrays.

## 2. Post-Login `"Missing..."` Permission & Query Fixes (CRITICAL)
- **Collection `list` vs `get` Separation (`firestore.rules`)**: Split `tracked_devices/{deviceId}` and `cloud_items/{itemId}` rules so collection listeners (`allow list: if isOwner(userId);`) succeed cleanly without failing the `isValidId(...)` single-document predicate during collection queries.
- **Legacy Account `public_profiles` Sync (`firestore.rules` & `src/lib/firebase/authService.ts`)**: Allowed an authenticated profile owner updating a legacy `public_profiles/{uid}` document that lacks `account_status` to backfill `account_status: 'active'` while preserving existing counters and `roleLabel`. Added explicit `where('account_status', '==', 'active')` filters across all 5 directory queries in `searchRegisteredUsersDetailed` so deactivated/deleted entries never poison list queries.
- **Composite Indexes (`firestore.indexes.json`) & Blueprint (`firebase-blueprint.json`)**: Added all 5 composite indexes pairing `account_status` with `verificationStatus`, `searchUsername`, `searchName`, `searchTokens` (`ARRAY_CONTAINS`), and `searchableEmail`, and added `'cloud'` to `MediaAsset.targetType`.

## 3. Video Call Quality & Real Telemetry (CRITICAL)
- **Capture & Adaptive Bitrate (`src/lib/call/webrtcManager.ts`)**: Configured camera capture defaults to `1280x720` ideal @ `30fps` (`VIDEO_CALL_CONSTRAINTS`), added codec preference ordering (`VP9` -> `H264` -> `VP8`), configured `RTCRtpSender.setParameters` adaptive bitrate profiles with `degradationPreference: 'maintain-framerate'`, added Opus `48kbps` FEC + video start/max bitrate SDP tuning (`tuneCallSdp`), and set display-capture `30fps` + `contentHint` hints (`'motion'` / `'detail'`).
- **LiveKit High Layer & Real UI Rendering (`src/components/call/CallModal.tsx`)**: Upgraded LiveKit `videoCaptureDefaults` to `h720@30fps` and `videoSimulcastLayers` to `[h180, h360, h720]`, defaulted `skinSmoothing` to `false` (removing synthetic `blur()` distortion), attached `<video>` `onLoadedMetadata`/`onResize` resolution observers, and gated the `HD` quality indicator strictly on verified active dimensions (`height >= 720 || width >= 1280` via `isResolutionHd`).
- **Real `RTCPeerConnection.getStats()` Telemetry (`src/lib/call/networkMonitor.ts`)**: Extended `WebRtcQualitySample` with byte/time delta `sendKbps`/`recvKbps`, `width`, `height`, `fps`, `codec`, `iceRoute`, and `isHdVerified`, backed by pure `computeWebRtcStatsSnapshot` delta calculations.

## 4. Full System Security Hardening
- **Socket.IO Origin Allowlist (`lib/server/callSignalingServer.ts`)**: Replaced permissive `origin: true` CORS configuration with `isAllowedSocketOrigin`, enforcing strict validation against localhost, configured deployment origins (`APP_URL`, `VERCEL_URL`, `ALLOWED_ORIGINS`), and explicit suffix allowlists.
- **Device Check Endpoint Authentication (`lib/server/deviceLocationHandler.ts`)**: Hardened `action === 'check'` to require either a valid Firebase Bearer token or an HMAC-signed `x-tami-sw-token` header matching the requested `uid` + `deviceId` (returning `401 UNAUTHORIZED_DEVICE_CHECK` otherwise).
- **Firestore RBAC & Data Integrity (`firestore.rules`)**: Hardened `events/{eventId}` updates to self-only RSVP list toggling (`isSelfListToggle`), restricted `join_requests` & `reports` moderation updates to group managers (`isGroupManagerData`), constrained message pin/poll updates so poll metadata (`id`, `question`, `createdBy`, `options.size()`) is immutable and `pinnedBy` equals the caller or `null`, and closed community privilege escalation by protecting `roles`, `ownerId`, and `subGroupIds` from non-manager self-member updates.
- **Spreadsheet Parser Replacement & Dependency Removal (`lib/shared/xlsxReader.ts`, `package.json`)**: Removed `xlsx@0.18.5` (affected by unpatched prototype pollution and ReDoS vulnerabilities) and replaced all spreadsheet extraction paths (`lib/server/aiRouter.ts`, `src/components/chat/InternalFileViewer.tsx`) with a bounded OOXML `.xlsx`/CSV/TSV parser built on `jszip` with zip-bomb entry/size limits and prototype-pollution key filtering.

---

## PoC Verification

| Check | Status | Details / Command |
| :--- | :--- | :--- |
| Production build & server bundle | **PASS** | `compile_applet` (`vite build && tsc --noEmit && esbuild server.ts ...` exited `0`) |
| TypeScript static check | **PASS** | `lint_applet` (`tsc --noEmit` exited `0`) |
| P0 Security, Auth, Post-Login & Video suite | **PASS** | `npx tsx tests/p0SecurityAuthVideoTest.ts` (`9 / 9 passed`: `logout_all_devices`, client auth gating, Firestore rules split/legacy backfill, SDP tuning, ABR & strict HD gating, Socket CORS allowlist, HMAC/Bearer `/api/devices` check, community/event/message RBAC, safe OOXML XLSX parser & zero `xlsx` in `package.json`/`bun.lock`) |
| Call system verification suite | **PASS** | `npx tsx tests/callSystemVerification.ts` (`24 / 24 passed`) |
| Account lifecycle verification suite | **PASS** | `npx tsx tests/accountLifecycleVerification.ts` (`13 / 13 passed`) |
| Maintenance gate verification suite | **FAIL (Pre-existing)** | `npx tsx tests/maintenanceSystemVerification.ts` (`8 / 9 passed`; `Priority & Root Mounting` fails because `MaintenanceSystemGate` is not mounted in `src/App.tsx` from prior state) |
| Dependency removal check (`xlsx`) | **PASS** | `bun install` removed `xlsx` (`grep -c '"xlsx"' bun.lock` = `0`); `bun audit` shows `xlsx` eliminated while `61` advisories remain in upstream transitive packages (`node-tar`, `undici`, `websocket-driver`, `ws`) |
| Live Firestore Rules & Indexes deploy / Emulator | **BLOCKED** | No Java runtime or `firebase-applet-config.json` in container; updated `firestore.rules` and `firestore.indexes.json` must be deployed via Firebase CLI/Console (`firebase deploy --only firestore:rules,firestore:indexes`) to take effect on live Firebase |
| Live two-device WebRTC / LiveKit HD video call | **BLOCKED** | Requires two physical camera/browser endpoints and live signaling/TURN/LiveKit credentials outside headless container verification |
