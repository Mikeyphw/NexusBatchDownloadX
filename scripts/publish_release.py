#!/usr/bin/env python3
"""Publish only the generated files from the qualified public main commit."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = "Mikeyphw/NexusBatchDownloadX"
BASE = f"https://github.com/{REPO}/releases/latest/download/"
SCRIPT = "NexusBatchDownloadX.user.js"
META = "NexusBatchDownloadX.meta.js"
SUMS = "SHA256SUMS"
VERSION_RE = re.compile(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){3}")


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def version_tuple(value):
    require(isinstance(value, str) and VERSION_RE.fullmatch(value), "Invalid release version")
    return tuple(map(int, value.split(".")))


def release_files(root=ROOT):
    version = (root / "VERSION").read_text(encoding="ascii").strip()
    version_tuple(version)
    script = (root / SCRIPT).read_bytes()
    meta = (root / META).read_bytes()
    end = b"// ==/UserScript=="
    require(script.count(end) == 1 and script.split(end, 1)[0] + end + b"\n" == meta,
            "Metadata does not exactly match userscript")
    fields = {}
    for line in meta.decode("utf-8").splitlines():
        if line.startswith("// @"):
            key, value = line[4:].split(None, 1)
            fields.setdefault(key, []).append(value)
    for key, value in {"name": "Nexus Batch Download X", "namespace": f"https://github.com/{REPO}",
                       "version": version, "updateURL": BASE + META, "downloadURL": BASE + SCRIPT}.items():
        require(fields.get(key) == [value], "Unexpected metadata field: " + key)
    files = {SCRIPT: script, META: meta}
    files[SUMS] = "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n"
                         for name, data in files.items()).encode("ascii")
    return version, files


class GitHub:
    def run(self, *args):
        return subprocess.check_output(["gh", *args])

    def api(self, endpoint, *args):
        return json.loads(self.run("api", endpoint, *args))

    def asset(self, asset_id):
        return self.run("api", f"repos/{REPO}/releases/assets/{asset_id}",
                        "-H", "Accept: application/octet-stream")


def verify_assets(gh, release, files):
    assets = release["assets"]
    require(len(assets) == len(files) and {a["name"] for a in assets} == set(files),
            "Release asset set differs; inspect draft or bump version")
    for asset in assets:
        expected = files[asset["name"]]
        require(asset["size"] == len(expected) and gh.asset(asset["id"]) == expected,
                "Release asset bytes differ: " + asset["name"])


def publish(gh, sha, directory, root=ROOT):
    require(re.fullmatch(r"[0-9a-f]{40}", sha), "Expected exact commit SHA")
    version, files = release_files(root)
    tag = "v" + version
    repo = gh.api(f"repos/{REPO}")
    require(repo["full_name"] == REPO and not repo["private"] and repo["default_branch"] == "main",
            "Refusing publication outside expected public repository")
    def head():
        return gh.api(f"repos/{REPO}/git/ref/heads/main")["object"]["sha"]
    if head() != sha:
        print("STALE_MAIN: no release published")
        return
    releases = [r for page in gh.api(f"repos/{REPO}/releases?per_page=100", "--paginate", "--slurp") for r in page]
    stable = [r for r in releases if not r["draft"] and not r["prerelease"]]
    for r in stable:
        require(r["tag_name"].startswith("v"), "Unrecognized stable release tag")
        require(version_tuple(r["tag_name"][1:]) <= version_tuple(version), "Refusing release downgrade")
    same = [r for r in releases if r["tag_name"] == tag]
    require(len(same) <= 1, "Ambiguous version release")
    def tag_sha():
        refs = gh.api(f"repos/{REPO}/git/matching-refs/tags/{tag}")
        exact = [r for r in refs if r["ref"] == "refs/tags/" + tag]
        require(len(exact) <= 1, "Ambiguous release tag")
        if not exact:
            return None
        obj = exact[0]["object"]
        if obj["type"] == "tag":
            obj = gh.api(f"repos/{REPO}/git/tags/{obj['sha']}")["object"]
        require(obj["type"] == "commit", "Release tag must resolve to a commit")
        return obj["sha"]
    if same and not same[0]["draft"]:
        require(not same[0]["prerelease"] and tag_sha() is not None, "Release is not stable/tagged")
        verify_assets(gh, same[0], files)
        require(gh.api(f"repos/{REPO}/releases/latest")["id"] == same[0]["id"],
                "Existing version is not the latest stable release")
        print("ALREADY_RELEASED: exact assets verified; no changes")
        return
    require(tag_sha() in (None, sha), "Version tag points to another commit")
    if same:
        release = same[0]
        require(not release["prerelease"] and release["target_commitish"] == sha,
                "Existing draft targets a different commit")
    else:
        directory.mkdir(parents=True, exist_ok=True)
        for name, data in files.items():
            (directory / name).write_bytes(data)
        gh.run("release", "create", tag, *(str(directory / name) for name in files),
               "--repo", REPO, "--target", sha, "--draft",
               "--title", f"NexusBatchDownloadX {version}",
               "--notes", f"Stable CI-qualified userscript {version}. Source: {sha}.")
        drafts = [r for page in gh.api(f"repos/{REPO}/releases?per_page=100", "--paginate", "--slurp")
                  for r in page if r["tag_name"] == tag]
        require(len(drafts) == 1, "Draft not found uniquely")
        release = drafts[0]
        require(release["draft"] and not release["prerelease"] and release["target_commitish"] == sha,
                "New release draft identity differs")
    verify_assets(gh, release, files)
    require(head() == sha and tag_sha() in (None, sha), "Main or tag changed; draft left unpublished")
    gh.run("release", "edit", tag, "--repo", REPO, "--draft=false", "--latest")
    published = gh.api(f"repos/{REPO}/releases/latest")
    require(published["id"] == release["id"] and published["tag_name"] == tag and tag_sha() == sha,
            "Published release identity differs")
    verify_assets(gh, published, files)
    print(f"PUBLISHED {tag}: exact source and assets verified")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--commit", required=True)
    parser.add_argument("--directory", type=Path, required=True)
    args = parser.parse_args()
    subprocess.run(["python3", str(ROOT / "build.py"), "--check"], check=True)
    publish(GitHub(), args.commit, args.directory)
