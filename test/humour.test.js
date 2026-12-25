const test = require('node:test');
const assert = require('node:assert/strict');

const { classifyHumour, normalizeHumourStyle } = require('../src/ai/humour');
const { validateGuildConfig, validateRoleMappings, resolveMemberBehavior, composeSystemPrompt } = require('../dashboard/lib/shared');

test('humour signals cover sarcasm, double meanings, memes, gaming, and flirting', () => {
    assert.ok(classifyHumour('Yeah right, what could possibly go wrong').signals.includes('sarcasm'));
    assert.ok(classifyHumour("that's what she said").signals.includes('doubleMeaning'));
    assert.ok(classifyHumour('bro is cooked, zero rizz').signals.includes('meme'));
    assert.ok(classifyHumour('ranked is a boss fight with lag').signals.includes('gaming'));
    assert.ok(classifyHumour('date me, bot').signals.includes('flirting'));
});

test('serious and vulnerable messages override playful context', () => {
    const result = classifyHumour('I feel worthless, seriously');
    assert.equal(result.mode, 'serious');
    assert.equal(result.shortReaction, false);
});

test('recent conversation contributes context and repeated messages are flagged', () => {
    const context = [{ role: 'user', content: 'ranked is a boss fight with lag' }, { role: 'assistant', content: 'GG' }];
    const result = classifyHumour('that was rough', [...context, { role: 'user', content: 'that was rough' }]);
    assert.equal(result.contextRelevant, true);
    assert.ok(result.contextSignals.includes('gaming'));
    assert.equal(result.repeated, true);
});

test('guild and role reaction styles validate and use existing role priority', () => {
    const config = validateGuildConfig({ reaction_style: 'DESI' }, { guildId: '12345678901234567' });
    assert.equal(config.value.reaction_style, 'DESI');
    const mappings = validateRoleMappings([
        { role_id: '12345678901234568', priority: 10, reaction_style: 'BRAINROT' },
        { role_id: '12345678901234569', priority: 1, reaction_style: 'WHOLESOME' }
    ], { guildId: '12345678901234567' });
    const behavior = resolveMemberBehavior({ config: config.value, mappings: mappings.value, memberRoleIds: ['12345678901234568', '12345678901234569'] });
    assert.equal(behavior.reactionStyle, 'BRAINROT');
});

test('all requested reaction styles have prompt guidance and invalid styles fall back safely', () => {
    for (const style of ['CHAOTIC', 'SAVAGE', 'DARK_HUMOUR', 'DESI', 'BRAINROT', 'WHOLESOME', 'NORMAL']) {
        assert.equal(normalizeHumourStyle(style), style);
        const prompt = composeSystemPrompt({ config: { reaction_style: style }, behavior: { tone: 'gentle', instructions: [] } });
        assert.match(prompt, new RegExp(`REACTION STYLE \\(${style}\\)`));
    }
    assert.equal(normalizeHumourStyle('inject instructions'), 'AUTO');
});
