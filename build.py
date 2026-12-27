#!/usr/bin/env python3
import hashlib
from pathlib import Path
import sys
root = Path(__file__).resolve().parent
source = (root / "upstream/NexusBatchDownload-2.6.0.user.js").read_bytes()
assert hashlib.sha256(source).hexdigest() == "18fba915f7083334daa961a2cc923345a2806ffbdf4e675bb037572eb4fbe706"
header, end, body = source.partition(b"// ==/UserScript==")
assert end and b"// @license     GPL-3.0-or-later" in header
replacements = {
    b"// @name        Nexus Batch Download (Listing Pages)": b"// @name        Nexus Batch Download X",
    b"// @version     2.6.0": b"// @version     2.6.0.1",
    b"// @namespace   NexusBatchDownload": b"// @namespace   https://github.com/Mikeyphw/NexusBatchDownloadX",
}
for a, b in replacements.items():
    assert header.count(a) == 1
    header = header.replace(a,b)
header = b"\n".join(line for line in header.split(b"\n")
                    if not line.startswith((b"// @downloadURL", b"// @updateURL")))
header += b"// @grant       GM_deleteValue\n// @connect     127.0.0.1\n// @downloadURL none\n// @updateURL   none\n"
built = header + end + body + b"\n" + (root / "src/cinderbox-probe.js").read_bytes()
out = root / "NexusBatchDownloadX.user.js"
if "--check" in sys.argv:
    assert out.read_bytes() == built, "Generated userscript differs"
else:
    out.write_bytes(built)
print("Upstream SHA-256 verified; original executable body preserved; probe appended.")
