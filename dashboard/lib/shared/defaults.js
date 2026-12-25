/**
 * Safe default per-server configuration.
 *
 * A brand-new server gets the conservative profile: wholesome tone, replies
 * only when mentioned/replied to, no passive memory capture, admin tools only
 * for the real Discord owner/Administrators. The bot owner's home server is
 * seeded with `legacy_role_rules: true` so it keeps today's env-driven
 * gentle/savage role behaviour exactly.
 */

const { defaultGifSettings } = require('./gifs');
const { defaultFeatureSettings } = require('./features');

function defaultGuildConfig({ guildId, legacy = false, legacySettings = null } = {}) {
    const s = legacySettings || {};
    return {
        guild_id: guildId ? String(guildId) : null,
        enabled: true,
        default_tone: legacy ? 'savage' : 'gentle',
        reaction_style: 'AUTO',
        replace_base_persona: false,
        custom_system_prompt: '',
        response_instructions: '',
        server_rules: '',
        language: legacy ? 'English-Hinglish mix' : '',
        response_style: '',
        response_length: 'short',
        respond_to_all: legacy ? Boolean(s.respondToAllMessages) : false,
        auto_reply_keywords: legacy ? Boolean(s.autoReplyKeywords) : false,
        cooldown_seconds: legacy && Number.isFinite(s.cooldownSeconds) ? s.cooldownSeconds : 15,
        allowed_channel_ids: [],
        chat_channel_ids: legacy && Array.isArray(s.chatChannelIds) ? [...s.chatChannelIds] : [],
        blocked_channel_ids: [],
        log_channel_id: legacy && s.logChannelId ? String(s.logChannelId) : null,
        memory_enabled: legacy,
        reputation_enabled: true,
        music_enabled: true,
        voice_enabled: true,
        legacy_role_rules: legacy,
        // Filled in by the bot's /setup command.
        owner_pronouns: null,
        male_role_ids: [],
        female_role_ids: [],
        adult_role_ids: [],
        minor_role_ids: [],
        // Music (dashboard Music tab).
        music_dj_role_ids: [],
        music_channel_id: null,
        music_idle_minutes: 3,
        music_default_volume: 80,
        // Voice chat (dashboard Voice tab).
        voice_speaker: '',
        voice_pace: 100,
        voice_language: 'auto',
        voice_speak_replies: true,
        // Off: the server owner always gets the respectful mode.
        owner_roast: false,
        // On: the AI chats only with 18+ role members (lib/shared/resolve.js).
        adults_only: false,
        // Savage mode roast level: mild | spicy | savage (constants.js).
        roast_intensity: 'spicy',
        // Reaction GIFs per persona mode (lib/shared/gifs.js).
        gif_settings: defaultGifSettings(),
        // New moderation behavior is opt-in per server.
        warning_escalation_enabled: false,
        temporary_bans_enabled: false,
        moderation_spam_filter_enabled: false,
        moderation_caps_filter_enabled: false,
        moderation_mentions_filter_enabled: false,
        moderation_invites_filter_enabled: false,
        moderation_word_filter_enabled: false,
        moderation_filtered_words: '',
        moderation_appeals_enabled: false,
        utility_commands: [],
        ticketing_enabled: false,
        ticket_category_ids: [],
        ticket_staff_role_ids: [],
        ticket_senior_role_id: null,
        ticket_log_channel_id: null,
        // Optional features, all off by default (lib/shared/features.js).
        feature_settings: defaultFeatureSettings(),
        version: 1
    };
}

module.exports = { defaultGuildConfig };
