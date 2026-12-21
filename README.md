# a1vip-dashboard
Dashboard for links for A1VIP Entertainment Events

### Shared dashboard links

Category links now sync through Supabase `a1_button_layout` using the existing staff session. There is no separate button sync key or Cloudflare worker request. Approved staff can read the shared layout; only staff with `a1_staff.is_admin` can save it. Saves use an expected version to reject concurrent overwrites. `buttons.json` is retained as the legacy migration snapshot rather than the live link database.

Existing browser-local additions and pending confirmed moves are migrated automatically when an admin loads the dashboard. New link edits sync after saving, and other signed-in devices refresh the shared layout every 30 seconds. A failed save retains the local layout and reports the failure so the admin can retry. The database was initially populated from the currently published shared layout.

### User links and activity

Admins set shared links in Button Manager and individual starting preferences in Admin → Set User Link Defaults. Each account can use My Buttons to choose visibility and add personal http/https links. Preferences sync through `a1_user_preferences`, with ownership policies and admin override. Hidden links are a display preference, not an access-control boundary. New accounts still require Supabase Auth and an approved `a1_staff` membership; this feature does not grant users account-management privileges.

Regular users open website links in a sandboxed dashboard iframe; admins retain popups and private-ticket shortcuts. Providers may forbid framing or embedded sign-in. The app does not bypass those restrictions, and iframe popups/top navigation are blocked for regular users. The viewer records panel-visible time, capped at elapsed server time; it cannot inspect third-party clicks, typing, or navigation and does not prove work. URLs and query strings are not stored in website history.

Admin → User Login History / Punch Card shows the latest 500 sessions with user/date filters and elapsed totals. Website panel records are a separate list (latest 500). History has admin-only RLS and no direct client write privileges; narrow authenticated functions generate timestamps. Existing JAW/JV admin roles are preserved.

The dashboard locks after 20 minutes without observed dashboard interaction. Input in a cross-origin iframe cannot reliably reset the timer. Reloads reuse the Auth session and cannot revive expired or ended punch cards. Abruptly closed/offline sessions have an explicitly estimated end at last activity plus 20 minutes. Live sessions on multiple devices can overlap, and totals may double-count that time. Browser suspension/offline failures can delay delivery of final events; website durations are the last successfully reported count. This is an application idle timeout; Supabase access tokens follow their normal expiry/revocation rules.

### Admin account management and category access

Admin → Manage Accounts & User Layouts lists every Auth account, including JAW and JV. Admins can add regular users, edit usernames/display names, set a password, disable/restore access, select category permissions, and open Assigned Links / Layout for that account. Administrator roles cannot be granted through this UI; administrator usernames and full category access are protected, and self-disable is rejected. Account changes are recorded without passwords in `a1_account_events`.

A new user's email is optional; a missing email creates a temporary `username@a1vip.invalid` sign-in identity. New usernames sign in through the `a1-account-management` Edge Function, while existing aliases and email sign-in remain supported. The function validates every management caller with Auth and current admin membership before using its server-held Auth credentials. Its gateway JWT switch is off because the password-login operation is public; management actions still require a validated user JWT and an admin membership check inside the handler.

Category permissions apply to navigation and restrictive Supabase RLS policies on invoices, documents, contacts, source snapshots, revisions, and contact photos. Removing a category does not delete shared data. Existing accounts retain their access until edited; new accounts start with no category access until the selected permissions are saved. Disabling removes staff membership immediately and bans sign-in; restoring preserves category restrictions and the account's existing role. Signed-in clients recheck permissions about every 30 seconds. Admin-blocked default links stay hidden in personal layouts, including moved copies. Website permissions remain controlled by each external website.

The header's Refresh App action clears only dashboard asset caches and reloads a fresh page URL, keeping Supabase sign-in storage and saved layouts. Navigation responses also use a versioned network request to avoid reusing an older cached page on phones.

### Secure Vault

Secure Vault opens a standalone screen without the dashboard assistant or third-party scripts. Administrators can add site logins and company purchasing cards. In Manage Accounts → Vault Access, grant site-password access, company-card access, and optional editing to regular staff without changing their administrator role. Then use Share on each entry to assign specific accounts. Every regular account starts with no vault access. New entries are visible to administrators and their creator until sharing changes; an administrator can revoke even the creator's item grant.

Unlock using the existing dashboard password. The server verifies that password and issues a session-bound, five-minute unlock token held only in memory. Switching away, leaving, signing out, and explicit Lock clear rendered secrets; reveal dialogs also close after 30 seconds. The server independently checks current staff membership, the live Auth session, dashboard session state, category access, item assignment, editing permissions, and unlock expiry on every operation. Five unsuccessful unlock attempts within 15 minutes trigger a cooldown. Successful unlocks reset the failure count. No regular account can change sharing or account permissions.

Sensitive entry fields are encrypted at rest by Supabase Vault. Metadata (entry label, host, card last four digits) is separate. All vault tables are in an unexposed private schema and are inaccessible to browser database roles. Browser roles cannot query vault tables, the decrypted view, or the service RPC. The `a1-secure-vault` Edge Function verifies each bearer token with Supabase Auth before the service-only RPC checks authorization. The gateway JWT switch is disabled because the function performs its own Auth verification; there is no anonymous action. No service credential is included in frontend code. This is server-managed encryption, not end-to-end encryption: trusted project administrators retain backend access.

Vault values are not included in assistant search, dashboard exports, local storage, asset caches, or audit records. Audit records contain actor, action, entry ID, target account ID, and server timestamp. Login URLs are opened only on explicit request; this feature does not inject passwords into third-party pages. Clipboard copies remain until the user replaces them. Customer payment processing and customer cards are outside this feature. CVV fields are not collected.

Administrators can use Secure Vault → Import Excel to preview `.xlsx` login workbooks. Parsing runs locally with a pinned, vendored ZIP reader; formulas and external links are never executed or fetched. Select the worksheet, headings, and columns for site/account name, username, password, optional URL, and optional notes. The account/password/unlabelled-site layout is recognized with column A as username, B as password, and C as site/account label. Different site/account labels or usernames remain separate entries, even if they use the same email or password. Passwords remain masked and are preserved exactly, including whitespace. Existing vault entries are kept unless the admin explicitly checks Keep separately to add another login; imported data never overwrites an existing password. Repeat site/account rows can also be kept as separate logins. A login can be saved without a website URL and linked to a dashboard button later.

The preview checks existing identities with the authenticated vault service using only site/account names and usernames. Full selected entries are sent only after Import is clicked. Files are not uploaded or attached to vault records. Cancelling or locking clears parsed cells and the preview. Imports are limited to 200 selected rows per transaction; the server verifies administrator access and the current vault unlock independently. A private receipt makes uncertain-network retries idempotent, with no password/notes values or hashes in receipts. Every administrator sees imported and sales-created entries, and sales accounts receive no automatic sharing. The workbook is a one-time import, not an ongoing Excel sync. No customer credential workbook belongs in the repository or test fixtures.

Deploy both secure-vault migrations and the `a1-secure-vault` function before publishing the frontend. Keep Vault encrypted secrets in your backup/recovery plan. Do not delete or rotate Vault encryption keys without a tested recovery procedure. Use `npm test` for the handler and database authorization suite; `tests/vault.integration.sql` also runs against real Supabase using synthetic records and rollback. Its PGlite substitutes test authorization only; they do not test encryption. `tests/customer-security-live.integration.sql` checks direct database role restrictions without returning real customer rows. Browser QA can use `node scripts/verify-vault-browser.cjs` where Playwright Chromium is installed.

### Al AI assistant

Al supports conversational task planning, dashboard/contact/document searches, invoice/PO drafts, reviewed website-button additions, and deterministic summaries filtered by year, document type and payment state. Invoice history searches include event names, venues and line descriptions, so event-based searches show the related customer on matching invoices. Follow-up context contains the last six user requests and the current public event-search filters; result records are not forwarded to the model. Vault passwords and cards remain excluded.

Deploy the `a1-assistant` Edge Function and configure its server-only `OPENAI_API_KEY` to enable live conversation. Dashboard commands and financial summaries also work without that key. Al settings include a configuration check and opt-in browser voice input with transcript review. See [assistant setup](supabase/functions/a1-assistant/README.md) for deployment, privacy boundaries and validation.

Al also supports Ticketmaster Discovery event lookup using the server-only `TICKETMASTER_API_KEY` (the developer app's Consumer Key). Ask “find events Knicks” or a natural question with artist/team, city and dates. Cards show provider-reported event details, status, public links, source/check time and optional published event price ranges. These ranges are not live seat/section quotes, and fees are not confirmed. Ticketmaster credentials and raw responses are not sent to OpenAI; authenticated staff use the same guarded assistant endpoint. No OAuth/Consumer Secret is needed for Discovery.

Al’s Ticketmaster event buttons open a separate popup in the browser running the dashboard, including for regular staff. When the dashboard is in Safari, these open in Safari without a macOS shortcut or Chrome. The popup uses Safari’s existing cookies: Ticketmaster stays logged out only if Safari is already logged out. It does not sign in, sign out, clear browser cookies, or transfer credentials from another browser. Blocked popups offer a copy-link action. Existing private-ticket-account shortcuts and non-Ticketmaster event links are unchanged.

Al’s natural event search now works as a guided ticket inquiry: it recognizes likely artist-name typos, separates performer keywords from city/state/country, asks for missing location and month, and offers Any Location / Any Month. Florida is sent as `stateCode=FL` and `countryCode=US`, not as an artist keyword or city. Public event-search filters remain in the in-memory conversation so follow-ups can retain the artist while changing city or date. Result headers state the interpreted scope; empty results offer explicit broader searches without silently dropping filters. The direct `find events <keywords>` command remains a quick upcoming-events lookup.

Al can also search SeatGeek alongside Ticketmaster when server-only `SEATGEEK_CLIENT_ID` (and `SEATGEEK_CLIENT_SECRET` if issued) are configured. Matching events can share a card while retaining separate source links, timestamps and event-level prices. Partial provider failures preserve other results. SeatGeek access still requires developer credentials and live verification; individual seat quotes and equivalent-ticket price comparisons are not supplied by this integration. See [assistant setup](supabase/functions/a1-assistant/README.md).

### Skybox API connection

Admins can open Admin → Skybox Connection & Sync, enter the Account ID, Application Token and account API Token, then choose Test Connection & Enable Sync. The backend validates access before storing tokens encrypted in Vault. A scheduled worker imports customers, vendors, invoices, purchase orders and inventory in pages while the dashboard is closed. Completed scans refresh after five minutes; initial history takes multiple passes. Pause and Resume control automatic syncing, and conflicts preserve A1 document edits. See [Skybox setup and boundaries](SKYBOX_IMPORT.md#skybox-api--ticket-ui-workspace).

## Ticket UI

The separate **Ticket UI** dashboard button opens a native, Skybox-style workspace
in A1's navy/green colors. It does not embed the Skybox website. Inventory is grouped
by event in a dense grid with filters, pagination, listing details, and Edit/Sell/Hold
row actions. Broadcast On/Off is shown in its own column, with a dedicated reviewed action that changes only the selected listing’s broadcast flag. Rows-per-page choices, numbered pages, range counts, and direct page jumps support larger inventories. Event headers include an Open seat map viewer using Skybox’s event chartUrl when supplied, with a full-size map link and a clear unavailable state. Separate workspaces cover invoices, purchases, holds, contacts, events,
and reports. The action menu exposes typed forms generated from the official
Skybox OpenAPI contract captured on November 10, 2026 (207 operations). The Sierra
STS-token endpoint is excluded because it belongs to a separate integration.

- The `a1-ticket-ui` Edge Function sends requests to Skybox using the **existing
  encrypted connection**. Account ID, Application Token and API Token stay server-side.
  No credentials need to be entered again. The existing sync function is unchanged.
- Live records and all Skybox actions are **administrator-only**. Regular users with
  existing Seat Sniper permissions can browse the synced inventory snapshot in Ticket
  UI. Ticket UI inherits that category's permissions; this does not expand staff access.
- Skybox itself enforces account/API permissions. Having a documented action in the
  catalog does not establish that this account is permitted to perform it.
- Mutations, including GET-based send-email and resend actions, require an expiring,
  signed review tied to the current user/session and exact payload. A private operation
  ledger prevents replay of the same submission. Provider writes are never retried.
  A timeout or 5xx can leave the result **unknown**: check Skybox before creating a
  new submission. The ledger stores action/status metadata, not payloads or secrets.
- Sell refreshes ticket IDs before preparing an invoice. The user chooses customer,
  ticket IDs and line amounts, then reviews before submitting. Provider validation is
  authoritative; no sales, purchases, payments, refunds or emails run during QA.
- Invoice and PO records written to Skybox are imported by the existing automatic
  inbound sync; they are not also created as separate A1 invoices at submission time.
- All filters/actions beyond the primary tables use schema-driven forms. This is an
  API-backed workspace, **not verified feature-for-feature or pixel-for-pixel parity**
  with the authenticated Skybox website. Unsupported provider responses, large exports
  over 8 MB, and permission denials surface as errors. The broad catalog has synthetic
  contract/authorization tests; each write workflow still needs account-level acceptance
  testing with deliberately chosen records before operational use.

Deploy `20261110232624_ticket_ui_operations.sql` and the new `a1-ticket-ui` Edge
Function (JWT validation is performed explicitly with Auth plus current-session DB
checks) before publishing the frontend. The new function uses the same CORS origins
and shared request pacing as the existing Skybox sync. Run `npm test`; browser QA uses
synthetic data, including the sale review step, without sending any real transaction.
Regenerate the documented contract with `python scripts/update-ticket-catalog.py`
only after reviewing upstream API changes.

Seat Sniper is a dedicated outside-ticket search using Ticketmaster and SeatGeek, with event, state and date filters. Skybox inventory and actions live in Ticket UI; connection and sync controls remain in Admin. Opening Seat Sniper does not query Skybox.

When Skybox has no chart, Ticket UI can search the existing Ticketmaster/SeatGeek connection for the same event date and location. Candidate events are shown for operator verification; charts are never silently attached to a different event. Ticketmaster Discovery static seating charts appear in Ticket UI and Seat Sniper when returned. SeatGeek event-page links provide an external fallback; its public API is not treated as an embeddable-map API. Coverage is not universal, and static charts do not indicate live seat availability.

Live Ticket UI inventory includes green/red broadcast indicators with explicit On/Off labels (unknown status stays gray), and inventory views for all account inventory, available for sale, and not listed for sale. Available for sale uses Skybox’s documented listed=true, available ticket status, and positive quantity filters; availability is still confirmed by Skybox at sale time. Sale-status filters are disabled for snapshots because they lack live listing metadata. Listing checkboxes support page selection and cross-page selections, with reviewed bulk broadcast on/off actions. Filters, workspace changes and sign-out clear selections; pagination retains them.

The map viewer and Seat Sniper link to verified hosted interactive venue maps for Hard Rock Stadium, Madison Square Garden (basketball/hockey), Yankee Stadium, and Citi Field. `venue-links.js` maintains exact venue-name/state matches, source URLs, and layout labels. Other venues continue to use provider maps. Ticketmaster/SeatGeek comparison links prefer API-returned event URLs, with public searches as fallback; users confirm the same date and venue. These links open new tabs without copying or embedding third-party map assets, and respect blocked-link settings.

Interactive-map, full-size chart and ticket-comparison anchors explicitly use normal browser tabs, including for regular users. They bypass the ordinary app-style popup interception while retaining blocked-link enforcement. Other dashboard links keep their existing behavior. IOMEDIA links include guidance for the initial Start/Exit tour screen; Hard Rock’s viewer was manually checked through to the rendered stadium map in a full browser tab.

Al supports read-only Skybox lookups through the existing saved connection: “find inventory Dolphins”, “find Skybox invoice 12345”, “find Skybox purchases for Yankees”, and Skybox customer/vendor searches. Natural-language planning uses the same lookup path. Model requests contain user text and a validated plan only; Skybox records and credentials stay out of prompts. Inventory defaults to upcoming events. Admins query live records; regular staff retain synced-inventory access and fall back to permitted saved documents/contacts for other searches. Invoice/purchase keyword searches check both customer/vendor names and performer/event names, merge matching IDs, and expose further pages. Exact-record buttons open the matching Ticket UI workspace and retrieve the record afresh. Imported invoices offer their saved Invoices & POs editor as well as the live Ticket UI view; opening a saved editor retains the existing unsaved-work confirmation. No assistant search submits a sale, changes inventory, broadcasts listings, sends invoices, or saves a document. Deploy the updated `a1-assistant` planner and publish cache release v81 together. Automated checks use synthetic records; authenticated live Skybox acceptance remains to be verified on the user's account.

Inventory free-text searches in Ticket UI and Al use Skybox `eventKeywords`, not the `event` filter. Live verification on 2026-11-11 returned zero listings for `event=Dolphins` versus 18 upcoming listings for `eventKeywords=Dolphins`, including New York Jets at Miami Dolphins. Al also routes event-first commands such as “Dolphins Inventory” directly to inventory lookup without a model request. Regression tests cover both entry points, paging, exact IDs, and clearing filters. Cache release v82 publishes this frontend correction; no provider or database writes are involved in the lookup.

## Season Tickets

Season Tickets is an internal shared holder directory, separate from dashboard sign-in accounts and from Skybox inventory. The top-level button replaces Suites; Suites is now reached from Ticket Accounts, preserving existing links, category permissions, button moves and the read-only user preview. Staff with Suites-only access retain the parent navigation without gaining access to Ticket Accounts links.

Each entry describes one holding: holder/company, phone/email and preferred contact, venue, team/artist or event/series, city/state, season, ticket type, section/row/seats, quantity, willingness to sell, last-contact and follow-up dates, and notes. Search matches all those fields. Availability and ticket-type filters, adjustable page sizes, direct Call/Email links and an editable form support follow-up. Archive is reversible via the status field and the Archived filter; there is no permanent-delete action. Call/Email require the operator to choose the link; saving never sends a message.

Records live in `public.a1_season_ticket_holders` behind staff/category RLS. `a1_save_season_holder` validates fields and rejects stale versions; server-side triggers own version/audit metadata. Data is loaded only on entering the section, stays in session memory, and clears on sign-out/access changes. Existing staff grants and new-account database defaults are preserved. Admins can assign Season Tickets in Manage Accounts → Profile & Categories after creating an account. Account-management authentication code does not change.

Apply `20261112074418_season_ticket_holders.sql` before frontend cache release v83. `npm test` covers form persistence, search/archive, stale writes, sign-out, nested Suites permissions and Postgres RLS. Synthetic save/edit/archive/access tests also passed against production inside a rolled-back transaction; no sample holders remain. The local browser preview could not connect to the workspace server, so visual/browser acceptance remains unverified.

Season Tickets uses the dashboard's navy/slate surfaces, gold headings/actions, dark form inputs, shared button colors and borders. Suites is now an inline subsection beneath the existing Ticket Accounts button grid, using the same link-button renderer. There is no separate Suites page or back button. Existing `luxury` category links and permission checks remain; legacy navigation/Al/button moves to that category open Ticket Accounts and scroll to the Suites grid. Each inline group independently respects its original category permission. Frontend cache release v84.

Outlook links (`outlook.office.com`, `outlook.office365.com`, `outlook.live.com`, and `outlook.cloud.microsoft`) open normal browser tabs for both admins and staff, preserving their saved URL/path and Microsoft sign-in context instead of using app-style popup features. The shared exact-host policy retains blocked-link enforcement and does not match lookalike domains or URL text. Other dashboard links retain their existing behavior. Frontend cache release v85; authenticated Outlook acceptance must be checked in the user's browser.


### Automatic recovery drafts

Invoices & Purchase Orders has separate **Invoices** and **Purchase Orders** workspaces, each with its own editor, history, presets, and draft recovery. Purchase orders choose vendors, invoices choose customers, and PO-to-invoice conversion continues to support the default 30% or a custom markup. After an invoice is permanently saved, both editors show clickable internal references using the existing source purchase-order ID; customer-facing PDFs and emails do not expose vendor costs or markup. Dates can be typed as MM/DD/YYYY (ISO YYYY-MM-DD is also accepted) or picked using the optional calendar; validated dates are stored as ISO. Hotel nights default to check-out minus check-in; a manual days/nights override persists, and **Use calculated nights** restores the automatic count.

Changed invoice/PO drafts remain in memory during editing and get a separate cloud recovery record with a UUID and `DRAFT-xxxxxxxx` label: first automatic upload after ten minutes (checked every 30 seconds), then at most every ten minutes. Device recovery is written after 30 minutes of dashboard inactivity, when leaving the editor, or as a safety checkpoint when closing the page or signing out. **Save Draft Now** explicitly checks and saves the database draft earlier without forcing a device copy. In each workspace, **Recover Latest Draft** checks the database once and offers the newest matching saved database or device copy. **Drafts** lists individual recovery copies. Use the same staff login across devices. Cloud lists contain metadata only; payloads are fetched only for explicit restore/reconciliation. Other document/contact editors retain their earlier local recovery cadence. Photos/attachments must be reselected.

`a1_cloud_invoice_draft` exposes a guarded private store; browser roles have no direct table access. Every action requires current staff/category permission, an enabled account, a live Auth session and an active dashboard activity session. Owner IDs come from the authenticated session. Expected outcomes are JSON, never serialization errors. Database limits: 256 KiB payloads, 100 active drafts per user, 60 requests/minute/user, six draft mutations/minute/user and 60 mutations/minute globally. Automatic updates require ten minutes between writes to a draft; explicit updates require fifteen seconds. Identical payloads do not update the draft. Try-locks reject contention immediately; lock waits are capped. Financial numbering uses the existing invoice/PO sequences with at most twenty collision attempts.

The client permits one draft/final-save request at a time, sends raw single-attempt HTTP requests (bypassing SDK RPC retry policies), and persists a circuit breaker before uploads. Network failures, conflicts, throttles and pauses stop automatic writes for that draft; no automatic retry loop runs. **Save Draft Now** explicitly reconciles an unknown result before retrying. Unfinished edits remain in memory on upload failures and follow the local fallback schedule. This bounds this feature's work; it is not a guarantee against unrelated database workload or infrastructure incidents.

Explicit **Save Invoice / Save PO** atomically writes the financial record and closes the draft, with a receipt for idempotent repeat submissions. New documents receive permanent numbers only then. Existing records retain their numbers and use optimistic versions. Edits made during a pending save remain recoverable under a fresh draft identity. Cloud conflicts never overwrite a newer draft: restore the database version to review it; a divergent local copy is preserved separately. Discarding a database draft does not remove device copies or saved documents. Draft content and closed-save receipts persist until account deletion; no background cleanup scan runs. Browser copies are unencrypted and clearing browser data removes them.

Administrators can pause or enable cloud autosave from **Invoices & POs → Drafts**. The migration starts paused so it can be tested before enabling. Pausing blocks draft uploads while retaining cloud recovery reads and explicit financial saves. Other open tabs learn about a pause on their next attempted upload or explicit list refresh.

The legacy `a1_recovery_drafts` table remains read-only, and its old write RPC remains disabled with PT410. **Recover older database drafts** explicitly copies permitted old records locally. Never reintroduce SQLSTATE 40001 for application conflicts: it previously caused this project's PostgREST to retry indefinitely and exhaust connections. This release uses cache v92.

Validation includes fake-clock cadence and failure tests, one-shot HTTP transport tests, owner/session/category isolation, quotas, payload limits, optimistic conflicts and atomic/idempotent finalization. `tests/cloud-drafts.integration.sql` uses rolled-back synthetic fixtures and no number allocation, suitable for live verification. **`tests/cloud-draft-numbering.integration.sql` is local-only**, because sequence allocation does not roll back.

### Temporary dashboard maintenance

`supabase-config.js` supports `maintenanceEnabled: true` to pause dashboard entry during connection problems; normal authenticated entry is restored in v90. Dashboard, vault and password-reset pages show a static notice without starting Supabase authentication, saved-session restoration or normal application initialization. Existing browser credentials and recovery drafts are retained. This is a dashboard maintenance gate; it does not revoke provider tokens, change Supabase Auth configuration, or forcibly refresh tabs that were already open. To reopen entry, set the flag to `false` and publish. Cache release v88 includes this gate.


### Temporary access without sign-in

With `maintenanceEnabled: true` and `publicLinksEnabled: true`, the main URL opens a separate website-button view without calling Supabase. Dashboard Auth/data guards remain enabled; Vault and reset-password routes retain the maintenance screen. This mode does not mark visitors as staff or expose protected records. Setting `maintenanceEnabled: false` restores normal authenticated entry.

`public-links.json` is a sanitized static export of website links already present in the public repository’s `buttons.json` and default `SEED` buttons. It includes no database-derived link export. It contains only labels, category names and ordinary HTTPS destinations. Query strings, fragments, credential-bearing URLs, file-share capability links and administrator-only categories are excluded. External websites still require their own authentication. Temporary mode supports category buttons and search but does not save link edits, record activity, restore drafts or run connected tools. Cache release v89 includes this mode.
