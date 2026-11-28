/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { modelDisplayName } from '../src/assistantModelNames.mjs';

test('a model\'s exact id reads as its provider names it to people', () => {
    assert.equal(modelDisplayName('claude-fable-5-2'), 'Claude Fable 5.2');
    assert.equal(modelDisplayName('claude-opus-5-5'), 'Claude Opus 5.5');
    assert.equal(modelDisplayName('claude-opus-4-1-20250805'), 'Claude Opus 4.1');
    assert.equal(modelDisplayName('claude-sonnet-4-20250514'), 'Claude Sonnet 4');
    assert.equal(modelDisplayName('claude-3-5-sonnet-20241022'), 'Claude 3.5 Sonnet');
    assert.equal(modelDisplayName('qwen3.5:4b'), 'qwen3.5:4b');
    assert.equal(modelDisplayName('gpt-5-2025-08-07'), 'gpt-5-2025-08-07');
    assert.equal(modelDisplayName(''), '');
});
