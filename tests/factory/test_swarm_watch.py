import fcntl
import importlib.util
import json
from pathlib import Path
import signal
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

MODULE = Path(__file__).resolve().parents[2] / 'scripts/factory/swarm_watch.py'
spec = importlib.util.spec_from_file_location('swarm_watch', MODULE)
watch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watch)


def issue(number, state='OPEN', body='', owner='enikey87'):
    return {'number': number, 'state': state, 'body': body, 'title': f'Task {number}',
            'author': {'login': owner}, 'labels': [{'name': 'task'}],
            'url': f'https://github.com/gorecode/mu-boxer-2/issues/{number}',
            'updatedAt': '2026-11-29T10:00:00Z'}


class QueueTests(unittest.TestCase):
    def test_closed_and_unknown_dependencies_are_distinguished(self):
        rows = [issue(1, 'CLOSED'), issue(2), issue(3, body=(
            'Depends on #1: do not claim until it is closed.\n'
            'Зависит от #2: не брать, пока #2 открыт\n'
            'Depends on #99: do not claim until it is closed.\n'
            'Example text mentioning Depends on #100: as prose.'))]
        result = watch.summarize_issues(rows)
        self.assertEqual([x['number'] for x in result], [2, 3])
        self.assertEqual(result[1]['dependencies'], [1, 2, 99])
        self.assertEqual(result[1]['openOrUnknownDependencies'], [2, 99])

    def test_foreign_issues_do_not_enter_the_owner_queue(self):
        self.assertEqual(watch.summarize_issues([issue(4, owner='someone-else')]), [])

    def test_wrong_account_stops_before_queries(self):
        with patch.object(watch, 'command', return_value='someone-else'), patch.object(watch, 'gh_json') as query:
            with self.assertRaisesRegex(RuntimeError, 'Unexpected GitHub account'):
                watch.collect()
            query.assert_not_called()

    def test_missing_opencode_is_recorded_without_losing_github_snapshot(self):
        responses = [[issue(1)], [], [], {'sha': 'abc'}, []]
        def cmd(args, **kwargs):
            if args[0] == 'opencode':
                raise FileNotFoundError('not installed')
            return 'enikey87'
        with patch.object(watch, 'command', side_effect=cmd), patch.object(watch, 'gh_json', side_effect=responses):
            snapshot = watch.collect()
        self.assertEqual(snapshot['main']['sha'], 'abc')
        self.assertEqual(snapshot['sessionLookupError'], 'FileNotFoundError')
        self.assertEqual(snapshot['issues'][0]['number'], 1)

    def test_truncated_queue_is_an_error_not_a_false_all_clear(self):
        with patch.object(watch, 'command', return_value='enikey87'), patch.object(watch, 'gh_json', return_value=[issue(1)] * 1000):
            with self.assertRaisesRegex(RuntimeError, 'pagination'):
                watch.collect()


class RunTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.state = Path(self.temp.name)

    def test_network_failure_appends_incident_and_keeps_last_success(self):
        previous = self.state / 'latest-report.md'
        previous.write_text('previous successful report')
        with patch.object(watch, 'collect', side_effect=RuntimeError('gh api failed')), patch.object(watch, 'run_agent') as agent:
            self.assertEqual(watch.run(self.state), 1)
            agent.assert_not_called()
        self.assertEqual(previous.read_text(), 'previous successful report')
        incident = (self.state / 'SWARM_STALLS.md').read_text()
        self.assertIn('Control pass failed', incident)
        self.assertIn('Error: gh api failed', incident)

    def test_snapshot_only_is_read_only_and_never_launches_an_agent(self):
        with patch.object(watch, 'collect', return_value={'issues': []}), patch.object(watch, 'run_agent') as agent:
            self.assertEqual(watch.run(self.state, snapshot_only=True), 0)
            agent.assert_not_called()
        saved = list((self.state / 'runs').glob('*/snapshot.json'))
        self.assertEqual(len(saved), 1)
        self.assertEqual(json.loads(saved[0].read_text()), {'issues': []})
        self.assertFalse((self.state / 'SWARM_STALLS.md').exists())

    def test_overlap_does_not_query_or_launch_second_writer(self):
        with (self.state / 'monitor.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with patch.object(watch, 'collect') as collect, patch.object(watch, 'run_agent') as agent:
                self.assertEqual(watch.run(self.state), 0)
                collect.assert_not_called()
                agent.assert_not_called()

    def test_success_stores_final_report_and_preserves_existing_journal(self):
        journal = self.state / 'SWARM_STALLS.md'
        journal.write_text('# Existing evidence\n')
        def complete(prompt, output, transcript):
            self.assertIn('gorecode/mu-boxer-2', prompt)
            self.assertIn(str(journal), prompt)
            self.assertIn('Use English for all messages, GitHub comments, handoffs, and journal entries.', prompt)
            self.assertIn('Return a concise English report', prompt)
            output.write_text('Checked current heads; no new stalls.')
        with patch.object(watch, 'collect', return_value={'main': {'sha': 'abc'}}), patch.object(watch, 'run_agent', side_effect=complete):
            self.assertEqual(watch.run(self.state), 0)
        self.assertIn('no new stalls', (self.state / 'latest-report.md').read_text())
        self.assertEqual(journal.read_text(), '# Existing evidence\n')

    def test_agent_failure_is_logged_and_does_not_replace_previous_report(self):
        (self.state / 'latest-report.md').write_text('last pass')
        with patch.object(watch, 'collect', return_value={}), patch.object(watch, 'run_agent', side_effect=RuntimeError('agent failed')):
            self.assertEqual(watch.run(self.state), 1)
        self.assertEqual((self.state / 'latest-report.md').read_text(), 'last pass')
        self.assertIn('agent failed', (self.state / 'SWARM_STALLS.md').read_text())

    def test_agent_timeout_terminates_its_process_group(self):
        process = Mock(pid=42)
        process.communicate.side_effect = subprocess.TimeoutExpired('codex', 2400)
        with patch.object(watch.subprocess, 'Popen', return_value=process), patch.object(watch.os, 'killpg') as kill:
            with self.assertRaisesRegex(RuntimeError, '40 minutes'):
                watch.run_agent('prompt', self.state / 'out.md', self.state / 'stream.jsonl')
        kill.assert_called_once_with(42, signal.SIGTERM)
        process.wait.assert_called_once_with(timeout=10)

    def test_empty_agent_output_is_not_success(self):
        process = Mock(returncode=0)
        with patch.object(watch.subprocess, 'Popen', return_value=process):
            with self.assertRaisesRegex(RuntimeError, 'no final report'):
                watch.run_agent('prompt', self.state / 'out.md', self.state / 'stream.jsonl')


if __name__ == '__main__':
    unittest.main()
