import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPassThroughBlock } from '../logic.js';
import { DEFAULT_SYSTEM_PROMPT, LEGACY_DEFAULTS } from '../schema.js';

test('lore block passes through', () => {
    assert.equal(isPassThroughBlock('<lore name="Ashfall Docks" type="Location">\n*Hook.*\n</lore>'), true);
});

test('npc block passes through', () => {
    assert.equal(isPassThroughBlock('<npc name="Mara Quill">\n*Hook.*\n</npc>'), true);
});

test('unclosed lore is wrapped', () => {
    assert.equal(isPassThroughBlock('<lore name="A" type="Location">\nhalf'), false);
});

test('plain text is wrapped', () => {
    assert.equal(isPassThroughBlock('# Old style\nSome text'), false);
    assert.equal(isPassThroughBlock(''), false);
});

test('text after the block is wrapped', () => {
    assert.equal(isPassThroughBlock('<lore name="A" type="Location">\nx\n</lore>\nextra'), false);
});

test('system prompt mentions lore blocks', () => {
    assert.match(DEFAULT_SYSTEM_PROMPT, /<entry>, <npc> or <lore> block/);
});

test('old system prompt is a legacy default', () => {
    assert.equal(LEGACY_DEFAULTS.systemPrompt.length, 2);
    assert.ok(LEGACY_DEFAULTS.systemPrompt[1].includes('Each <entry> or <npc> block in it describes its own subject only'));
    assert.ok(!LEGACY_DEFAULTS.systemPrompt.includes(DEFAULT_SYSTEM_PROMPT));
});

test('dotted capital I does not break pass-through', () => {
    assert.equal(isPassThroughBlock('<lore name="İzmir" type="Location">\nİİİ\n</lore>'), true);
});
