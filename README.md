# NexusBatchDownloadX

Independent GPL-3.0-or-later source fork of **Nexus Batch Download (Listing
Pages) 2.6.0** by nanmuk, including **Nexus No Wait ++ 2.2.10** by
Torkelicious. See LICENSE and upstream/ for the unmodified user-supplied
baseline. Original listing:
https://greasyfork.org/en/scripts/584715-nexus-batch-download-listing-pages
Bundled project: https://github.com/torkelicious/nexus-no-wait-pp

Baseline SHA-256:
`18fba915f7083334daa961a2cc923345a2806ffbdf4e675bb037572eb4fbe706`.

Modified 2026-12-26: independent name/namespace/version and update identity,
plus an opt-in Cinderbox transport probe. No original download logic is changed. USF03 adds a separate registration action; USF04 adds explicitly authorized native downloads of registered exact files only. No new provider access mechanism or automatic install.
Upstream and fork must not both be enabled. Stable updates are published through GitHub Releases after CI passes.

## Install and update

[Install the latest stable userscript](https://github.com/Mikeyphw/NexusBatchDownloadX/releases/latest/download/NexusBatchDownloadX.user.js)

Open the link in Iceraven with Tampermonkey installed. If you already use
NexusBatchDownloadX 2.6.0.8 or earlier, accept the replacement/update once
(without uninstalling the existing script). Its name and namespace are
unchanged, so Tampermonkey can retain the existing script's settings and
remembered Cinderbox authorization. Those older versions explicitly disabled
updates, so this one-time migration is required. Enable automatic script
updates in Tampermonkey, or use its Check for userscript updates command.

The stable metadata endpoint is
https://github.com/Mikeyphw/NexusBatchDownloadX/releases/latest/download/NexusBatchDownloadX.meta.js.
It advertises only published releases. Do not install from a feature branch
or from a raw main URL if you want the tested stable channel.

## Install and test

Install NexusBatchDownloadX.user.js in Tampermonkey (Iceraven); disable the
original and standalone No Wait++ to avoid duplicate handling. Existing
upstream settings are in a separate namespace and are not migrated.

Use Cinderbox Settings → Nexus browser downloads → NexusBatchDownloadX batch management → Start test. Keep the app alive, open Nexus,
click **Cinderbox** on the floating toolbar, then **Pair once & test** in the panel. Permit 127.0.0.1 only, enter the displayed code
promptly, and check the app reports one authenticated reply. Run Test
connection again, then Revoke. App count and browser reply
should agree. Forget session clears only script-side credentials.
Stop in the app to invalidate the native token. Window expires in ten minutes.

No Nexus credentials are sent to the probe, and normal NXM handling is
unchanged. The script uses anonymous GM_xmlhttpRequest with redirect refusal;
a current Tampermonkey build supporting redirect:error is required.
Actual Iceraven/Android transport is not yet physically qualified.

## Register a complete batch (USF03, v2.6.0.2)

1. Open Cinderbox Settings → Nexus browser downloads → **Start batch registration**.
   This explicitly enables identity-only registration for that paired window.
2. Open the Cinderbox toolbar panel and pair using the shown code.
3. Select Stardew Valley exact files in the ordinary download list. Open **Cinderbox**
   from the floating toolbar, Settings, or the list More menu. Choose **Register list**
   and confirm the entire selection.
4. Verify the browser receipt and Cinderbox matching batch ID prefix and count.
   No item is removed from the list or started. Normal Download all remains
   independent. If interrupted, re-pair and choose Resume registration.

Limits: 1–500 unique exact files; one game (Stardew Valley), 20 files per page.
An identical ordered list has the same identity and is idempotent. Mixed games,
invalid IDs, partial and conflicting manifests are refused. Native admission
stores only exact IDs in private storage. It does not establish Nexus download
authorization or perform any download. A differently ordered list is a new
batch. Browser Forget pending batch clears only its local snapshot, not native
staging. Native admission is capped at 32 records, with no silent eviction.
Registration alone never starts native downloads.

## Native batch download orchestration (USF04, v2.6.0.3)

Start a Cinderbox **batch download window**, confirm local admission and pair.
Register the entire selected Stardew Valley list as above. Choose
**Start registered downloads** in the Cinderbox panel after selecting
1–4 in-flight native jobs (the native archive transfer worker remains serial).
Cinderbox claims exact registered files as capacity permits; the userscript
requests only the claimed file's fresh NXM authorization. No links, cookies
or API keys are persisted by this integration. A complete native review receipt
is not an install. Every batch archive requires explicit native review.

Use **Stop requesting links** to stop browser scheduling; native
admitted jobs continue. Stop/revoke in Cinderbox to reject new handoffs.
To resume, pair again and start the same registered, ordered download list.
Native rate limiting and transient preallocation failures have bounded retries;
ambiguous/allocated failures stop for inspection rather than blindly replay.
Standard download modes and the list itself stay unchanged.

## Native installation policies (USF05)

In compatible Cinderbox native reviews, choose Ask, Merge, or Atomic clean
replacement for the remaining registered batch, optionally override the
current archive or individual installed manifests, and select an existing
category for newly installed mods. Existing nested mods stay in place.
Preferences persist locally across process restarts; each archive still
requires explicit confirmation. No browser code or extra permission is
needed for this native-only feature.

## Native batch management (USF06, v2.6.0.4)

Use **Cinderbox → Native batch → Refresh status** while the paired window
is open. Navigate pages and inspect exact file identities, priorities,
progress and status. Use the actual action buttons and confirm. Pause/resume
handoffs, cancel unallocated files, reorder ready rows, retry safe failures,
or pause/resume/cancel an eligible native transfer. Admitted transfer actions
are requests: refresh to see the confirmed native journal outcome.
The batch manifest is unchanged. Uncertain outcomes require inspection; no
automatic replay of allocated failures. Each archive still needs review.
Native saved runs can be opened offline; new download authorizations require
re-pairing and starting the same registered ordered list. Batch pause and
cancel pending do not stop previously admitted native transfers.

## Installation outcomes and recovery (USF07, v2.6.0.5)

The same native-batch panel reports confirmed historical installations,
discarded archives, unverified legacy completions, exact-file diagnostics
and safe retry eligibility. Cinderbox's Downloads and Settings dashboards
show the same native state. No browser action can approve an installation.
Known safe failures need fresh authorization; uncertain outcomes require
inspection. Old completion labels are not proof of installation.

## First-party Cinderbox UI (USF08, v2.6.0.6)

All Cinderbox actions are in the script UI. The dedicated toolbar button,
Settings section and download-list More entry open one shared panel.
Tampermonkey retains only a single optional Cinderbox opener. Pairing uses
a browser-owned nine-digit code prompt; all other controls use the panel,
including in-flight job preference, explicit confirmation, status pages
and per-file controls. Opening the panel does not issue loopback requests.
Refresh status explicitly to observe native progress and outcomes.

Stop releases an unallocated live claim when possible; the lease expires
safely if the browser is killed or connection revoked before release.
Already-admitted jobs and all archive review decisions remain native.

## Direct connection (USF09, v2.6.0.7)

In Cinderbox, enable direct connection once and enter the initial code in
the Cinderbox toolbar panel. The script keeps its grant in private
Tampermonkey storage; Cinderbox keeps a derived verifier in private
no-backup storage. Opening Cinderbox after process death restores the
listener automatically. Registration, handoffs and status automatically
renew short-lived session tokens using a fresh challenge and proof, with
no further code entry. There is no background network activity solely
from opening the script panel. Stop / revoke in Cinderbox removes trust.
If only the browser forgets, revoke in Cinderbox before enrolling again.
The app must be running; Android may terminate it in the background.
Archive review is unchanged.

## Launch Cinderbox automatically (USF10, v2.6.0.8)

After the one-time direct connection authorization, select **Download with
Cinderbox** in the floating toolbar panel and confirm. The script uses a
credential-free Android launch link when the process is cold or unknown,
waits for the authenticated bridge, registers the exact list, and starts
native handoffs. A recently verified live connection is tested directly.
If Android opens Cinderbox in front of Iceraven, return to the browser if
needed so the userscript can continue. An explicit Open Cinderbox action is
available if the browser blocks external launch. No background service,
new pairing code, or automatic archive installation is required.

## USF11 — Stable release channel (2.6.0.9)

`VERSION` is the single version source. To publish a new release, increment
it, run `python build.py`, commit the generated userscript and metadata, and
merge the PR after both CI jobs pass. The main-branch workflow automatically
creates a draft versioned GitHub release, verifies its three uploaded files
(userscript, metadata and SHA256SUMS), then publishes it as latest. It refuses
a stale commit, a downgrade, conflicting tags or changed bytes at an already
released version. Unchanged-version reruns verify the existing assets and
skip; complete matching drafts can resume, but incomplete or conflicting
drafts must be inspected before removal/retry. Prior releases are retained.
Userscript-manager automatic updates depend on the manager's update settings.
No Cinderbox app changes or private repo access are required.

## Development

```sh
python build.py --check
node --check NexusBatchDownloadX.user.js
node --test tests/*.test.js
```

Generate the installable source with `python build.py`. The build checks the
upstream SHA-256 and applies exact, source-bound registration, orchestration and mutual-exclusion hooks; upstream download logic is unchanged. The optional cross-repository wire tests use a native test fixture. Hosted CI includes the generated script browser fixture at 1024px and 360px using Playwright Chromium; actual Iceraven/Tampermonkey requires physical acceptance.


## CB-MOD20 — Cinderbox batch ZIP export (2.6.0.11)

Open the Cinderbox panel and choose **Download ZIP for Cinderbox**. The normal
browser transfer pipeline downloads the selected Stardew Valley files in ZIP
parts, honoring the existing library / picture / HTML preferences. Import those
files in Companion's Local Mods archive picker. No pairing or per-file NXM
handoff is used for this route. Each part includes an inert cinderbox-batch.json
catalog even when HTML and images are switched off. Existing ZIPs remain
compatible. Catalog entries are advisory, not proof of a native download or install.
