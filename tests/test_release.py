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
        raise AssertionError(endpoint)

    def asset(self, asset_id):
        return self.asset_bytes[asset_id]

    def run(self, *args):
        self.commands.append(args)
        if args[:2] == ("release", "create"):
            tag = args[2]
            assert "--draft" in args and args[args.index("--target") + 1] == SHA
            assets = []
            for i, raw in enumerate(args[3:args.index("--repo")]):
                path = Path(raw)
                data = path.read_bytes()
                self.asset_bytes[i] = data + b"bad" if self.corrupt and i == 0 else data
                assets.append({"name": path.name, "size": len(data), "id": i})
            self.releases.append({"tag_name": tag, "draft": True, "prerelease": False,
                                  "target_commitish": SHA, "id": 1, "assets": assets})
            if self.move_main:
                self.head = OTHER
        elif args[:2] == ("release", "edit"):
            assert "--draft=false" in args and "--latest" in args
            self.releases[0]["draft"] = False
            self.tag = SHA
            self.latest = self.releases[0]
        else:
            raise AssertionError(args)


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

    def test_corrupt_asset_does_not_publish(self):
        self.gh.corrupt = True
        with self.assertRaisesRegex(RuntimeError, "asset bytes differ"):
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
        with self.assertRaisesRegex(RuntimeError, "asset bytes differ"):
            self.publish()
        self.assertEqual(len(self.gh.commands), 2)


if __name__ == "__main__":
    unittest.main()
