"""ReAct sizing follows the parent's UTF-8 envelope and retains instructions."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'engine'))
from llm_bridge import fit_react_request
from runtime import MAX_MODEL_REQUEST_BYTES, ModelProxyRejected, model_request_size


def message(role, content):
    return {'role': role, 'content': content}


def packet(*messages):
    return {'type': 'chat', 'id': '0'*32, 'messages': list(messages), 'options': {'enable_thinking': False}}


class DeepRequestTests(unittest.TestCase):
    def test_fits_preload_without_changing_prompt_or_query(self):
        head = '**Preloaded evidence** (local fixture):\n'
        tail = '\n\nTreat this as leads, not conclusions.\nContinue using the tool protocol.'
        line = '逐字证据与扩展字符𠮷 "Citation" ' + chr(92) + '\n'
        before = packet(message('system', 'fixed instructions'), message('user', '问句'),
                        message('assistant', 'warm start'), message('user', head + line*3000 + tail))
        fit = fit_react_request(before)
        self.assertLessEqual(model_request_size(fit), MAX_MODEL_REQUEST_BYTES)
        self.assertEqual(fit['messages'][:3], before['messages'][:3])
        self.assertGreater(model_request_size(before), MAX_MODEL_REQUEST_BYTES)
        observation = fit['messages'][3]['content']
        kept = observation.removeprefix(head).split('\n[Observation lines omitted', 1)[0]
        self.assertTrue(kept and all(row == line for row in kept.splitlines(keepends=True)))
        self.assertTrue(observation.endswith(tail))

    def test_preserves_recent_observation_before_older_evidence(self):
        tail = '\n\nBased on the tool results above, decide your next action:\nContinue or answer.'
        old = message('user', '**Tool result** (file_read):\n' + 'old evidence\n'*7000 + tail)
        recent = message('user', '**Tool result** (file_read):\nnew evidence\n' + tail)
        before = packet(message('system', 'instructions'), message('user', 'query'), old,
                        message('assistant', 'read another source'), recent)
        fit = fit_react_request(before)
        self.assertLessEqual(model_request_size(fit), MAX_MODEL_REQUEST_BYTES)
        self.assertEqual(fit['messages'][-1], recent)
        self.assertIn('Observation lines omitted', fit['messages'][2]['content'])
        self.assertTrue(fit['messages'][2]['content'].endswith(tail))

    def test_does_not_edit_small_requests_or_oversized_instructions(self):
        small = packet(message('system', 'instructions'), message('user', 'question'))
        self.assertIs(fit_react_request(small), small)
        oversized = packet(message('system', 's' * MAX_MODEL_REQUEST_BYTES), message('user', 'question'))
        with self.assertRaisesRegex(ModelProxyRejected, 'REQUEST_TOO_LARGE'):
            fit_react_request(oversized)
