// Lightweight, provider-independent signals for reaction guidance. These are
// deliberately advisory: safety and crisis decisions remain in their own
// existing code paths, and the model still writes every response.
const HUMOUR_STYLES = Object.freeze(['AUTO', 'CHAOTIC', 'SAVAGE', 'DARK_HUMOUR', 'DESI', 'BRAINROT', 'WHOLESOME', 'NORMAL']);

const SIGNALS = Object.freeze({
    serious: /\b(seriously|real talk|genuine question|need advice|please help|not joking|i'm scared|i am scared|i feel unsafe|urgent)\b/i,
    distress: /\b(nobody loves me|no one cares about me|i feel worthless|i got rejected|i failed|i'm grieving|i am grieving|i'm overwhelmed|i am overwhelmed|i can't cope|i cannot cope)\b/i,
    playful: /\b(lol|lmao|lmfao|roast me|kidding|just joking|it's a joke|meme|💀|😭)\b/i,
    sarcasm: /\b(yeah right|sure,? because|totally|what could possibly go wrong|as if|love that for me|great, just great)\b/i,
    doubleMeaning: /\b(that's what she said|that is what she said|no diddy|sus|pause|phrasing|hear me out)\b/i,
    meme: /\b(delulu|cooked|rizz|aura|npc|brain.?rot|skill issue|main character|touch grass|sigma|yeet|ratio)\b/i,
    gaming: /\b(gg|skill issue|nerf|buff|ranked|respawn|boss fight|lag|ping|elo|clutch|gaming|patch notes|speedrun)\b/i,
    flirting: /\b(crush on you|date me|marry me|you're cute|you are cute|love you bot|rizz you up|flirting)\b/i
});

function classifyHumour(text, contextMessages = []) {
    const current = String(text || '').trim();
    const recentMessages = Array.isArray(contextMessages) ? contextMessages.slice(-6) : [];
    const recent = recentMessages.map((m) => String(m?.content || '')).join('\n');
    const combined = `${recent}\n${current}`;
    const signals = Object.entries(SIGNALS).filter(([, pattern]) => pattern.test(current)).map(([name]) => name);
    const contextSignals = Object.entries(SIGNALS).filter(([, pattern]) => pattern.test(recent)).map(([name]) => name);
    const repeated = current.length > 0 && recentMessages.slice(-4).filter((m) => m?.role === 'user' && String(m.content || '').trim().toLowerCase() === current.toLowerCase()).length > 0;
    const hasQuestion = /\?\s*$/.test(current);
    const serious = SIGNALS.serious.test(current) || SIGNALS.distress.test(current);
    return Object.freeze({
        mode: serious ? 'serious' : (signals.includes('playful') || signals.includes('sarcasm') || signals.includes('doubleMeaning') || signals.includes('meme') || signals.includes('gaming') ? 'playful' : 'neutral'),
        signals,
        contextSignals,
        hasQuestion,
        repeated,
        shortReaction: !serious && !hasQuestion && current.length < 180,
        contextRelevant: Boolean(recent && combined.length > current.length)
    });
}

function normalizeHumourStyle(style, fallback = 'AUTO') {
    const value = String(style || '').trim().toUpperCase();
    return HUMOUR_STYLES.includes(value) ? value : fallback;
}

module.exports = { HUMOUR_STYLES, classifyHumour, normalizeHumourStyle };
