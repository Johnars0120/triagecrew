import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterSlyData } from '../runtime/sly-data.js';

test('deny-by-default: nothing crosses without an allow rule', () => {
  const { sent, withheld } = filterSlyData(
    { api_key: 'secret', user_note: 'hi' },
    'security_review',
    {},
  );
  assert.deepEqual(sent, {});
  assert.deepEqual(withheld.sort(), ['api_key', 'user_note']);
});

test('allow-listed field crosses, others withheld', () => {
  const { sent, withheld } = filterSlyData(
    { preferred_language: 'en', session_id: 'abc' },
    'security_review',
    { security_review: ['preferred_language'] },
  );
  assert.deepEqual(sent, { preferred_language: 'en' });
  assert.deepEqual(withheld, ['session_id']);
});

test('allow rules are bound to the destination network', () => {
  const { sent } = filterSlyData(
    { preferred_language: 'en' },
    'some_other_network',
    { security_review: ['preferred_language'] },
  );
  assert.deepEqual(sent, {});
});

test('empty private context filters cleanly', () => {
  assert.deepEqual(filterSlyData({}, 'security_review', {}), { sent: {}, withheld: [] });
  assert.deepEqual(filterSlyData(undefined, 'security_review'), { sent: {}, withheld: [] });
});
