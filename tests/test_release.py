import hashlib
import tempfile
import unittest
from pathlib import Path
from scripts.publish_release import META, REPO, SCRIPT, SUMS, publish, release_files

SHA = "a" * 40
OTHER = "b" * 40


class FakeGitHub:
    def __init__(self):
        self.head = SHA
        self.public = True
        self.releases = []
        self.tag = None
        self.commands = []
        self.asset_bytes = {}
        self.latest = None
        self.corrupt = False
        self.move_main = False

    def api(self, endpoint, *args):
        if endpoint == f"repos/{REPO}":
            return {"full_name": REPO, "private": not self.public, "default_branch": "main"}
        if endpoint.endswith("/heads/main"):
            return {"object": {"sha": self.head}}
        if endpoint.endswith("/releases?per_page=100"):
            return [self.releases]
        if endpoint.endswith("/releases/latest"):
            return self.latest
        if "/matching-refs/tags/" in endpoint:
            tag = endpoint.rsplit("/", 1)[1]
            return ([{"ref": "refs/tags/" + tag, "object": {"sha": self.tag, "type": "commit"}}]
                    if self.tag else [])
        if endpoint == f"repos/{REPO}/releases" and "POST" in args:
            self.commands.append(("release", "create"))
            tag = next(x.split("=",1)[1] for x in args if x.startswith("tag_name="))
            release = {"tag_name": tag, "draft": True, "prerelease": False,
                       "target_commitish": SHA, "id": 1, "assets": []}
            self.releases.append(release)
            if self.move_main:
                self.head = OTHER
            return {**release, "assets": []}
        if endpoint.startswith("https://uploads.github.com/"):
            data = Path(args[args.index("--input")+1]).read_bytes()
            name = endpoint.split("name=")[1]
            i = len(self.asset_bytes)
            self.asset_bytes[i] = data + b"bad" if self.corrupt and i == 0 else data
            asset = {"name": name, "size": len(data), "id": i}
            self.releases[0]["assets"].append(asset)
            return asset
        if endpoint.endswith("/releases/1"):
            if "PATCH" in args:
                self.commands.append(("release", "edit"))
                self.releases[0]["draft"] = False
                self.tag = SHA
                self.latest = self.releases[0]
            return self.releases[0].copy()
        raise AssertionError(endpoint)

    def asset(self, asset_id):
        return self.asset_bytes[asset_id]


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.gh = FakeGitHub()
        self.version, self.files = release_files()

    def publish(self):
        publish(self.gh, SHA, self.directory)

    def test_metadata_assets_and_checksums(self):
        self.assertEqual(set(self.files), {SCRIPT, META, SUMS})
        self.assertTrue(self.files[SCRIPT].startswith(self.files[META]))
        for name in (SCRIPT, META):
            self.assertIn(hashlib.sha256(self.files[name]).hexdigest() + "  " + name,
                          self.files[SUMS].decode())

    def test_draft_verified_before_publish_and_rerun_is_noop(self):
        self.publish()
        self.assertEqual([c[1] for c in self.gh.commands], ["create", "edit"])
        self.assertEqual(self.gh.latest["tag_name"], "v" + self.version)
        self.publish()
        self.assertEqual(len(self.gh.commands), 2)

    def test_partial_draft_upload_continues_by_id_without_recreating(self):
        tag = "v" + self.version
        self.gh.asset_bytes[0] = self.files[SCRIPT]
        self.gh.releases = [{"tag_name": tag, "draft": True, "prerelease": False,
                             "target_commitish": SHA, "id": 1,
                             "assets": [{"name": SCRIPT, "size": len(self.files[SCRIPT]), "id": 0}]}]
        self.publish()
        self.assertEqual([c[1] for c in self.gh.commands], ["edit"])
        self.assertEqual(len(self.gh.latest["assets"]), 3)

    def test_other_commit_draft_is_not_adopted(self):
        self.gh.releases = [{"tag_name": "v" + self.version, "draft": True,
                             "prerelease": False, "target_commitish": OTHER, "id": 1, "assets": []}]
        with self.assertRaisesRegex(RuntimeError, "different commit"):
            self.publish()
        self.assertEqual(self.gh.commands, [])

    def test_corrupt_asset_does_not_publish(self):
        self.gh.corrupt = True
        with self.assertRaisesRegex(RuntimeError, "[Aa]sset bytes differ"):
            self.publish()
        self.assertTrue(self.gh.releases[0]["draft"])
        self.assertEqual(len(self.gh.commands), 1)

    def test_stale_or_private_does_not_publish(self):
        self.gh.head = OTHER
        self.publish()
        self.assertEqual(self.gh.commands, [])
        self.gh.public = False
        with self.assertRaisesRegex(RuntimeError, "public repository"):
            self.publish()

    def test_main_moves_after_draft_leaves_it_unpublished(self):
        self.gh.move_main = True
        with self.assertRaisesRegex(RuntimeError, "Main or tag changed"):
            self.publish()
        self.assertTrue(self.gh.releases[0]["draft"])
        # Rerun with exact qualified commit and complete matching draft.
        self.gh.head = SHA
        self.publish()
        self.assertEqual([c[1] for c in self.gh.commands], ["create", "edit"])

    def test_conflicting_tag_and_downgrade(self):
        self.gh.tag = OTHER
        with self.assertRaisesRegex(RuntimeError, "another commit"):
            self.publish()
        self.gh.tag = None
        self.gh.releases = [{"tag_name": "v999.0.0.0", "draft": False, "prerelease": False}]
        with self.assertRaisesRegex(RuntimeError, "downgrade"):
            self.publish()
        self.assertEqual(self.gh.commands, [])

    def test_same_version_changed_bytes_refused(self):
        self.publish()
        self.gh.asset_bytes[0] += b"bad"
        with self.assertRaisesRegex(RuntimeError, "[Aa]sset bytes differ"):
            self.publish()
        self.assertEqual(len(self.gh.commands), 2)


if __name__ == "__main__":
    unittest.main()
