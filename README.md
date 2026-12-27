# NexusBatchDownloadX (USF01–02)

Independent GPL-3.0-or-later source fork of **Nexus Batch Download (Listing
Pages) 2.6.0** by nanmuk, including **Nexus No Wait ++ 2.2.10** by
Torkelicious. See LICENSE and upstream/ for the unmodified user-supplied
baseline. Original listing:
https://greasyfork.org/en/scripts/584715-nexus-batch-download-listing-pages
Bundled project: https://github.com/torkelicious/nexus-no-wait-pp

Baseline SHA-256:
`18fba915f7083334daa961a2cc923345a2806ffbdf4e675bb037572eb4fbe706`.

Modified 2026-12-26: independent name/namespace/version and update identity,
plus an opt-in Cinderbox transport probe. No original download logic is
changed; no new provider access, routing, batch admission or automated install.
Upstream and fork must not both be enabled. No automatic fork updates until
a distribution channel is qualified.

## Install and test

Install NexusBatchDownloadX.user.js in Tampermonkey (Iceraven); disable the
original and standalone No Wait++ to avoid duplicate handling. Existing
upstream settings are in a separate namespace and are not migrated.

Use Cinderbox Settings → Nexus browser downloads → Tampermonkey connection
test → Start test. Keep the app alive, open Nexus and select **Cinderbox:
Pair & test** in Tampermonkey. Permit 127.0.0.1 only, enter the displayed code
promptly, and check the app reports one authenticated reply. Run Test
connection again, then Revoke connection. App count and browser reply
should agree. Forget local session clears only script-side credentials.
Stop in the app to invalidate the native token. Window expires in ten minutes.

No Nexus credentials are sent to the probe, and normal NXM handling is
unchanged. The script uses anonymous GM_xmlhttpRequest with redirect refusal;
a current Tampermonkey build supporting redirect:error is required.
Actual Iceraven/Android transport is not yet physically qualified.

## Development

```sh
python build.py --check
node --check NexusBatchDownloadX.user.js
node --test tests/probe.test.js
```

Generate the installable source with `python build.py`. The build checks the
upstream SHA-256 and preserves its executable body byte for byte.
