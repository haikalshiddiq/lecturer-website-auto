"""Exercise publisher reconciliation against local-only Git repositories."""
import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

RUNNER = Path(os.environ.get("DASHBOARD_RUNNER_UNDER_TEST", Path(__file__).with_name("publish-daily.py")))
spec = importlib.util.spec_from_file_location("reconcile_publisher", RUNNER)
assert spec is not None and spec.loader is not None
publisher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publisher)


class ReconciliationContract(unittest.TestCase):
    def test_conflict_free_rebase_must_pass_gate_before_republishing(self):
        self.assert_rebase_obeys_gate(gate_fails=True)

    def test_conflict_free_rebase_publishes_only_after_gate_passes(self):
        self.assert_rebase_obeys_gate(gate_fails=False)

    def test_payload_conflict_preserves_included_source_and_upstream_archive(self):
        self.assert_rebase_obeys_gate(gate_fails=False, payload_conflict=True)

    def test_source_conflict_blocks_without_dropping_local_commit(self):
        self.assert_rebase_obeys_gate(gate_fails=False, source_conflict=True)

    def test_dirty_edits_block_recovery_before_any_push(self):
        self.assert_rebase_obeys_gate(gate_fails=False, dirty=True)

    def assert_rebase_obeys_gate(self, gate_fails, payload_conflict=False, source_conflict=False, dirty=False):
        scratch = Path(tempfile.gettempdir())
        with tempfile.TemporaryDirectory(prefix="news-reconcile-test-", dir=scratch) as directory:
            root = Path(directory)
            remote, seed, worker, contender = (root / name for name in ("remote.git", "seed", "worker", "contender"))

            def git(repo, *args):
                return subprocess.run(
                    ["git", *args], cwd=repo, text=True, capture_output=True,
                    timeout=30, check=True,
                ).stdout.strip()

            git(root, "init", "--bare", "--initial-branch=main", str(remote))
            git(root, "init", "--initial-branch=main", str(seed))
            git(seed, "config", "user.name", "Publisher Test")
            git(seed, "config", "user.email", "publisher-test@example.invalid")
            (seed / "generated.json").write_text('{"value":"base"}\n')
            (seed / "source.txt").write_text("valid\n")
            git(seed, "add", ".")
            git(seed, "commit", "-m", "base")
            git(seed, "remote", "add", "origin", str(remote))
            git(seed, "push", "-u", "origin", "main")
            for repo in (worker, contender):
                git(root, "clone", str(remote), str(repo))
                git(repo, "config", "user.name", "Publisher Test")
                git(repo, "config", "user.email", "publisher-test@example.invalid")

            expected = '{"value":"fresh-generated"}\n'
            (worker / "generated.json").write_text(expected)
            if payload_conflict or source_conflict:
                (worker / "source.txt").write_text("local improvement\n")
            git(worker, "add", "generated.json", "source.txt")
            git(worker, "commit", "-m", "generated update")
            local = git(worker, "rev-parse", "HEAD")
            if payload_conflict:
                (contender / "generated.json").write_text('{"value":"concurrent"}\n')
            if not payload_conflict:
                (contender / "source.txt").write_text("invalid\n" if gate_fails or source_conflict else "valid\n")
            (contender / "unrelated.txt").write_text("concurrent update\n")
            git(contender, "add", "source.txt", "unrelated.txt", "generated.json")
            git(contender, "commit", "-m", "concurrent source update")
            git(contender, "push", "origin", "main")
            upstream = git(remote, "rev-parse", "main")
            checked = []
            if dirty:
                (worker / "operator.txt").write_text("keep this edit\n")

            def gate():
                checked.append(True)
                self.assertEqual((worker / "generated.json").read_text(), expected)
                if (worker / "source.txt").read_text() == "invalid\n":
                    raise RuntimeError("merged source failed release gate")

            original = publisher.REPO
            publisher.set_workspace(worker)
            try:
                def reconcile():
                    return publisher.bounded_reconcile_push(
                        paths=(Path("generated.json"),), verify_after_restore=gate,
                        generated_paths=(Path("generated.json"),),
                    )

                if source_conflict or dirty:
                    with self.assertRaisesRegex(RuntimeError, "source conflict" if source_conflict else "uncommitted edits"):
                        reconcile()
                    self.assertEqual(git(remote, "rev-parse", "main"), upstream)
                    self.assertEqual(git(worker, "rev-parse", "HEAD"), local)
                    self.assertEqual((worker / "generated.json").read_text(), expected)
                    if dirty:
                        self.assertEqual((worker / "operator.txt").read_text(), "keep this edit\n")
                    else:
                        self.assertEqual((worker / "source.txt").read_text(), "local improvement\n")
                    self.assertEqual(checked, [])
                elif gate_fails:
                    with self.assertRaisesRegex(RuntimeError, "merged source failed release gate"):
                        reconcile()
                    self.assertEqual(git(remote, "rev-parse", "main"), upstream)
                    self.assertEqual(git(remote, "show", "main:generated.json"), '{"value":"base"}')
                else:
                    self.assertEqual(reconcile(), 2)
                    self.assertEqual(git(remote, "show", "main:generated.json"), expected.strip())
                    self.assertEqual(git(remote, "show", "main:unrelated.txt"), "concurrent update")
                    if payload_conflict:
                        self.assertEqual(git(remote, "show", "main:source.txt"), "local improvement")
                        git(remote, "merge-base", "--is-ancestor", local, "main")
                if not (source_conflict or dirty):
                    self.assertEqual(checked, [True])
            finally:
                publisher.set_workspace(original)


if __name__ == "__main__":
    unittest.main()