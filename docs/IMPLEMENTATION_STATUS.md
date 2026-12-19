# Picsew Web implementation and validation

This work extends the existing local-first web editor. It does not claim feature parity with the proprietary iOS application. The GitHub Pages workflow validates and builds on Node 24, uses the official npm registry, and emits build-info.json and a page build marker so the published commit can be verified.

## Implemented

- Complete project history: images, crops, seams, direction, gap, annotations, status bar, device frame, watermark, and export settings. Up to 50 undo steps; successive changes to the same setting are grouped. Direction changes create an atomic history step before asynchronous alignment, so undo also cancels an in-flight direction change correctly.
- Shared source-image layout and original-pixel annotation anchors. Cropping, reordering, normalization and split slices reuse original coordinates. Selection, dragging, proportional resizing, recoloring, text editing, and deleting individual annotations.
- Independent final renderer used by image, clipboard, share, PDF and ZIP export. Editing guides and temporarily hidden frames cannot alter the saved result.
- Mixed-resolution seam matching normalizes both axes into the next image's pixel scale. Candidate search runs in a dedicated worker. Per-seam overlay magnifier, opacity, 1/10-pixel adjustments, keyboard controls and individual rematching.
- Stable top/bottom band suggestions with explicit confirmation; manual proportional batch cropping remains available.
- Unified pointer capture, one-finger browsing, two-finger focal-point zoom, double-tap/double-click zoom, and edge scrolling while marking. Releasing a gesture outside the canvas still completes it.
- Video interval preview, extraction of a selected interval (up to 180 seconds), supplemental extraction at the current frame, source timestamps, progress and cancellation. Image frame storage uses Blob URLs rather than Base64.
- Blob-based imports with a per-image 25 MP limit and a total project 80 MP budget. Sequential thumbnail decoding, bounded preview buffers (8 MP / 8192-pixel long axis), and release of assets no longer referenced by the project or undo history.
- Export content-width control, JPEG quality, actual encoded dimensions/size feedback, single-page PDF PPI and landscape support. Long unframed PDF/ZIP output is rendered in tiles; watermarks keep their global position and neighboring pixels are included for blur/mosaic at tile boundaries.
- IndexedDB draft save, explicit restore/new-project choice, and recovery of source blobs and complete project settings. Storage failures are shown; an existing draft is not silently overwritten before the user chooses.
- PWA manifest and icons, production service worker precaching including export chunks and stitch worker, offline app shell, local-only multipart share target, and global clipboard import.
- Additional iPhone 16 Pro and generic Android frame presets, frame color/width, and content rotation. These are original vector approximations, not official Apple device artwork.
- Android image share intents; a bounded reader exposes only attachments received by the activity. Native export callbacks distinguish success, failure and cancellation. Legacy save API remains supported.
- Official Gradle and Maven sources replace regional mirrors; wrapper distribution checksum is pinned. PDF/ZIP libraries load on demand.

## Validation

Run:

```sh
npm run lint
npm test
npm run build
# Install the same isolated browser tooling used by CI.
npm install --no-save playwright@1.55.0
npx playwright install chromium
npm run test:browser
```

A local system Chromium can be selected with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium`. The browser tests start and stop their own servers. Tests cover mouse and emulated touch, crop geometry, actual downloaded PNG pixels, project history, annotation editing, draft restore, real WebM decode/seek/cancellation, worker matching, tile watermark/mosaic parity, native bridge results and offline share import.

For Android, use JDK 21, Android SDK 36 and Build Tools 35.0.0 (the Android Gradle plugin's default) plus 36.0.0:

```sh
npm run build
npx cap sync android
cd android
./gradlew assembleDebug --no-daemon --max-workers=2
```

The cloud validation uses the inherited HTTPS proxy and supplied Java CA trust; no TLS or artifact integrity verification is disabled. The local Android SDK and JDK are development prerequisites outside the repository, not committed source.

## Explicit remaining limits

- Android API 24/26/28/29/33/36 device or emulator tests, iOS Safari tests, installed OS share-sheet behavior, and actual photo-library save visibility still need device validation. Desktop Chromium emulation does not establish these.
- Real, authorized iOS/Android recording datasets are still needed to report seam error, dropped/duplicated text, performance and peak memory. The included test video is synthetic and demonstrates decoding, not real-world stitching accuracy.
- Preview resolution is bounded. Full PNG/JPEG output is limited to 32 MP and a 30000-pixel side. Larger unframed documents can use tiled PDF/ZIP; very large framed output must be reduced in width. Input remains capped at 50 images and video extraction at 40 retained frames.
- HEIC decoding/export, searchable OCR PDFs, browser-wide full-page capture, iOS native extensions and Shortcuts are not implemented in the pure web editor. They need codec/native/extension work beyond these browser capabilities; no arbitrary URL capture or private content upload is introduced.
- PWA installation and POST share targets depend on browser/OS support. Offline mode is available after a successful production service-worker installation; first-ever offline visits cannot load an uncached application.
- Drafts are local browser storage, subject to quota, browser eviction and private-mode restrictions; they are not cloud backups.

## Issue resolution evidence

- **#102 — fixed:** implementation commit `15a7f8d` unifies original-pixel layout, normalizes differently sized inputs for matching and seam dragging, and keeps axis and seam values together in history. The browser suites exercise horizontal and vertical composition on desktop and emulated touch devices, cross-axis cropping, 1-pixel seam adjustment, undo/redo, aspect preservation and downloaded PNG pixel parity. The mixed-resolution browser check detects the expected 150-source-pixel overlap, and the final renderer is independent of the selected tool. The full 53-test suite, lint, build and all three browser suites passed before publication. GitHub Pages deployment #46 succeeded for the implementation commit.
- **#101 — retain for device acceptance:** Android API 24–28 uses the existing SAF path and API 29+ uses MediaStore. Native success/failure/cancellation callbacks and debug APK compilation were verified, but API 24/26/28/29/33/36 device save visibility and system picker behavior have not been verified.
- **#105 — retain as roadmap:** interval extraction, supplemental frames, local drafts, seam inspection and share integration are implemented. Browser-wide full-page capture, iOS native integrations and real recording accuracy benchmarks remain outstanding.
- **#106 — retain for upstream fixes:** a fresh official-registry `npm audit --json` on 2026-11-08 still reports four moderate findings (`@capacitor/cli`, `glob`, `minimatch`, `rimraf`), zero high and zero critical. The installed audit report provides no automatic fix; it does not establish that all dependencies are vulnerability-free.

## 2026-11-10: local security and beginner workflow follow-up

These changes were prepared and validated locally on 2026-11-10. Publication through the existing GitHub Pages workflow was authorized on 2026-11-12. The deployed revision can be checked against the site's `build-info.json` and the GitHub Actions deployment result.

- Update the compatible CLI chain from rimraf 6.1.3 / glob 13.0.6 / minimatch 10.2.6 to rimraf 6.1.4 / glob 14.0.4 / minimatch 11.0.5. Capacitor CLI remains 8.6.0 and is classified as a development dependency. No major CLI downgrade, forced audit repair, or advisory suppression is used. Both full and production official-registry audits return zero known advisories; this is a point-in-time audit result.
- Add a security audit command that blocks moderate/high/critical findings and incomplete or failed registry responses. PR validation, deployment validation and the scheduled audit use the gate; JSON reports are retained for CI review.
- Validate raster file signatures before decoding; reject disguised SVG/unsupported image content. Bound share batches to 80 MB and the pending share inbox to three batches, preserving existing entries when capacity is reached. Reopening the app recovers the oldest interrupted share without requiring its original redirect URL. Ignore malformed native save events while awaiting a valid result.
- Add three-step navigation, an original local demo, a simple help panel, a plain-language save action, an explicit visual seam confirmation, actionable import/save errors and optional advanced save settings. Demo images do not enter personal draft storage.
- Frozen-lockfile reinstall, full and production audits, CLI glob cleanup/cancellation and Android synchronization are checked. The new browser suite exercises desktop/mobile demo-to-own-image flows, import rejection/retry, seam confirmation and downloaded PNG output. Existing browser suites remain part of validation.

Issue #106's historical four-moderate report above is superseded for this dependency tree. The release commit references the issue so GitHub can close it when the fix reaches the default branch. The cloud environment configuration is unchanged.

## 2026-11-12: publication, draft lifecycle and app updates

- Release `31afbd7` passed the 59-test security/lint/unit/build check and all four then-existing browser suites. Its [GitHub Pages deployment](https://github.com/sunalan2025/picsew-web/actions/runs/43229083552) succeeded; issue #106 is closed. Direct access to the custom site domain is still denied by this cloud environment's network policy, so the deployment result does not establish a live visual inspection from this environment.
- A browser regression reproduced an old project remaining in IndexedDB after its last image was removed. Empty projects now delete the current draft, and draft deletion shares the write queue so a slower pending save cannot recreate it. Existing restore/new-project decisions and demo isolation are preserved; undoing the removal saves the restored project again.
- Add a single undoable screenshot-order reversal in the materials panel. Reversed pairs use the existing seam rematcher and annotation anchors.
- Add an explicit installed-update notice in production. Updating saves the current project first; a storage failure leaves the editor open with a retry message. Edits are temporarily disabled while saving/activating. Another tab's update does not force a reload of this editor. One previous cache is retained for old asset requests, with at most two app-version caches after activation; a page kept open across multiple further deployments should reload to keep offline support.
- The production update browser suite serves the actual build under `/picsew-web/`, installs three successive worker versions, checks recent-edit restoration, other-tab survival, offline asset fallback, failed-save blocking/retry and bounded cache retention. The product suite also checks reverse/undo, last-image draft deletion/undo and a deliberately delayed save followed by deletion.
- The follow-up passes the official-registry full/production audit (zero known advisories), lint, 59 unit tests, all five browser suites and Android debug compilation. App update notices, like service workers, require a secure context and browser support.
- The Pages workflow now verifies the live homepage build marker and `build-info.json` against the deployed commit with bounded retries. This check runs on the GitHub runner after deployment; it checks the published revision, not the site's visual layout or real-device behavior.
- Feature release `63a5a45` was published successfully in [Pages run #49](https://github.com/sunalan2025/picsew-web/actions/runs/43231752151), including the new live-revision verification step.

## 2026-12-10: phase 0 data-safety remediation

- Lift image and video import busy state to the app shell. Installed updates are blocked until the current import commits, and a second uploader instance cannot consume a queued system share while another import is still running.
- Return structured file-import results. PWA share batches now remove only accepted files from IndexedDB, retain rejected files for an explicit retry or ignore action, and keep the share URL while work remains. Native Android partial imports remove accepted attachment indices instead of clearing or duplicating the whole batch.
- Persist Android 7–9 SAF exports to an app-cache temporary file plus request metadata before opening the system picker. The selected destination is persisted before writing, allowing an interrupted copy to resume after process recreation. Legacy saves no longer use the web layer's fixed 180-second timeout; MediaStore saves retain it.
- Add native pending-save discovery and discard hooks so a stale SAF task cannot block every later export. The web shell shows a recovery banner when an interrupted native save is detected.
- Add browser regressions for update-during-import blocking and restoration of both images, busy-share queueing, partial-share retention and explicit ignore, interrupted-native-save discard, legacy timeout behavior, MediaStore timeout behavior and busy native responses.
- `npm run check` passes with zero full/production advisories, lint, 62 unit tests and a production build. All six browser suites pass with the locked dependency tree and system Chromium. `npx cap sync android` succeeds. Local Android APK compilation is not verified in this environment because no JDK/`JAVA_HOME` is installed; API 26/28 process-death and system-picker acceptance remains required on a device or emulator.

## 2026-12-10: phase 1 update, share and draft lifecycle remediation

- Service-worker cache names now carry a numeric build sequence. Activation retains the actual previous build rather than relying on CacheStorage key order or lexical content-hash order, so old asset requests remain available offline across updates.
- Inject one shared IndexedDB schema definition into both the app and service worker at build time. Schema changes therefore update the worker hash and cannot leave the share-target writer and editor using different database names, versions or stores.
- Start draft Blob reads before a save enters the IndexedDB queue. A queued save can no longer lose its source image when the editor revokes the Blob URL while an earlier write is still running.
- Recover a stale `?share=` URL from the oldest pending Inbox batch, repair the URL to the recovered ID, and remove it when no batch remains. Inbox read failures are surfaced instead of silently treated as no share.
- Native Android shares are queued as independent batches with IDs, per-batch indices, truncation counts and unreadable-attempt counts. The web layer imports one batch at a time, retains rejected placeholders, removes only accepted zero-based attachment indices, and recovers the next batch after the current one is completed or explicitly ignored.
- Mark an incoming batch consumed before asynchronous acknowledgement. This prevents the upload panel's normal close-after-import behavior from remounting an uploader and importing the same PWA share twice. Failed acknowledgements keep a stable retry action without reimporting accepted images; ignoring rejected files after a failed acknowledgement also clears the already-accepted files so the batch cannot reappear on refresh.
- Add regressions for stale share-ID recovery, acknowledgement failure/retry without duplication, ignoring rejected files after a failed acknowledgement, native batch isolation and zero-based cleanup, draft Blob revocation while queued, queued Blob-read failure handling, deterministic previous-build cache retention and injected schema consistency.
- `npm run check` passes with zero full/production advisories, lint, 62 unit tests and a production build. All six browser suites pass with system Chromium, and `npx cap sync android` succeeds. The temporary browser-only Playwright install was removed with `npm ci`; the locked tree audits clean. Local Android APK compilation remains unverified because no JDK/`java` command is installed, so native batch and SAF behavior still require device/emulator acceptance.

## 2026-12-11: phase 2 mobile experience and discoverability

- Rebuild the narrow-screen header around 44 px icon actions and a single-line save button. The brand text yields space below 380 px, the pending-seam action remains available without wrapping, and 320/360/390/430 px layouts are covered by browser measurements.
- Remove the floating realignment button from the canvas gesture area. The same action remains in the stitch panel, so the previous canvas-center touch target now reaches the artwork directly.
- Replace stacked banners with one prioritized notification region. Share retry/pending actions share a single notice, the region scrolls within a bounded height on short screens, and errors/warnings/information use distinct visual treatments.
- Move help into a focus-trapped modal dialog with Escape/backdrop close, focus restoration and an inert background. Opening help no longer shrinks the canvas.
- Add a visible current-step hint to the three-step guide, keep full accessible labels on compact mobile buttons, and expand mobile range inputs, color swatches, subtabs and panel actions to at least 44 px touch targets.
- Make Dock group toggling compare the current group rather than the exact subtab. Clicking the active group closes the panel; reopening restores that group's last subtab. Panel titles and subtab hints now expose “裁剪与标注” and “外观与水印” more clearly.
- Extend the existing crop and beginner browser suites with compact-header, touch-target, canvas pass-through, help-overlay, single-notification and Dock-memory regressions. All six browser suites pass with system Chromium.
- `npm run check` and `npx cap sync android` pass after restoring the locked dependency tree. Local Android APK compilation and real-device mobile acceptance remain unverified because this environment has no JDK or attached device.

## 2026-12-11: phase 3 export feedback, accessibility and release gate

- Show both the original stitched content size and the final encoded pixel size. Final dimensions now use the same export-width ratio, device-frame padding/bezel, crop/extend mode and rotation as the renderer; PDF page counts and ZIP segment counts are previewed before export.
- Add determinate seam/page/segment progress and cancellation for long stitching and export work. Cancelling a seam match leaves the project unchanged; cancelling alignment during an import keeps the accepted images with unreviewed seams. Aborted workers and image loads are terminated, and cancelled encoding cannot download a partial file.
- Separate success, warning and error notices with distinct colors and icons. Success announcements use status semantics and auto-dismiss; export failures remain alert-level with recovery actions. Export progress is announced through a status region and progressbar.
- Add `aria-pressed` to export format and PDF page-mode toggles, expose friendly color names before hex values, and label the header action “快速保存”. The export panel explains that quick save and export/download share the same format, width, mockup and watermark settings.
- Run all six browser suites as a required step in the Pages deployment workflow before the artifact is uploaded. A browser regression failure now blocks publication.
- Extend unit and browser regressions for final framed/rotated dimensions, PDF/ZIP count previews, pressed states, friendly color labels, success auto-dismiss, worker/render abortion, seam-match cancellation and export cancellation without a download.
- `npm run check` passes with zero full/production advisories, lint, 63 unit tests and a production build. All six browser suites pass with system Chromium, and `npx cap sync android` succeeds. The temporary browser-only Playwright install was removed with `npm ci`; the locked tree audits clean. Local Android APK compilation and real-device acceptance remain unverified because no JDK or attached device is available.

## 2026-12-11: periodic seam ambiguity fix

- Add per-candidate texture support so blank bands cannot win solely through zero pixel error, and stop preferring a longer periodic match when a shorter textured match is equally valid.
- Reject non-neighbouring, similarly scoring candidates that both cover sufficient texture. Sparse documents keep working because short, lower-texture alternatives are excluded by a relative support floor.
- Search below the 40 px automatic-acceptance minimum so a true 12/16/32 px seam can still disqualify a longer exact period; sub-minimum seams are never auto-accepted.
- Add deterministic periodic-table and sub-minimum-period regressions, plus benchmark assertions requiring zero wrong-seam acceptance and a visible pending-seam warning in the UI.
- Secondary review covered 576 periodic fuzz cases across both axes, 12–88 px periods, 2–8× false/true ratios, and dense/sparse/very-sparse textures: wrong acceptance dropped from 24 to 0. The controlled 37-case/92-seam benchmark remains at 0% wrong acceptance and 18.5% strict automatic success.
- `npm run check` passes with zero dependency advisories, lint, 65 unit tests and a production build. The complete browser regression suite passes, including draft restore, offline/share recovery, update activation, mobile layouts, export cancellation and the periodic-table UI warning.

## 2026-12-19: release dependency and CI hardening

- Upgrade Vite from 8.3.5 to 8.3.7 for the fixed development-server advisory and update the transitive `semver` dependency from 7.8.5 to 7.8.6. Full and production official-registry audits return zero known advisories.
- Install temporary Playwright tooling without `--package-lock=false` in both browser workflows so CI keeps the locked Vite/React versions instead of upgrading them during test setup.
- Pin browser workflows to `ubuntu-24.04`; the first release attempt showed that `ubuntu-latest` had moved to Ubuntu 26.04, which Playwright 1.55.0 does not support.
- Re-run `npm run check`: zero advisories, lint, 65 unit tests and a production build all pass with Vite 8.3.7.

## 2026-12-19: workspace scrolling and video import budget

- Make the welcome/import area independently scrollable with safe centering, so expanded video controls no longer extend under the fixed tool dock or become unreachable on short desktop and mobile viewports.
- Remove inline helper copy from the header, step guide, welcome screen, upload zone and inspector; keep functional labels, notices and the optional help dialog.
- Avoid passing an empty `src` to the video preview element, eliminating the browser warning while the object URL is being created.
- Keep the largest prefix of extracted video frames that fits both the 50-image and 80 MP project budgets instead of discarding the whole batch when a long recording crosses the pixel limit. Rejected tail frames are revoked and the UI reports that import was truncated.
- Verify a 19.48-second, 1080×2376 desktop recording end to end: 31 frames extracted, automatic stitching completed with 10 seams flagged for review, the built-in size recovery halved export width, and a 540×16998 PNG (about 4.86 MB) downloaded successfully. Repeated runs were stable.
- `npm run check` passes with zero advisories, lint, 69 unit tests and a production build. All six browser suites pass, including real wheel scrolling, dock clearance, helper-copy removal, video decoding, draft/share/update recovery and export cancellation.
