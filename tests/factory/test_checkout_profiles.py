import hashlib
import os
import shlex
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/factory'))

import audit_checkout
import checkout_assets
import worker_checkout


class CheckoutProfilesTest(unittest.TestCase):
    def setUp(self):
        storage = tempfile.TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.root = Path(storage.name).resolve()
        self.pool = self.root / 'pool'
        self.pool.mkdir()
        isolated_env = patch.dict(os.environ, {'GIT_CONFIG_NOSYSTEM': '1',
                                               'GIT_CONFIG_GLOBAL': os.devnull})
        isolated_env.start()
        self.addCleanup(isolated_env.stop)
        self.git('init', '-q')
        self.git('remote', 'add', 'origin', 'git@github.com:gorecode/mu-boxer-2.git')
        self.git('config', 'user.email', 'test@example.test')
        self.git('config', 'user.name', 'Checkout Test')
        self.assets = self.root / 'test-object-fixtures'
        self.runtime = 'scene-lab/public/art/frame.webp'
        self.preview = 'scene-lab/public/previews/recording.gif'
        self.extra = 'assets/prototypes/reference.png'
        self.runtime_bytes = b'exact runtime fixture'
        self.extra_bytes = b'optional fixture payload'
        self.runtime_object = self.add_asset(self.runtime, self.runtime_bytes)
        self.add_asset(self.extra, self.extra_bytes)
        self.write('.gitattributes', b'*.webp filter=lfs\nassets/**/*.png filter=lfs\n')
        self.write('scene-lab/package.json', b'{"revision":"first"}\n')
        self.write('AGENTS.md', b'Test root instructions\n')
        self.write('docs/design/heavy/art.png', b'large handoff')
        self.write('docs/verification/issue-1/old.png', b'archived capture')
        self.write('scene-lab/public/audio/fight/hit.wav', b'audio fixture')
        self.write(self.preview, b'archived capture')
        self.git('add', '.')
        self.git('commit', '-qm', 'Pinned release')
        self.pin = self.git('rev-parse', 'HEAD')
        self.write('scene-lab/package.json', b'{"revision":"second"}\n')
        self.git('add', '.')
        self.git('commit', '-qm', 'Later main')
        filter_map = self.root / 'empty-filter-map.json'
        filter_map.write_text('{}')
        command = shlex.join((sys.executable, worker_checkout.__file__, '--index-filter', str(filter_map)))
        self.git('config', 'filter.lfs.process', command)
        self.git('config', 'filter.lfs.required', 'true')
        self.scratch = self.root / 'scratch'
        self.scratch.mkdir()
        stores = (self.assets.resolve(),)
        for module in (audit_checkout, worker_checkout):
            lookup = patch.object(module, 'object_stores', return_value=stores)
            lookup.start()
            self.addCleanup(lookup.stop)

    def git(self, *args, checkout=None):
        return subprocess.check_output(['git', '-C', str(checkout or self.pool), *args],
                                       text=True, env=checkout_assets.git_env()).strip()

    def write(self, name, data):
        file = self.pool / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(data)

    def add_asset(self, name, data):
        digest = hashlib.sha256(data).hexdigest()
        file = self.assets / digest[:2] / digest[2:4] / digest
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(data)
        pointer = checkout_assets.POINTER_HEADER + f'oid sha256:{digest}\nsize {len(data)}\n'.encode()
        self.write(name, pointer)
        return file

    def test_worker_starts_at_pin_in_shared_sparse_checkout_and_hydrates_only_runtime(self):
        task = self.root / 'task'
        receipt = worker_checkout.prepare(self.pool, task, self.pin)
        self.assertEqual(receipt['revision'], self.pin)
        self.assertEqual(receipt['gitCommonDir'], str(self.pool / '.git'))
        self.assertTrue(receipt['withinBudget'])
        self.assertEqual(receipt['hydratedFiles'], 1)
        self.assertEqual((task / self.runtime).read_bytes(), self.runtime_bytes)
        self.assertTrue((task / self.extra).read_bytes().startswith(checkout_assets.POINTER_HEADER))
        self.assertFalse((task / self.preview).exists())
        self.assertFalse((task / 'docs/verification/issue-1/old.png').exists())
        self.assertEqual((task / 'scene-lab/public/audio/fight/hit.wav').read_bytes(), b'audio fixture')
        self.assertFalse((task / 'docs/design/heavy/art.png').exists())
        self.assertEqual((task / 'scene-lab/package.json').read_text(), '{"revision":"first"}\n')
        self.assertEqual(self.runtime_object.read_bytes(), self.runtime_bytes)
        self.assertNotEqual(self.runtime_object.stat().st_ino, (task / self.runtime).stat().st_ino)
        self.assertEqual(self.git('status', '--porcelain', checkout=task), '')

        (task / 'keep-work').write_text('existing working state')
        with self.assertRaisesRegex(ValueError, 'fresh absolute task path'):
            worker_checkout.prepare(self.pool, task, self.pin)
        self.assertEqual((task / 'keep-work').read_text(), 'existing working state')

        added = worker_checkout.hydrate_checkout(task, [self.extra])
        self.assertEqual(added['hydratedFiles'], 1)
        self.assertEqual((task / self.extra).read_bytes(), self.extra_bytes)
        self.assertEqual(worker_checkout.git(task, 'diff', '--cached', '--name-only'), '')
        self.assertEqual(self.git('status', '--porcelain', '--untracked-files=no', checkout=task), '')

    def test_hydration_rejects_a_pointer_changed_in_the_worktree(self):
        task = self.root / 'task'
        worker_checkout.prepare(self.pool, task, self.pin)
        path = task / self.extra
        changed_pointer = (self.pool / self.runtime).read_bytes()
        self.assertNotEqual(path.read_bytes(), changed_pointer)
        path.write_bytes(changed_pointer)
        with self.assertRaisesRegex(ValueError, 'differs from the task index'):
            worker_checkout.hydrate_checkout(task, [self.extra])
        self.assertEqual(path.read_bytes(), changed_pointer)
        self.assertEqual(worker_checkout.git(task, 'diff', '--cached', '--name-only'), '')

    def test_worker_never_uses_an_unrelated_pool_or_reuses_a_path_via_symlink(self):
        task = self.root / 'task'
        self.git('remote', 'set-url', 'origin', 'git@github.com:someone/other.git')
        with self.assertRaisesRegex(ValueError, 'must belong'):
            worker_checkout.prepare(self.pool, task, self.pin)
        self.assertFalse(task.exists())
        self.git('remote', 'set-url', 'origin', 'git@github.com:gorecode/mu-boxer-2.git')
        task.symlink_to(self.root / 'future-task')
        with self.assertRaisesRegex(ValueError, 'fresh absolute task path'):
            worker_checkout.prepare(self.pool, task, self.pin)
        self.assertFalse((self.root / 'future-task').exists())

    def test_worker_rejects_an_over_budget_source_before_creating_a_worktree(self):
        task = self.root / 'task'
        with patch.object(worker_checkout, 'BUDGET', 1):
            with self.assertRaisesRegex(ValueError, 'Checkout source estimate'):
                worker_checkout.prepare(self.pool, task, self.pin)
        self.assertFalse(task.exists())

    def test_worker_records_the_allocated_size_after_preflight(self):
        task = self.root / 'task'
        with patch.object(worker_checkout, 'estimate_source_bytes', return_value=0), patch.object(worker_checkout, 'BUDGET', 1):
            receipt = worker_checkout.prepare(self.pool, task, self.pin)
        self.assertFalse(receipt['withinBudget'])
        self.assertGreater(receipt['allocatedBytes'], receipt['budgetBytes'])

    def test_missing_or_corrupt_assets_leave_other_pointers_intact(self):
        task = self.root / 'task'
        self.runtime_object.write_bytes(b'!' * len(self.runtime_bytes))
        with self.assertRaisesRegex(RuntimeError, '1 selected LFS object'):
            worker_checkout.prepare(self.pool, task, self.pin, [self.extra])
        self.assertTrue((task / self.extra).read_bytes().startswith(checkout_assets.POINTER_HEADER))
        self.assertTrue((task / self.runtime).read_bytes().startswith(checkout_assets.POINTER_HEADER))
        self.assertEqual(self.runtime_object.read_bytes(), b'!' * len(self.runtime_bytes))

    def test_audit_exports_exact_pin_with_scoped_extra_without_creating_git_storage(self):
        next_pin = self.git('rev-parse', 'HEAD')
        with self.assertRaisesRegex(ValueError, 'outside this audit run'):
            audit_checkout.export(self.pool, self.scratch, [self.pin], next_pin)
        receipt = audit_checkout.export(self.pool, self.scratch, [self.pin], self.pin,
                                        assets=(self.extra,))
        output = Path(receipt['path'])
        self.assertEqual(receipt['revision'], self.pin)
        self.assertEqual(receipt['hydratedFiles'], 2)
        self.assertEqual((output / self.runtime).read_bytes(), self.runtime_bytes)
        self.assertEqual((output / self.extra).read_bytes(), self.extra_bytes)
        self.assertEqual((output / 'scene-lab/package.json').read_text(), '{"revision":"first"}\n')
        self.assertFalse((output / self.preview).exists())
        self.assertFalse(list(self.scratch.rglob('.git')))
        self.assertEqual(receipt, audit_checkout.export(
            self.pool, self.scratch, [self.pin], self.pin, assets=(self.extra,)))
        with self.assertRaisesRegex(ValueError, 'different input set'):
            audit_checkout.export(self.pool, self.scratch, [self.pin], self.pin)

    def test_audit_reuses_primary_and_retires_each_comparison_during_the_pass(self):
        middle = self.git('rev-parse', 'HEAD')
        self.write('scene-lab/package.json', b'{"revision":"third"}\n')
        self.git('commit', '-qam', 'Published main')
        primary = self.git('rev-parse', 'HEAD')
        allowed = (primary, self.pin, middle)
        build = self.scratch / f'build-{primary}'
        resource = self.assets / 'preserve'
        resource.write_text('shared')

        def check(sha, code):
            return audit_checkout.use_workspace(self.pool, self.scratch, allowed, primary, sha,
                                                (), (), [sys.executable, '-c', code])

        code = """import os
from pathlib import Path
assert os.environ['GITHUB_SHA'] == Path.cwd().parent.name.removeprefix('build-')
Path('dependency').write_text('installed once')
"""
        self.assertEqual(check(primary, code), 0)
        with self.assertRaisesRegex(ValueError, 'foreground command'):
            audit_checkout.use_workspace(self.pool, self.scratch, allowed, primary, self.pin, (), (), None)
        code = f"""import os
from pathlib import Path
assert os.environ['GITHUB_SHA'] == Path.cwd().parent.name.removeprefix('build-')
assert len(list(Path.cwd().parents[1].glob('build-*'))) == 2
Path(os.environ['MU_BOXER_AUDIT_SCRATCH'], 'scenario.txt').write_text('observed')
Path('shared-link').symlink_to({str(resource)!r})
Path(os.environ['TMPDIR'], 'transient').write_bytes(b'trace' * 200_000)
"""
        for comparison in (self.pin, middle, self.pin):
            self.assertEqual(check(comparison, code), 0)
            self.assertEqual(list(self.scratch.glob('build-*')), [build])
            self.assertEqual(list(self.scratch.glob('check-*')), [])
            self.assertEqual((self.scratch / 'scenario.txt').read_text(), 'observed')
        self.assertEqual(check(primary, "assert open('dependency').read() == 'installed once'"), 0)
        self.assertEqual(resource.read_text(), 'shared')

    def test_audit_comparison_failure_timeout_and_busy_workspace(self):
        primary = self.git('rev-parse', 'HEAD')
        allowed = (primary, self.pin)
        command = [sys.executable, '-c', 'raise SystemExit(4)']

        def compare():
            return audit_checkout.use_workspace(self.pool, self.scratch, allowed, primary,
                                                self.pin, (), (), command)

        with audit_checkout.workspace_lock(self.scratch):
            with self.assertRaisesRegex(RuntimeError, 'Another audit check'):
                compare()
            self.assertEqual(list(self.scratch.glob('build-*')), [])
        self.assertEqual(compare(), 4)
        command[-1] = 'import time; time.sleep(20)'
        original = audit_checkout.run_check

        def fast_timeout(*args):
            return original(*args, timeout=0.1)

        with patch.object(audit_checkout, 'run_check', side_effect=fast_timeout):
            with self.assertRaises(subprocess.TimeoutExpired):
                compare()
        self.assertEqual(list(self.scratch.glob('build-*')), [])
        self.assertEqual(list(self.scratch.glob('check-*')), [])

    @unittest.skipUnless(sys.platform == 'linux', 'audit process ownership uses Linux subreaping')
    def test_comparison_reaps_detached_browser_process_before_deleting_build(self):
        primary = self.git('rev-parse', 'HEAD')
        code = """import os, subprocess, sys
from pathlib import Path
browser = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(20)'],
                           start_new_session=True)
Path(os.environ['MU_BOXER_AUDIT_SCRATCH'], 'browser.pid').write_text(str(browser.pid))
"""
        self.assertEqual(audit_checkout.use_workspace(
            self.pool, self.scratch, (primary, self.pin), primary, self.pin,
            (), (), [sys.executable, '-c', code]), 0)
        pid = (self.scratch / 'browser.pid').read_text()
        self.assertFalse(Path(f'/proc/{pid}').exists())
        self.assertEqual(list(self.scratch.glob('build-*')), [])

    def test_audit_can_request_one_preview_and_retry_after_missing_asset(self):
        contents = self.runtime_object.read_bytes()
        self.runtime_object.unlink()
        with self.assertRaisesRegex(RuntimeError, '1 selected LFS object'):
            audit_checkout.export(self.pool, self.scratch, [self.pin], self.pin, includes=(self.preview,))
        self.assertEqual(list(self.scratch.iterdir()), [])
        self.runtime_object.write_bytes(contents)
        report = audit_checkout.export(self.pool, self.scratch, [self.pin], self.pin, includes=(self.preview,))
        self.assertEqual((Path(report['path']) / self.preview).read_bytes(), b'archived capture')

    def test_audit_rejects_protected_paths_and_scratch_inside_source(self):
        with self.assertRaisesRegex(ValueError, 'Unsafe source path'):
            audit_checkout.export(self.pool, self.scratch, [self.pin], self.pin, includes=('.git/config',))
        inside = self.pool / 'scratch'
        inside.mkdir()
        with self.assertRaisesRegex(ValueError, 'outside source'):
            audit_checkout.export(self.pool, inside, [self.pin], self.pin)
        self.assertEqual(list(inside.iterdir()), [])

    def test_only_one_fetch_for_missing_audit_pins(self):
        a, b = 'a' * 40, 'b' * 40
        absent = subprocess.CompletedProcess('git', 1, b'', b'')
        present = subprocess.CompletedProcess('git', 0, b'commit\n', b'')
        fetched = subprocess.CompletedProcess('git', 0, b'', b'')
        with patch.object(audit_checkout.subprocess, 'run',
                          side_effect=[absent, present, fetched, absent]) as run:
            self.assertEqual(audit_checkout.ensure_revisions(self.pool, [a, b]), (a,))
        fetches = [call for call in run.call_args_list if 'fetch' in call.args[0]]
        self.assertEqual(len(fetches), 1)
        self.assertEqual(fetches[0].kwargs['cwd'], self.pool)
        self.assertEqual(fetches[0].args[0][-2:], ['origin', 'refs/heads/main'])
