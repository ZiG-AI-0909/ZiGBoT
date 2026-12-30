require('dotenv').config();

// A single failed event handler must not end the whole process. Log the error
// (so Render logs show the cause) and keep the bot online.
process.on('unhandledRejection', (reason) => {
    console.error('[ZiGBoT CRASH GUARD] Unhandled promise rejection:', reason?.stack || reason);
});
process.on('uncaughtException', (error) => {
    console.error('[ZiGBoT CRASH GUARD] Uncaught exception:', error?.stack || error);
});

const { Client, GatewayIntentBits, Events, Partials } = require('discord.js');
const { createFeatures } = require('./features');
const { loadSettings } = require('./config/settings');
const {
    createAiClient,
    classifyIntent,
    isCrisisMessage,
    crisisResponse,
    isMemoryQuestion,
    isReputationQuestion,
    buildReputationAnswer
} = require('./ai/client');
const { buildUserContext, readableMentions } = require('./ai/userContext');
const { createAntiNuke } = require('./antinuke/monitor');
const { createAntiNukeStore } = require('./antinuke/store');
const { createGreetingScheduler } = require('./greetings/scheduler');
const { defaultMemory } = require('./ai/memory');
const { RateLimiter } = require('./ai/rateLimiter');
const { detectTrigger, defaultTracker } = require('./ai/triggerDetector');
const { isGentleMember, getMemberGender, isNonGentleMember } = require('./ai/roleDetector');
const { isServerOwner } = require('./security/authorization');
const { getOwnerRoastTarget, getOwnerMemoryTarget } = require('./security/ownerCommands');
const { requestConfirmation } = require('./security/confirmation');
const { executeTool, destructiveActions, isAuthorizedActor, memberToDescribe, parsePurgeCommand } = require('./tools/router');
const { auditLog } = require('./logging/auditLog');
const { auditSecurityEvent } = require('./security/audit/logger');
const { buildVoiceTranscriptRoute } = require('./routing/voiceRoute');
const { speak, isListening } = require('./voice/voiceConversation');
const {
    shouldSkipReply,
    pickReactionEmoji,
    deliverAiReply,
    neutralizeMassMentions,
    DEFAULT_ALLOWED_MENTIONS
} = require('./reply/delivery');
const { detectProfanityAtBot } = require('./ai/profanityDetector');
const { detectBehaviorSignals, defaultBehaviorTracker } = require('./ai/behaviorDetector');
const { registerSlashCommands, interactionToIntent, runYouTubeInteraction } = require('./slash');
const { handleSetupCommand, sendWelcome } = require('./guildConfig/setup');
const { describeEvent } = require('../dashboard/lib/shared/discordWebhook');
const { startStatsPosting } = require('./botlists/discordBotList');
const { isMusicComponent, handleMusicComponent } = require('./music/panel');
const { isVoiceComponent, handleVoiceComponent } = require('./voice/panel');
const music = require('./music/player');
const { startMusicStatus } = require('./music/status');

// An idle music session never cuts off a voice chat that is still listening.
music.setIdleLeaveGuard((guildId) => !isListening(guildId));
const { initYouTube } = require('./youtube');
const brain = require('./db/brain');
const { startHealthServer } = require('./health');
const { GuildConfigStore } = require('./guildConfig/store');
const {
    behaviorForMember,
    channelAllowed,
    isChatChannel,
    buildGuildSettings,
    pronounsToGender,
    hasFeature,
    rateLimitReplyFor
} = require('./guildConfig/context');
const { createMemoryCommands } = require('./memory/commands');
const { ownerMemoryStatus } = require('./memory/ownerLookup');
const { resolvePersonalMemory, resolveSharedMemory, memoryQuestionReply } = require('./memory/retrieval');
const { createSummaryService, checkSummaryModel } = require('./memory/summaries');
const { createSummaryChannelCommands } = require('./memory/summaryChannels');
const { createGiphyClient } = require('./gifs/giphy');
const { createReactionGifs } = require('./gifs/reactions');
const { detectBullying, createBullyTracker, buildBullyInstruction, severeReplyText, modSuggestion } = require('./gifs/bully');
const { resolveGifRules, defaultGifSettings, blockedByAdultsOnly, isAgeRestrictedChannel } = require('../dashboard/lib/shared');
const { ADULT_BANTER_TERMS } = require('../dashboard/lib/shared/profanity');
const { createIdentityStore } = require('./identity/store');
const { createIdentitySync } = require('./identity/sync');
const { createIdentityCommands } = require('./identity/commands');
const { createAfkStore } = require('./afk/store');
const { createAfkHandler } = require('./afk/handler');
const { createAvatarHandler } = require('./avatar/handler');
const { createCustomUtilityCommandHandler } = require('./utilities/customCommands');
const { createSecurityIntegration, createSecurityEventHandlers } = require('./security');
const { createSecurityCommands } = require('./security/commands');
const { createModerationFilterEngine } = require('./moderation/messageFilters');
const { createPunishmentExpiryService } = require('./moderation/expiry');
const { createModerationCommands } = require('./moderation/commands');
const { SupabaseTicketStore } = require('./tickets/store');
const { createTicketCommands } = require('./tickets/commands');
const { version: BOT_VERSION } = require('../package.json');

function logAiError(error) {
    if (error?.rateLimited) {
        console.error('[ZiGBoT AI RATE LIMIT] User exceeded their AI quota.');
        return;
    }
    const providerError = error?.error;
    const details = [
        error?.status && `status=${error.status}`,
        error?.code && `code=${error.code}`,
        providerError?.type && `type=${providerError.type}`,
        providerError?.code && `providerCode=${providerError.code}`,
        providerError?.message || error?.message || 'Unknown AI error'
    ].filter(Boolean).join(' | ');
    console.error(`[ZiGBoT AI ERROR] ${details}`);
}

// The member a reply is for, from THIS message's own Discord objects.
// described: the member a "who is X?" question named without an @mention.
const userContextFor = (message, described = null) => buildUserContext({
    user: message.author,
    member: message.member,
    guild: message.guild,
    mentioned: [...mentionedMembers(message), ...(described ? [{ user: described.user, member: described }] : [])]
});
// Members the message mentioned ("greet @Star"), in order, never ZiGBoT or the author.
const mentionedMembers = (message) => [...(message.mentions?.users?.values?.() || [])]
    .filter((user) => user.id !== client.user?.id && user.id !== message.author.id)
    .map((user) => ({ user, member: message.mentions.members?.get(user.id) || message.guild?.members?.cache?.get(user.id) || null }));
// Users a reply may mention: the author and anyone their message mentioned (never ZiGBoT itself).
const mentionableIds = (message) => [message.author.id, ...(message.mentions?.users?.keys?.() || [])]
    .filter((id) => id !== client.user?.id);

// Shown when every chat provider failed; the real error is only logged.
const aiFailureReply = 'My AI brain is not responding right now (the AI service is busy or down). Please try again in a minute.';

const logReplyPacing = (message) => console.log(`[ZiGBoT REPLY] ${message}`);

const settings = loadSettings();
const ai = createAiClient({
    ...settings,
    rateLimiter: new RateLimiter({
        max: settings.aiRateLimitMax,
        windowMs: settings.aiRateLimitWindowSeconds * 1000
    })
});

// Per-server configuration (Supabase). Without SUPABASE_URL +
// SUPABASE_SERVICE_ROLE_KEY the store runs in legacy mode: every server
// behaves exactly like the original env-configured single-server bot.
const guildStore = new GuildConfigStore({
    settings,
    supabaseUrl: settings.supabaseUrl,
    serviceRoleKey: settings.supabaseServiceRoleKey
});// Opt-in conversation summaries (off unless MEMORY_SUMMARIES_ENABLED=true).
const summaryService = createSummaryService({
    brain,
    settings,
    aiClient: ai.client,
    // A batch from someone no longer in the server is discarded.
    isMember: async (guildId, userId) => {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return false;
        if (guild.members.cache.has(userId)) return true;
        return guild.members.fetch(userId).then(() => true, () => false);
    }
});
const ticketStore = new SupabaseTicketStore({
    supabaseUrl: settings.supabaseUrl,
    serviceRoleKey: settings.supabaseServiceRoleKey
});
// Optional features (sections C-M), all off per server by default.
const features = createFeatures({
    settings,
    resolveContext: async (guild) => {
        const ctx = await guildStore.getGuildContext(guild);
        return { config: ctx?.config || {}, settings: ctx ? buildGuildSettings(settings, ctx) : settings, premium: Boolean(ctx?.premium) };
    },
    auditLog,
    getClient: () => client,
    aiClient: ai.client,
    aiModel: ai.model,
    listWarnings: (guildId, userId) => brain.listWarnings(guildId, userId),
    // Analytics (Section L) reads counts from the existing stores, at snapshot time.
    counters: {
        moderationCases: (guildId) => brain.listModerationCases(guildId, 100),
        securityIncidents: (guildId) => securityIntegration.getIncidents(guildId),
        ticketsSince: (guildId, sinceIso) => ticketStore.countTicketsSince(guildId, sinceIso)
    },
    // Operator tools (Section M): bot owner only.
    ownerId: settings.botCreatorId,
    onShutdown: async () => {
        features.stop();
        await client.destroy();
    },
    getStatus: () => botStatus()
});
const ticketCommands = createTicketCommands({
    store: ticketStore,
    resolveContext: async (guild) => {
        const ctx = await guildStore.getGuildContext(guild);
        return {
            config: ctx?.config || {},
            settings: ctx ? buildGuildSettings(settings, ctx) : settings
        };
    },
    aiClient: ai.client,
    aiModel: ai.model,
    auditLog,
    logger: console
});
// /memory preference changes clear the summariser's short-lived cache at once.
const memoryCommands = createMemoryCommands({ brain, onPreferenceChange: (guildId, userId) => summaryService.invalidate(guildId, userId) });
const summaryChannelCommands = createSummaryChannelCommands({ brain, summaryService });
{
    const summaryStatus = summaryService.status();
    console.log(`[ZiGBoT MEMORY] Conversation summaries: ${summaryStatus.enabled
        ? `ON (${summaryStatus.guilds === 'all' ? 'all servers' : `${summaryStatus.guilds.length} listed server(s)`}, model ${summaryStatus.model}, opt-in per member; channel summaries ${summaryStatus.channelsEnabled ? 'ON' : 'OFF'})`
        : summaryStatus.switchOn ? 'OFF (NVIDIA_API_KEY missing)' : 'OFF (MEMORY_SUMMARIES_ENABLED)'}`);
    // Log whether the summary model still exists and answers in JSON mode.
    if (summaryStatus.enabled && !process.env.NODE_TEST_CONTEXT) void checkSummaryModel(settings);
}

console.log(`[ZiGBoT CONFIG] Per-server config mode: ${guildStore.mode}${guildStore.mode === 'legacy' ? ' (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to enable the dashboard)' : ''}`);

// Reaction GIFs (GIPHY). Without GIPHY_API_KEY no GIF is ever sent.
const reactionGifs = createReactionGifs({ giphy: createGiphyClient({ apiKey: settings.giphyApiKey }) });
const bullyTracker = createBullyTracker();
console.log(`[ZiGBoT GIF] Reaction GIFs: ${settings.giphyApiKey ? 'ON (GIPHY, rating G)' : 'OFF (GIPHY_API_KEY not set)'}`);

// The GIF rules for one reply: the member's resolved tone, under-18 → Gentle,
// and a Premium custom persona's GIF style.
function gifRulesFor(ctx, behavior, tone) {
    return resolveGifRules({
        settings: ctx?.config?.gif_settings,
        tone,
        isMinor: Boolean(behavior?.isMinor),
        customPersona: Boolean(ctx?.premium && ctx?.config?.custom_system_prompt)
    });
}

// Resolve everything the handlers need for one guild event. Never throws.
async function guildRuntime(guild, member) {
    if (!guild) return { ctx: null, gSettings: settings, behavior: null };
    const ctx = await guildStore.getGuildContext(guild);
    return { ctx, gSettings: buildGuildSettings(settings, ctx), behavior: behaviorForMember(ctx, member) };
}

// Legacy env role rules (the original gentle/savage/pronoun behaviour) apply
// when there is no dashboard config, or when a server opted into them.
function usesLegacyRoleRules(ctx) {
    return !ctx || ctx.mode === 'legacy' || Boolean(ctx.config?.legacy_role_rules);
}

// Tone + pronoun resolution for one member. Role mappings set by the
// dashboard win over legacy env rules; the verified owner is always gentle.
function resolveToneAndGender(ctx, behavior, member, { isOwner = false, ownerRoast = false } = {}) {
    const legacy = usesLegacyRoleRules(ctx);
    const isNonGentle = legacy && isNonGentleMember(member, settings.nonGentleRoleNames);
    const legacyGentle = legacy && !isOwner && !isNonGentle && isGentleMember(member, settings.gentleRoleNames, member?.guild?.id, settings.nonGentleRoleNames);
    const mappedTone = behavior?.primary && (behavior.matchedRoleIds || []).length > 0 && behavior.tone;
    let tone;
    // Under-18 members (/setup) are always gentle — checked before anything else.
    if (behavior?.isMinor || isOwner) tone = 'gentle';
    // Dashboard "Roast the owner too": the owner asked for it, so no feature gate.
    else if (ownerRoast) tone = 'savage';
    else if (legacy && !mappedTone) tone = legacyGentle ? 'gentle' : 'savage';
    else tone = behavior?.tone || 'gentle';
    if (tone === 'savage' && !ownerRoast && behavior && !hasFeature(behavior, 'roast')) tone = 'gentle';
    const gender = behavior?.pronouns
        ? pronounsToGender(behavior.pronouns)
        : legacy
            ? getMemberGender(member, settings.femaleRoleNames, settings.maleRoleNames, settings.femaleRoleIds, settings.maleRoleIds)
            : null;
    return { tone, gender, isNonGentle };
}

function guildPromptFor(ctx, behavior, { adultContent = false } = {}) {
    if (!ctx || ctx.mode !== 'multi') return null; // legacy prompt, unchanged
    return { config: ctx.config, behavior, isHomeGuild: ctx.isHomeGuild, adultContent };
}

// Core persistence: MongoDB Atlas (native driver). Warn features depend on
// it, so warnStore is only set after a successful connectBrain() below.
let warnStore = null;

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates,
        // Optional features: starboard and reaction-role panels.
        GatewayIntentBits.GuildMessageReactions,
        // Anti-Nuke: live audit-log entries (not a privileged intent).
        GatewayIntentBits.GuildModeration
    ],
    // Reactions on messages sent before the bot started (starboard, role panels).
    partials: [Partials.Message, Partials.Reaction],
    // Safe default for sends that pass no allowedMentions (no @everyone/role pings).
    allowedMentions: DEFAULT_ALLOWED_MENTIONS,
    // REST diagnostics: log every Discord API request and its network error, and
    // add our own hard timeout so a dead connection can never hang forever.
    rest: {
        // Do not leave login asleep for Discord's potentially very long
        // gateway-info 429 retry_after. Fail this login attempt so the host can
        // restart it later; all other routes retain discord.js rate-limit behavior.
        rejectOnRateLimit(rateLimitData) {
            const isGatewayInfo = rateLimitData.url?.includes('/gateway/bot');
            if (isGatewayInfo) {
                console.error(`[ZiGBoT LOGIN] Discord rate limited gateway info; retryAfter=${rateLimitData.retryAfter} ms.`);
            }
            return isGatewayInfo;
        },
        async makeRequest(url, init = {}) {
            const method = init.method || 'GET';
            const startedAt = Date.now();
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 20_000);
            const outerSignal = init.signal;
            if (outerSignal) {
                if (outerSignal.aborted) controller.abort();
                else outerSignal.addEventListener('abort', () => controller.abort(), { once: true });
            }
            console.log(`[ZiGBoT DISCORD REST] -> ${method} ${url}`);
            try {
                const res = await fetch(url, { ...init, signal: controller.signal });
                console.log(`[ZiGBoT DISCORD REST] <- ${res.status} ${method} ${url} (${Date.now() - startedAt} ms)`);
                return res;
            } catch (error) {
                const cause = error?.cause;
                const causeText = cause ? ` cause=${cause.code || cause.name || 'error'}: ${cause.message || ''}` : '';
                console.error(`[ZiGBoT DISCORD REST] FAILED ${method} ${url} after ${Date.now() - startedAt} ms: ${error?.name}: ${error?.message}${causeText}`);
                throw error;
            } finally {
                clearTimeout(timer);
            }
        }
    }
});

// Login diagnostics: show in the Render log why a Discord connection stalls.
client.on(Events.Error, (error) => console.error('[ZiGBoT DISCORD] Client error:', error?.stack || error?.message || error));
client.on(Events.ShardDisconnect, (event) => console.error(`[ZiGBoT DISCORD] Gateway disconnected: code=${event?.code} reason=${event?.reason || 'none'}`));
client.on(Events.ShardReconnecting, (id) => console.error(`[ZiGBoT DISCORD] Gateway reconnecting (shard ${id}).`));
client.on(Events.Debug, (message) => {
    if (client.isReady()) return;
    const text = String(message || '');
    if (/ws|gateway|identify|session|rest|rate.?limit/i.test(text)) console.log(`[ZiGBoT DISCORD DEBUG] ${text.slice(0, 300)}`);
});

// AFK status (src/afk): kept in memory, saved in MongoDB once it connects.
const afkStore = createAfkStore({ getCollection: () => brain.getAfkCollection() });
const afkHandler = createAfkHandler({ store: afkStore, botId: () => client.user?.id });
// Avatar viewer (src/avatar): "av @user", "@ZiGBoT show pfp @user", ...
const avatarHandler = createAvatarHandler({ botId: () => client.user?.id, fetchUser: (id) => client.users.fetch(id) });
const utilityCommandHandler = createCustomUtilityCommandHandler();

// Anti-Nuke (free, always on): audit-log monitoring, alerts, optional containment.
const antiNuke = createAntiNuke({
    client,
    store: createAntiNukeStore({ guildStore }),
    dashboardUrl: (guildId) => `${settings.dashboardUrl}/dashboard/${guildId}`,
    version: BOT_VERSION
});
const securityIntegration = createSecurityIntegration({
    settings,
    antiNuke,
    auditLog,
    aiClient: ai.client,
    aiModel: ai.model,
    logger: console
});
const securityEventHandlers = createSecurityEventHandlers(securityIntegration);
const getGuildConfig = async (guild) => (await guildStore.getGuildContext(guild))?.config || {};
const moderationFilters = createModerationFilterEngine({ getGuildConfig, logger: console });
const moderationCommands = createModerationCommands({ store: brain, getGuildConfig, auditLog });
const punishmentExpiry = createPunishmentExpiryService({ store: brain, client, logger: console });
const securityAuditLog = (entry) => auditSecurityEvent(entry, { auditLog });
const securityCommands = createSecurityCommands({
    settings,
    integration: securityIntegration,
    auditLog: securityAuditLog,
    logger: console
});
// Scheduled greetings (dashboard Roles tab): sent by this worker from Supabase.
const greetingScheduler = createGreetingScheduler({ client, guildStore });
client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
    antiNuke.onAuditLogEntry(entry, guild);
});
client.on(Events.GuildMemberAdd, (member) => {
    antiNuke.onMemberAdd(member);
    void securityEventHandlers.guildMemberAdd(member);
    void features.onMemberAdd(member);
});
// Optional features (src/features): goodbye messages, starboard, reaction roles.
client.on(Events.GuildMemberRemove, (member) => { void features.onMemberRemove(member); });
client.on(Events.GuildMemberUpdate, (oldMember, newMember) => { void features.onMemberUpdate(oldMember, newMember); });
client.on(Events.MessageReactionAdd, (reaction, user) => { void features.onReaction(reaction, user, true); });
client.on(Events.MessageReactionRemove, (reaction, user) => { void features.onReaction(reaction, user, false); });
client.on(Events.ChannelDelete, securityEventHandlers.channelDelete);
client.on(Events.GuildRoleDelete, securityEventHandlers.roleDelete);
client.on(Events.GuildBanAdd, securityEventHandlers.guildBanAdd);
client.on(Events.WebhooksUpdate, securityEventHandlers.webhookUpdate);

// Custom bot identity (Premium; CUSTOM_IDENTITY_ENABLED=true). While off, a
// revert-only sync puts any applied identity back to default ZiGBoT.
const identityStore = createIdentityStore({ guildStore });
const identityContext = (guild) => guildStore.getGuildContext(guild);
const identityOptions = {
    store: identityStore, getContext: identityContext, enabled: settings.customIdentityEnabled,
    guilds: settings.customIdentityGuilds, freeGuilds: settings.customIdentityFreeGuilds
};
const identitySync = createIdentitySync({ client, ...identityOptions });
const identityCommands = createIdentityCommands(identityOptions);
console.log(`[ZiGBoT IDENTITY] Custom bot identity: ${identitySync.mode === 'full'
    ? `ON (${settings.customIdentityGuilds.length ? `${settings.customIdentityGuilds.length} listed server(s)` : 'all servers'})`
    : identitySync.mode === 'revert-only' ? 'OFF (CUSTOM_IDENTITY_ENABLED; revert-only sync)' : 'OFF (needs the Supabase config store)'}`);

client.once(Events.ClientReady, async (c) => {
    console.log(`✅ ${c.user.tag} is online and ready in ${c.guilds.cache.size} server(s)! (Mention-driven mode with role-based personas active)`);
    punishmentExpiry.start();
    features.start();
    // Make sure every server the bot is in has a config row (safe defaults
    // for new servers). Failures are logged; the bot keeps running.
    if (guildStore.enabled) {
        for (const guild of c.guilds.cache.values()) {
            await guildStore.ensureGuild(guild).catch((error) => console.error(`[ZiGBoT CONFIG] Seed failed for ${guild.id}: ${error.message}`));
        }
        const beat = () => guildStore.heartbeat({ guildCount: c.guilds.cache.size, version: BOT_VERSION })
            .catch((error) => console.error(`[ZiGBoT CONFIG] Heartbeat failed: ${error.message}`));
        await beat();
        setInterval(beat, 60_000).unref();
        startMusicStatus(guildStore);
        identitySync.start();
    }
    // Anti-Nuke runs in every server, with or without the dashboard database.
    antiNuke.start();
    greetingScheduler.start();
    startStatsPosting(c, { token: settings.dblToken });
    // Slash commands are a secondary interface: a registration failure must
    // never take down the whole bot — keep running in mention-driven mode.
    try {
        await registerSlashCommands(client, settings);
    } catch (error) {
        console.error(`[ZiGBoT SLASH] Registration failed, continuing without slash commands: ${error.message}`);
    }

    // YouTube live chat: completely optional. Any init failure still leaves
    // the Discord bot running normally.
    try {
        const ytState = await initYouTube(null, { discordClient: client, settings, ai });
        if (ytState.enabled) {
            console.log('[ZiGBoT YT] YouTube live-chat support enabled.');
            if (!ytState.selfId) console.log('[ZiGBoT YT] NOTE: bot channel not resolved via channels.list(mine=true); rely on authorDetails.isChatOwner/isChatModerator for self-filtering.');
        } else if (ytState.quotaWaiting) {
            console.log(`[ZiGBoT YT] YouTube paused: daily quota spent. Retry scheduled${ytState.quotaRetryAt ? ` for ${ytState.quotaRetryAt.toISOString()}` : ''}; the Discord bot continues normally.`);
        } else {
            console.log(`[ZiGBoT YT] YouTube disabled (${(ytState.missingVars || []).join(', ') || 'init failure'}); continuing without it.`);
        }
    } catch (error) {
        console.error(`[ZiGBoT YT] Startup failed, YouTube disabled: ${error.message}`);
    }
});

// DM the bot creator (BOT_CREATOR_ID) when ZiGBoT leaves a server. Adds are
// DMed by the dashboard's Discord webhook, which knows who added it.
async function notifyCreatorRemoved(guild) {
    if (!settings.botCreatorId || guild?.available === false) return;
    try {
        const creator = await client.users.fetch(settings.botCreatorId);
        await creator.send({ content: describeEvent({ event_type: 'GUILD_REMOVED', guild_id: guild.id, guild_name: guild.name || null }), allowedMentions: { parse: [] } });
    } catch (error) {
        console.error(`[ZiGBoT CONFIG] Removal DM failed for ${guild.id}: ${error.message}`);
    }
}

// New server: register it with safe default settings.
client.on(Events.GuildCreate, async (guild) => {
    console.log(`[ZiGBoT CONFIG] Added to server ${guild.id} (${guild.name}).`);
    await guildStore.ensureGuild(guild).catch((error) => console.error(`[ZiGBoT CONFIG] Seed failed for ${guild.id}: ${error.message}`));
    // Ask the admins for what the bot cannot work out by itself (/setup).
    await sendWelcome(guild, { ai }).catch((error) => console.error(`[ZiGBoT SETUP] Welcome message failed for ${guild.id}: ${error.message}`));
    await identitySync.reconcile(guild);
    // Anti-Nuke protection starts on join: default settings, private alert channel, status.
    await antiNuke.setupNewGuild(guild).catch((error) => console.error(`[ZiGBoT ANTINUKE] Setup failed for ${guild.id}: ${error.message}`));
});

// Music: pause and leave later when everyone leaves the bot's voice channel;
// resume when someone comes back.
client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    // Optional features first (temporary voice channels): music below is unchanged.
    void features.onVoiceState(oldState, newState);
    const guild = newState.guild || oldState.guild;
    const botChannel = guild?.members?.me?.voice?.channel;
    if (!botChannel) return;
    if (![oldState.channelId, newState.channelId].includes(botChannel.id)) return;
    const listeners = [...botChannel.members.values()].filter((m) => !m.user.bot).length;
    if (listeners === 0) music.onChannelEmpty(guild.id);
    else music.onChannelOccupied(guild.id);
});

client.on(Events.GuildDelete, async (guild) => {
    console.log(`[ZiGBoT CONFIG] Removed from server ${guild.id}.`);
    await guildStore.markRemoved(guild.id).catch((error) => console.error(`[ZiGBoT CONFIG] Uninstall mark failed for ${guild.id}: ${error.message}`));
    await guildStore.recordRemoval(guild).catch((error) => console.error(`[ZiGBoT CONFIG] Install log failed for ${guild.id}: ${error.message}`));
    await notifyCreatorRemoved(guild);
    await identitySync.onGuildRemoved(guild.id);
    antiNuke.onGuildRemoved(guild.id);
});

client.on(Events.InteractionCreate, async (interaction) => {
    // Maintenance mode (off unless the bot owner turns it on).
    if (await features.gateInteraction(interaction)) return;
    if (features.isComponent(interaction)) {
        await features.handleComponent(interaction)
            .catch((error) => console.error(`[ZiGBoT FEATURES] Component failed: ${error?.code || error?.name || 'Error'}`));
        return;
    }
    if (ticketCommands.isComponent(interaction)) {
        await ticketCommands.handleComponent(interaction)
            .catch((error) => console.error(`[ZiGBoT TICKETS] Component failed: ${error?.code || error?.name || 'Error'}`));
        return;
    }
    if (isVoiceComponent(interaction)) {
        await handleVoiceComponent(interaction, async (intent) => {
            const fakeMessage = { author: interaction.user, member: interaction.member, guild: interaction.guild, channel: interaction.channel, reply: () => null };
            const { ctx, gSettings } = await guildRuntime(interaction.guild, interaction.member);
            if (ctx && ctx.config.enabled === false) return '❌ ZiGBoT is switched off in this server by its admins.';
            return runIntent(fakeMessage, gSettings, intent, { warnStore, onVoiceTranscript: handleVoiceTranscript, isVoiceListening: isListening });
        }).catch((error) => console.error(`[ZiGBoT VOICE] button failed: ${error.message}`));
        return;
    }
    if (isMusicComponent(interaction)) {
        await handleMusicComponent(interaction, async (intent) => {
            const fakeMessage = {
                author: interaction.user,
                member: interaction.member,
                guild: interaction.guild,
                channel: interaction.channel,
                reply: () => null
            };
            const { ctx, gSettings } = await guildRuntime(interaction.guild, interaction.member);
            if (ctx && ctx.config.enabled === false) return '❌ ZiGBoT is switched off in this server by its admins.';
            return runIntent(fakeMessage, gSettings, intent, { warnStore });
        }).catch((error) => console.error(`[ZiGBoT MUSIC] button failed: ${error.message}`));
        return;
    }
    if (memoryCommands.isMemoryComponent(interaction)) {
        await memoryCommands.handleComponent(interaction)
            .catch((error) => console.error(`[ZiGBoT MEMORY] clear button failed: ${error?.code || error?.name || 'Error'}`));
        return;
    }
    if (!interaction.isChatInputCommand()) return;
    if (features.handlesSlash(interaction)) {
        await features.handleSlash(interaction)
            .catch((error) => console.error(`[ZiGBoT FEATURES] /${interaction.commandName} failed: ${error?.code || error?.name || 'Error'}`));
        return;
    }
    if (interaction.commandName === 'ticket') {
        await ticketCommands.handleSlash(interaction)
            .catch((error) => console.error(`[ZiGBoT TICKETS] /ticket failed: ${error?.code || error?.name || 'Error'}`));
        return;
    }
    if (interaction.commandName === 'appeal') {
        await moderationCommands.handleAppeal(interaction)
            .catch((error) => console.error(`[ZiGBoT MODERATION] /appeal failed: ${error?.code || error?.name || 'Error'}`));
        return;
    }
    if (interaction.commandName === 'moderation') {
        await moderationCommands.handleModeration(interaction)
            .catch((error) => console.error(`[ZiGBoT MODERATION] /moderation failed: ${error?.code || error?.name || 'Error'}`));
        return;
    }
    if (interaction.commandName === 'security') {
        await securityCommands.handleSlash(interaction)
            .catch((error) => console.error(`[ZiGBoT SECURITY] /security failed: ${error?.code || error?.name || 'Error'}`));
        return;
    }
    // /memory replies are private, so it branches off before the public deferral.
    if (interaction.commandName === 'memory') {
        await memoryCommands.handleSlash(interaction, {
            resolveContext: async () => {
                const { ctx, gSettings, behavior } = await guildRuntime(interaction.guild, interaction.member);
                const fakeMessage = { author: interaction.user, member: interaction.member, guild: interaction.guild, channel: interaction.channel, reply: () => null };
                const channelSummariesAvailable = summaryService.isChannelSummariesEnabledForGuild(interaction.guild?.id);
                // null = the channel list could not be read (shown as such; never guessed).
                let summaryChannels = [];
                if (channelSummariesAvailable) {
                    summaryChannels = await summaryService.getChannelsForGuild(interaction.guild.id).catch(() => null);
                }
                return {
                    botEnabled: !(ctx && ctx.config.enabled === false),
                    memoryAllowedByServer: !ctx || (ctx.config.memory_enabled !== false && hasFeature(behavior, 'memory')),
                    summariesAvailable: summaryService.isEnabledForGuild(interaction.guild?.id),
                    channelSummariesAvailable,
                    summaryChannels,
                    runDiagnostics: (target) => runIntent(fakeMessage, gSettings, target ? { action: 'memory_status', target } : { action: 'memory_status' }, { warnStore })
                };
            }
        }).catch((error) => console.error(`[ZiGBoT MEMORY] /memory failed: ${error?.code || error?.name || 'Error'}`));
        return;
    }
    // Custom bot identity: private replies, Manage Server checked server-side.
    if (interaction.commandName === 'identity') {
        await identityCommands.handleSlash(interaction)
            .catch((error) => console.error(`[ZiGBoT IDENTITY] /identity failed: ${error?.code || error?.name || 'Error'}`));
        return;
    }
    // Admin summary-channel list: private replies, authorized server-side.
    if (interaction.commandName === 'summarychannels') {
        await summaryChannelCommands.handleSlash(interaction, {
            resolveContext: async () => {
                const { gSettings } = await guildRuntime(interaction.guild, interaction.member);
                const fakeMessage = { author: interaction.user, member: interaction.member, guild: interaction.guild, channel: interaction.channel, client: interaction.client };
                const auth = isAuthorizedActor(fakeMessage, gSettings, { action: 'summary_channels' });
                return {
                    authorized: auth.allowed,
                    reason: auth.reason,
                    channelsFeatureOn: summaryService.isChannelSummariesEnabledForGuild(interaction.guild?.id),
                    audit: ({ action, target, result, details }) => auditLog({ message: fakeMessage, settings: gSettings, event: 'SUMMARY CHANNELS', action, target, result, details })
                        .catch(() => {})
                };
            }
        }).catch((error) => console.error(`[ZiGBoT SUMMARY CHANNELS] /summarychannels failed: ${error?.code || error?.name || 'Error'}`));
        return;
    }
    try {
        await interaction.deferReply();

        const fakeMessage = {
            author: interaction.user,
            member: interaction.member,
            guild: interaction.guild,
            channel: interaction.channel,
            reply: (payload) => interaction.editReply(payload)
        };
        const { ctx: interactionCtx, gSettings: interactionSettings } = await guildRuntime(interaction.guild, interaction.member);
        if (interactionCtx && interactionCtx.config.enabled === false) {
            await interaction.editReply('ZiGBoT is switched off in this server by its admins.');
            return;
        }

        if (interaction.commandName === 'setup') {
            await interaction.editReply({ content: await handleSetupCommand(interaction, guildStore), allowedMentions: { parse: [] } });
            return;
        }

        if (interaction.commandName === 'help') {
            const result = await executeTool(fakeMessage, interactionSettings, { action: 'bot_help' });
            await interaction.editReply(result);
            return;
        }

        // YouTube live chat commands, before the general intent router.
        // A YouTube failure is handled inside runYouTubeInteraction (returns a
        // friendly error line) and never bubbles up as a Discord crash.
        const ytReply = await runYouTubeInteraction(interaction, settings);
        if (ytReply !== null) {
            await interaction.editReply(ytReply);
            return;
        }

        const intent = await interactionToIntent(interaction);
        if (!intent) {
            await interaction.editReply('❌ Unsupported command.');
            return;
        }

        const toolResult = await runIntent(fakeMessage, interactionSettings, intent, { warnStore, onVoiceTranscript: handleVoiceTranscript, isVoiceListening: isListening });
        if (toolResult) {
            await interaction.editReply(toolResult);
            return;
        }
        // Destructive intents hand the conversation to the Confirm/Cancel UI.
        await interaction.editReply('⚠️ Check the confirmation request above.');
    } catch (error) {
        logAiError(error);
        // Details stay in the server log; members get a plain notice.
        const notice = '❌ That command failed. Please try again in a moment.';
        const reply = interaction.deferred || interaction.replied
            ? interaction.editReply(notice)
            : interaction.reply({ content: notice, ephemeral: true });
        await reply.catch(() => {});
    }
});

// Shared helper: record behavior signals for a member, best-effort. Failures
// are logged, never thrown — accountability must not break the reply path.
async function recordBehaviorSignals(guildId, userId, signals, source) {
    if (!guildId || !userId) return;
    for (const signal of signals) {
        try {
            await brain.recordBehavior(guildId, userId, signal, { source });
        } catch (error) {
            console.error(`[ZiGBoT BEHAVIOR] Record failed (${signal}): ${error.message}`);
        }
    }
}

// A member insulted another member (src/gifs/bully.js). ZiGBoT backs the
// target: a savage-but-fair clap-back at the author's WORDS when the author's
// tone allows roasting, otherwise a calm "not cool". Severe abuse gets a fixed
// reply and no GIF. Repeats (or severe abuse) add a mod suggestion.
async function handleBullying({ message, bullying, guildCtx, behavior, gSettings, tone, isOwner, gender, guildPrompt, inChatChannel, reputationAllowed }) {
    const guild = message.guild;
    const nameOf = (id) => {
        const member = guild.members.cache.get(id);
        const user = member?.user || message.mentions.users.get(id);
        return member?.displayName || user?.globalName || user?.username || 'that member';
    };
    const authorName = message.member?.displayName || message.author.username;
    const targetName = nameOf(bullying.targetId);
    const severe = bullying.severity === 'severe';
    const count = bullyTracker.record(guild.id, message.author.id);
    const savage = !severe && tone === 'savage' && !isOwner && !behavior?.isMinor && hasFeature(behavior, 'roast');
    logReplyPacing(`bullying (${bullying.severity}) of another member in #${message.channel.id} -> ${severe ? 'severe' : savage ? 'clap-back' : 'calm'} reply`);
    try {
        let text = severe
            ? severeReplyText(targetName)
            : await ai.reply({
                userMessage: buildBullyInstruction({ authorName, targetName, savage }),
                authorName,
                user: userContextFor(message),
                allowedUserIds: mentionableIds(message),
                contextMessages: defaultMemory.getHistory(message.channel.id),
                tone: savage ? 'savage' : 'gentle',
                gender,
                isOwner,
                userId: message.author.id,
                guildPrompt,
                rateLimitMax: gSettings.aiRateLimitMax
            });
        if (severe || count >= bullyTracker.threshold) text = `${text}\n${modSuggestion({ authorName, count, severe })}`;
        await message.reply({ content: neutralizeMassMentions(text), allowedMentions: { parse: [], repliedUser: false } });
        reactionGifs.noteReply(message.channel.id);
        if (!severe) {
            await reactionGifs.maybeSend({
                channel: message.channel,
                guildId: guild.id,
                userId: message.author.id,
                gifSettings: guildCtx?.config?.gif_settings || defaultGifSettings(),
                rules: gifRulesFor(guildCtx, behavior, savage ? 'savage' : 'gentle'),
                inChatChannel,
                moment: 'defend'
            });
        }
    } catch (error) {
        logAiError(error);
        await message.reply(error.rateLimited ? rateLimitReplyFor(gSettings) : aiFailureReply).catch(() => {});
    }
    if (reputationAllowed) {
        const { negative } = detectBehaviorSignals(message.content);
        await recordBehaviorSignals(guild.id, message.author.id, negative.length ? [...new Set(negative)] : ['toxic'], 'bullying');
    }
}

// ZiGBoT talks: a typed chat reply is also spoken out loud when it is in the
// voice channel the conversation is about (that channel's own text chat, or
// the writer is sitting in it). Never over music — that would cut the song.
function speakReplyInVoice(message, gSettings, replyText, behavior) {
    const botChannel = message.guild?.members?.me?.voice?.channel;
    if (!botChannel || !replyText) return;
    const inThisVoice = message.channel?.id === botChannel.id || message.member?.voice?.channelId === botChannel.id;
    if (!inThisVoice || music.isActive(message.guild.id)) return;
    if (gSettings.guildContext?.config?.voice_speak_replies === false) return;
    if (behavior && !hasFeature(behavior, 'voice')) return;
    speak(message.guild.id, gSettings, replyText)
        .catch((error) => console.error(`[ZiGBoT VOICE] Could not speak the reply: ${error.message}`));
}

// Pure dispatcher so tests can cover gating without touching Discord or the AI API.
async function runIntent(message, settings, intent, { onVoiceTranscript, isVoiceListening, warnStore: warns, viaVoice = false } = {}) {
    const action = intent?.action;

    if (!action || action === 'chat') return null; // caller falls back to persona reply

    if (action === 'bot_help') {
        return executeTool(message, settings, { action }, { warnStore: warns });
    }

    // Voice-originated intents are pre-restricted, but belt-and-braces: block
    // destructive actions from the voice path entirely, and anything still
    // destructive from text must go through the Confirm/Cancel flow instead of
    // executing directly.
    if (destructiveActions.has(action)) {
        if (viaVoice) {
            return '❌ For safety, confirm this action in a text channel where I can show a confirmation button.';
        }
        const summary = [intent.target, intent.role, intent.channel, intent.message]
            .filter(Boolean).join(' ') || 'server';
        await requestConfirmation(
            message,
            settings,
            { action, target: summary },
            () => executeTool(message, settings, { ...intent, action }, { warnStore: warns, onVoiceTranscript, isVoiceListening })
        );
        return null; // confirmation UI owns the conversation from here
    }

    return executeTool(message, settings, intent, { warnStore: warns, onVoiceTranscript, isVoiceListening });
}

client.on(Events.MessageCreate, async (message) => {
    void securityEventHandlers.messageCreate(message);
    // Ignore all bots
    if (message.author.bot || !client.user) return;
    // Analytics (opt-in): daily counts only, no content; never blocks anything.
    features.observeMessage(message);
    // Maintenance mode (off unless the bot owner turns it on): no replies.
    if (features.blocksMessage(message)) return;

    // Per-server context: config is loaded for THIS message's guild only.
    const { ctx: guildCtx, gSettings, behavior } = await guildRuntime(message.guild, message.member);
    if (guildCtx && guildCtx.config.enabled === false) return;
    const moderationResult = await moderationFilters.processMessage(message, guildCtx?.config || null);
    if (moderationResult.deleted) return;
    if (guildCtx && !channelAllowed(guildCtx.config, message.channel)) return;
    // Optional features (src/features): e.g. automation rules. Off by default;
    // they never stop the normal flow unless a feature fully handled the message.
    if (await features.onMessage(message, { guildCtx })) return;

    // AFK (automatic): "afk <reason>" sets it (and stops here); any other
    // message welcomes an AFK author back and tells people who mention an
    // AFK member, then carries on to the normal flow.
    if ((await afkHandler.handle(message)).handled) return;
    // Avatar viewer: an avatar request is answered here, never by the AI.
    if (await avatarHandler.handle(message)) return;
    if (await utilityCommandHandler.handle(message, guildCtx?.config?.utility_commands || [])) return;
    const memoryAllowed = !guildCtx || (guildCtx.config.memory_enabled !== false && hasFeature(behavior, 'memory'));
    const reputationAllowed = !guildCtx || guildCtx.config.reputation_enabled !== false;

    // Check if the bot is directly mentioned (@ZiGBoT) by any user or owner
    const isMentioned = message.mentions.users.has(client.user.id) ||
        message.content.includes(`<@${client.user.id}>`) ||
        message.content.includes(`<@!${client.user.id}>`);

    // Check if the user is directly replying to a message originally sent by ZiGBoT
    let isReplyToBot = false;
    let repliedToId = null; // the author of the message being replied to (bullying check)
    if (message.reference && message.reference.messageId) {
        try {
            const referenced = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
            if (referenced && referenced.author.id === client.user.id) {
                isReplyToBot = true;
            } else if (referenced && !referenced.author.bot) {
                repliedToId = referenced.author.id;
            }
        } catch {
            isReplyToBot = false;
        }
    }

    const inChatChannel = guildCtx
        ? isChatChannel(guildCtx.config, message.channel)
        : settings.chatChannelIds.includes(message.channel.id);
    const trigger = gSettings.autoReplyKeywords
        ? detectTrigger(message.content)
        : { matched: false };

    const userMessage = message.content
        .replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '')
        .trim();

    const ownerMemoryTarget = getOwnerMemoryTarget(message, client.user.id, settings);
    // Reply to explicit interactions, configured chat channels, or enabled keywords.
    const shouldReply = isMentioned || isReplyToBot || inChatChannel || gSettings.respondToAllMessages || trigger.matched || ownerMemoryTarget;
    if (!shouldReply) {
        // Opt-in channel summaries: a message ZiGBoT does not reply to may
        // still be batched, but ONLY this author's own message, ONLY in an
        // admin-chosen summary channel the author consented to (checked inside
        // the service). Messages ZiGBoT replies to use the reply path instead,
        // so nothing is counted twice. Fire-and-forget: never blocks anything.
        if (message.guild && !message.webhookId && !message.system) {
            summaryService.observeChannelMessage({
                guildId: message.guild.id,
                channelId: message.channel.id,
                userId: message.author.id,
                memoryAllowed,
                isThread: Boolean(message.channel.isThread?.()),
                content: message.content,
                attachmentCount: message.attachments?.size || 0,
                embedCount: message.embeds?.length || 0,
                snapshotCount: message.messageSnapshots?.size || 0,
                replyToOtherMember: Boolean(message.reference?.messageId) && !isReplyToBot
            }).catch((error) => console.error(`[ZiGBoT SUMMARY] channel observe failed: ${error?.code || error?.name || 'Error'}`));
        }
        return;
    }
    // A role mapping can switch the AI off for some members (deny "chat").
    if (!ownerMemoryTarget && !hasFeature(behavior, 'chat')) return;
    // Per-channel AI switch and daily AI limits (Add-ons → AI tools); off = no limit.
    if (!ownerMemoryTarget && !(await features.allowAiReply(message))) return;
    // "18+ only" server switch: everyone else is ignored, with no reply at all.
    if (!ownerMemoryTarget && blockedByAdultsOnly(guildCtx?.config, behavior)) return;

    // The keyword detector is the ONLY reason we are replying — no mention,
    // no direct reply, not an always-on chat channel. This is the sole gate
    // for the occasional-skip / emoji-reaction behaviors further down.
    const keywordOnlyTrigger = trigger.matched && !isMentioned && !isReplyToBot && !inChatChannel && !gSettings.respondToAllMessages;

    if (trigger.matched) {
        if (!defaultTracker.canTrigger(message.channel.id, message.author.id, gSettings.cooldownSeconds)) return;
        defaultTracker.recordTrigger(message.channel.id, message.author.id);
    }

    // The verified owner always gets the respectful mode, unless they switched
    // on "Roast the owner too" in the dashboard: then they are roasted like anyone.
    const isVerifiedOwner = isServerOwner(message, settings);
    const ownerRoast = isVerifiedOwner && Boolean(guildCtx?.config?.owner_roast);
    const isOwner = isVerifiedOwner && !ownerRoast;
    const { tone, gender, isNonGentle } = resolveToneAndGender(guildCtx, behavior, message.member, { isOwner, ownerRoast });
    const isGentle = !isOwner && tone !== 'savage';
    // Adult limits need the server switch, an 18+ member AND a Discord age gate:
    // under-18s can read a normal channel even if ZiGBoT never answers them.
    // 18+ chat (the adult humour unlock) is Premium; the "18+ only" gate itself stays free.
    const adultContent = Boolean(guildCtx?.premium && guildCtx?.config?.adults_only && behavior?.isAdult) && isAgeRestrictedChannel(message.channel);
    const guildPrompt = guildPromptFor(guildCtx, behavior, { adultContent });

    // If a user just mentions @ZiGBoT without any text
    if (!userMessage) {
        if (isMentioned || isReplyToBot) {
            const greeting = isOwner
                ? 'At your service. ZiGBoT online. How can I help?'
                : isGentle
                    ? "Hey! ✨ Kya chal raha hai? Kuch share karna hai ya koi help chahiye? 🌸"
                : "Haan, tag kiya hai toh bol bhi de. Kya dukh dard baantna hai?";
            await message.reply(greeting);
        }
        return;
    }

    if (ownerMemoryTarget) {
        if (!brain.isMemoryAvailable()) {
            await message.reply('Persistent memory is temporarily unavailable, so I cannot check what is stored.').catch(() => {});
            return;
        }
        // Counts and status only (src/memory/ownerLookup.js): another member's
        // memory CONTENTS are never readable here.
        try {
            const member = message.guild.members.cache.get(ownerMemoryTarget.id);
            const targetName = member?.displayName || ownerMemoryTarget.globalName || ownerMemoryTarget.username;
            const summary = await ownerMemoryStatus({ brain, guildId: message.guild.id, userId: ownerMemoryTarget.id, targetName });
            await message.author.send({
                content: summary,
                allowedMentions: { parse: [] }
            });
            await message.reply({ content: 'I sent that member\'s memory status (counts only, no contents) to your DMs.', allowedMentions: { parse: [] } });
        } catch (memoryError) {
            console.error(`[ZiGBoT MEMORY] Owner lookup failed: ${memoryError?.code || memoryError?.name || 'Error'}`);
            await message.reply('I could not retrieve or privately deliver that memory status. No details were posted here.').catch(() => {});
        }
        return;
    }

    const ownerRoastTarget = getOwnerRoastTarget(message, client.user.id, settings);
    if (ownerRoastTarget) {
        const targetMember = message.guild.members.cache.get(ownerRoastTarget.id);
        const targetName = targetMember?.displayName || ownerRoastTarget.globalName || ownerRoastTarget.username;
        if (behaviorForMember(guildCtx, targetMember)?.isMinor) {
            await message.reply({ content: `I don't roast members under 18 — ${targetName} gets the wholesome treatment only. 🌸`, allowedMentions: { repliedUser: false } });
            return;
        }

        try {
            await message.channel.sendTyping();
            const history = defaultMemory.getHistory(message.channel.id);
            const replyText = await ai.reply({
                userMessage: `Roast the mentioned target named ${targetName}. Keep the roast directed only at that target, not the server owner or ZiGBoT.`,
                authorName: targetName,
                // The roast is aimed at the target: placeholders mean the target.
                user: buildUserContext({ user: ownerRoastTarget, member: targetMember, guild: message.guild }),
                allowedUserIds: mentionableIds(message),
                contextMessages: history,
                tone: 'savage',
                roastIntensity: guildCtx?.config?.roast_intensity,
                userId: message.author.id,
                rateLimitMax: gSettings.aiRateLimitMax,
                gender: getMemberGender(
                    targetMember,
                    settings.femaleRoleNames,
                    settings.maleRoleNames,
                    settings.femaleRoleIds,
                    settings.maleRoleIds
                )
            });

            await deliverAiReply(message, replyText, { log: logReplyPacing });
            defaultMemory.addMessage(message.channel.id, 'user', userMessage, message.author.username);
            defaultMemory.addMessage(message.channel.id, 'assistant', replyText);
        } catch (error) {
            logAiError(error);
            await message.reply(error.rateLimited ? rateLimitReplyFor(gSettings) : aiFailureReply).catch(() => {});
        }
        return;
    }

    // Crisis language always overrides tool routing and personas.
    if (isCrisisMessage(userMessage)) {
        await message.reply(crisisResponse);
        return;
    }

    // Memory transparency: questions like "what do you remember?" are answered
    // from REAL MongoDB state (deterministic, no LLM) so the bot can never
    // fabricate memories or deny real ones. Imperative save requests
    // ("remember that...") fall through to the normal chat + save path.
    // This reply is public, so it carries a count only (src/memory/retrieval.js);
    // the member reads contents privately with /memory view.
    if (isMemoryQuestion(userMessage) && message.guild) {
        const answer = await memoryQuestionReply({ brain, guildId: message.guild.id, userId: message.author.id, memoryAllowed });
        await message.reply({ content: neutralizeMassMentions(answer), allowedMentions: { parse: [], repliedUser: true } });
        return;
    }

    // Reputation transparency: same truth policy as memory — the answer comes
    // from the REAL behavior ledger, or honestly reports unavailability.
    if (isReputationQuestion(userMessage) && message.guild && reputationAllowed) {
        if (!brain.isBehaviorAvailable()) {
            await message.reply(buildReputationAnswer({ available: false }));
            return;
        }
        try {
            const summary = await brain.getBehaviorSummary(message.guild.id, message.author.id);
            await message.reply(buildReputationAnswer({ summary }));
        } catch {
            await message.reply(buildReputationAnswer({ available: true, summary: null }));
        }
        return;
    }

    // Router path: classify the message into a tool intent. On any AI failure
    // the intent degrades to chat, so the persona reply below still answers.
    let intent = null;
    // "purge 10" / "clear 20 messages" is always the delete tool, never chat:
    // decided here without the AI, so a purge can never turn into an AI reply.
    const purgeCount = parsePurgeCommand(userMessage);
    if (purgeCount) {
        try {
            const toolResult = await runIntent(message, gSettings, { action: 'delete_messages', count: purgeCount }, { warnStore });
            if (toolResult) await message.reply(toolResult).catch(() => {});
        } catch (error) {
            logAiError(error);
        }
        return;
    }
    try {
        intent = await classifyIntent(
            ai.client,
            ai.model,
            userMessage,
            defaultMemory.getHistory(message.channel.id),
            { rateLimiter: ai.rateLimiter, userId: message.author.id, rateLimitMax: gSettings.aiRateLimitMax }
        );
    } catch (error) {
        if (error.rateLimited) {
            await message.reply(rateLimitReplyFor(gSettings)).catch(() => {});
            return;
        }
        logAiError(error);
        intent = { action: 'chat' };
    }

    // "Who is X?" gets a persona answer from X's real roles, not the fixed
    // info card (that stays on the slash command).
    let describedMember = null;
    if (intent?.action === 'get_member_info' && message.guild) {
        describedMember = await memberToDescribe(message.guild, intent.target);
        intent = { action: 'chat' };
    }

    try {
        const toolResult = await runIntent(message, gSettings, intent, {
            onVoiceTranscript: handleVoiceTranscript,
            isVoiceListening: isListening,
            warnStore
        });
        if (toolResult) {
            await message.reply(toolResult);
            return;
        }
        if (intent && intent.voiceNotice) {
            await message.reply(intent.voiceNotice);
            return;
        }
    } catch (error) {
        logAiError(error);
        await message.reply(aiFailureReply).catch(() => {});
        return;
    }

    // Savage comeback detection: profanity aimed at the bot itself. Crisis
    // language (checked above) ALWAYS overrides this; tool/admin intents
    // (handled above) never roast; gentle-tone users and owners are excluded.
    // Excluded categories (sexual/family-sexual/violent abuse)
    // fall through to a de-escalating decline instead of matching energy.
    const botTargeted = isMentioned || isReplyToBot;
    const profanityAtBot = botTargeted
        ? detectProfanityAtBot(userMessage)
        : { matched: false, category: null, term: null };
    const comebackMode = profanityAtBot.matched
        && profanityAtBot.category === 'profanity'
        && tone === 'savage'
        && hasFeature(behavior, 'roast')
        && !isOwner;
    const declineMode = profanityAtBot.matched
        && profanityAtBot.category === 'excluded'
        && tone === 'savage'
        && !(adultContent && ADULT_BANTER_TERMS.includes(profanityAtBot.term.toLowerCase()));
    if (profanityAtBot.matched) {
        logReplyPacing(`profanity-at-bot (${profanityAtBot.category}: "${profanityAtBot.term}") in #${message.channel.id} -> ${comebackMode ? 'comeback' : declineMode ? 'decline' : 'standard'} reply`);
    }

    // Someone insulting ANOTHER member: ZiGBoT backs the target and only ever
    // criticises the author's words (src/gifs/bully.js). Repeats suggest a
    // mod action; nothing is punished automatically.
    const bullying = message.guild && !profanityAtBot.matched
        ? detectBullying({ text: userMessage, authorId: message.author.id, botId: client.user.id, mentionedIds: [...message.mentions.users.keys()], repliedToId })
        : null;
    if (bullying) {
        await handleBullying({ message, bullying, guildCtx, behavior, gSettings, tone, isOwner, gender, guildPrompt, inChatChannel, reputationAllowed });
        return;
    }

    // Occasional hesitation on keyword-triggered chit-chat only. Never
    // applies to mentions, replies, chat channels, tool/admin intents, or
    // anything the router has already answered above. Stress triggers always
    // get a real supportive reply (shouldSkipReply/pickReactionEmoji only
    // fire on the 'fun' trigger type). A comeback/decline reply is always
    // delivered — never swallowed by the skip or reaction chances.
    if (keywordOnlyTrigger && !comebackMode && !declineMode) {
        if (shouldSkipReply({ isKeywordTriggered: true, triggerType: trigger.type })) {
            logReplyPacing(`intentionally skipping fun-keyword reply in #${message.channel.id} (skip chance hit)`);
            return;
        }
        const reactionEmoji = pickReactionEmoji({ isKeywordTriggered: true, triggerType: trigger.type });
        if (reactionEmoji) {
            logReplyPacing(`reacting with ${reactionEmoji} instead of replying in #${message.channel.id}`);
            try {
                await message.react(reactionEmoji);
                return;
            } catch (error) {
                // Missing reaction permissions must not end the reply: fall
                // through and send a normal text reply instead.
                logReplyPacing(`reaction failed (${error.message}), falling back to text reply`);
            }
        }
    }

    const authorName = message.member?.displayName || message.author.username;

    try {
        // Show "typing…" while the memory lookups and the AI call run, not
        // only once the answer is ready. Missing permission is not an error.
        message.channel.sendTyping?.()?.catch?.(() => {});
        const history = defaultMemory.getHistory(message.channel.id);

        // Persistent memory retrieval: real MongoDB records for THIS user in
        // THIS guild, only when the member has memory on. Every outcome
        // (retrieved / none / failed / off / server_off / unavailable) is
        // reported to the AI as-is; failures fail closed.
        const personal = await resolvePersonalMemory({
            brain,
            guildId: message.guild?.id,
            userId: message.author.id,
            memoryAllowed,
            // Automatic summaries join only for members who opted in.
            summariesEnabled: summaryService.isEnabledForGuild(message.guild?.id)
        });
        // Opt-in server happenings: only memories other members explicitly
        // shared with THIS server, from authors who still have memory on, are
        // still in the server, and whose roles still allow memory.
        const shared = await resolveSharedMemory({
            brain,
            guildId: message.guild?.id,
            excludeUserId: message.author.id,
            allowed: memoryAllowed,
            isAuthorAllowed: (authorId) => {
                const author = message.guild.members.cache.get(authorId);
                if (!author) return false;
                return !guildCtx || hasFeature(behaviorForMember(guildCtx, author), 'memory');
            }
        });

        // Behavior accountability: the AI's treatment adapts to the member's
        // RECORDED standing. Lookup failure must never block the reply.
        let reputation = null;
        if (brain.isBehaviorAvailable() && message.guild && reputationAllowed) {
            try {
                reputation = await brain.getBehaviorSummary(message.guild.id, message.author.id);
            } catch (behaviorError) {
                console.error(`[ZiGBoT BEHAVIOR] Summary lookup failed: ${behaviorError.message}`);
            }
        }

        // The AI may suggest a GIF style, only from what this member's mode allows.
        const gifRules = gifRulesFor(guildCtx, behavior, tone);
        const { text: replyText, gif: aiGif } = await ai.generate({
            userMessage,
            authorName,
            user: userContextFor(message, describedMember),
            allowedUserIds: mentionableIds(message),
            contextMessages: history,
            tone,
            gender,
            isOwner,
            isNonGentle,
            comebackMode,
            declineMode,
            userId: message.author.id,
            memoryState: personal.state,
            memories: personal.memories,
            sharedState: shared.state,
            sharedMemories: shared.memories,
            summaries: personal.summaries || null,
            summariesActive: personal.summariesActive === true,
            reputation,
            guildPrompt,
            rateLimitMax: gSettings.aiRateLimitMax,
            gif: gifRules.enabled && !declineMode ? { styles: gifRules.styles, inferStyle: gifRules.inferStyle } : null
        });

        await deliverAiReply(message, replyText, { log: logReplyPacing });
        speakReplyInVoice(message, gSettings, replyText, behavior);
        // Reaction GIF: an extra after the text; never for a decline reply.
        reactionGifs.noteReply(message.channel.id);
        if (message.guild && !declineMode) {
            const gifResult = await reactionGifs.maybeSend({
                channel: message.channel,
                guildId: message.guild.id,
                userId: message.author.id,
                gifSettings: guildCtx?.config?.gif_settings || defaultGifSettings(),
                rules: gifRules,
                inChatChannel,
                moment: comebackMode ? 'roast' : 'chat',
                aiGif
            });
            if (gifResult.sent) logReplyPacing(`reaction GIF (${gifResult.style}) in #${message.channel.id}`);
        }

        // Opt-in summaries: hand over ONLY this member's own message, after
        // the reply is out. Fire-and-forget: it never delays or breaks a reply.
        if (message.guild) {
            summaryService.observeMessage({
                guildId: message.guild.id,
                userId: message.author.id,
                memoryAllowed,
                content: userMessage,
                attachmentCount: message.attachments?.size || 0,
                embedCount: message.embeds?.length || 0,
                snapshotCount: message.messageSnapshots?.size || 0,
                replyToOtherMember: Boolean(message.reference?.messageId) && !isReplyToBot
            }).catch((error) => console.error(`[ZiGBoT SUMMARY] observe failed: ${error?.code || error?.name || 'Error'}`));
        }

        // Record message in conversation memory (full unsplit text)
        defaultMemory.addMessage(message.channel.id, 'user', readableMentions(userMessage, userContextFor(message)), authorName);
        defaultMemory.addMessage(message.channel.id, 'assistant', replyText);

        // ---- Behavior recording (best-effort, never blocks the reply) ----
        if (message.guild && reputationAllowed) {
            const { negative, positive } = detectBehaviorSignals(userMessage);
            // Structural spam check: repeated identical content >= 3 in 10s.
            // Profanity aimed AT the bot in roast territory is the bot's job,
            // not an accountability event — excluded via comebackMode above.
            if (!comebackMode && !declineMode && defaultBehaviorTracker.checkSpam(message.guild.id, message.author.id, userMessage)) {
                negative.push('spam');
            }
            await recordBehaviorSignals(message.guild.id, message.author.id, negative, 'message-scan');
            await recordBehaviorSignals(message.guild.id, message.author.id, positive, 'message-scan');
        }

    } catch (error) {
        logAiError(error);
        await message.reply(error.rateLimited ? rateLimitReplyFor(gSettings) : aiFailureReply).catch(() => {});
    }
});

// Voice transcripts enter the same router, with destructive actions blocked.
// Plain conversation gets a persona reply SPOKEN back into the voice channel
// (NVIDIA hosted TTS), sharing one conversation memory per guild voice chat.
async function handleVoiceTranscript({ guild, userId, transcript }) {
    const turnStartedAt = Date.now();
    const timing = (stage, startedAt, details = '') => console.log(`[ZiGBoT VC TIMING] stage=${stage} elapsed_ms=${Date.now() - startedAt}${details ? ` ${details}` : ''}`);
    const channel = guild.systemChannel || guild.channels.cache.find((c) => c.isTextBased());
    if (!channel) return;

    const routeContext = {
        author: { id: userId },
        guild,
        member: guild.members.cache.get(userId)
    };
    let stageStartedAt = Date.now();
    const { ctx: voiceCtx, gSettings: voiceSettings, behavior: voiceBehavior } = await guildRuntime(guild, routeContext.member);
    timing('guild_config', stageStartedAt);
    if (voiceCtx && voiceCtx.config.enabled === false) return;
    if (voiceBehavior && !hasFeature(voiceBehavior, 'chat')) return;
    if (blockedByAdultsOnly(voiceCtx?.config, voiceBehavior)) return;
    const voiceMemoryAllowed = !voiceCtx || (voiceCtx.config.memory_enabled !== false && hasFeature(voiceBehavior, 'memory'));
    const voiceReputationAllowed = !voiceCtx || voiceCtx.config.reputation_enabled !== false;
    stageStartedAt = Date.now();
    const intent = buildVoiceTranscriptRoute(routeContext, transcript, voiceSettings, client.user.id);
    timing('intent_route', stageStartedAt, `action=${intent.action || 'none'}`);

    if (intent.voiceNotice) {
        await channel.send(intent.voiceNotice).catch(() => {});
        return;
    }

    try {
        stageStartedAt = Date.now();
        const toolResult = await runIntent({ author: { id: userId }, channel, guild, member: routeContext.member }, voiceSettings, intent, { viaVoice: true, warnStore });
        timing('tool_route', stageStartedAt, `handled=${Boolean(toolResult)}`);
        if (toolResult) {
            await channel.send(toolResult).catch(() => {});
            return;
        }
    } catch (error) {
        console.error(`[ZiGBoT VOICE ROUTE] ${error.message}`);
        return;
    }

    // Only plain conversation reaches here; confirmation flows own the text
    // channel and say nothing back through voice.
    if (intent.action !== 'chat') return;

    try {
        const member = guild.members.cache.get(userId);
        const authorName = member?.displayName || member?.user?.username || 'Someone';
        const { tone: voiceTone, gender: voiceGender, isNonGentle } = resolveToneAndGender(voiceCtx, voiceBehavior, member);
        const memoryKey = `voice:${guild.id}`;
        const history = defaultMemory.getHistory(memoryKey);

        // Same truthful personal-memory states as the text path, plus
        // reputation. Shared server memories stay text-only.
        stageStartedAt = Date.now();
        const personal = await resolvePersonalMemory({ brain, guildId: guild.id, userId, memoryAllowed: voiceMemoryAllowed });
        timing('memory_lookup', stageStartedAt, `state=${personal.state}`);
        let reputation = null;
        if (brain.isBehaviorAvailable() && voiceReputationAllowed) {
            stageStartedAt = Date.now();
            try {
                reputation = await brain.getBehaviorSummary(guild.id, userId);
            } catch {
                reputation = null;
            } finally {
                timing('reputation_lookup', stageStartedAt, `available=${Boolean(reputation)}`);
            }
        }

        const aiStartedAt = Date.now();
        const replyText = await ai.reply({
            fast: true,
            userMessage: transcript,
            authorName,
            user: buildUserContext({ user: member?.user, member, guild }),
            allowedUserIds: [userId],
            contextMessages: history,
            tone: voiceTone,
            gender: voiceGender,
            isNonGentle,
            userId,
            memoryState: personal.state,
            memories: personal.memories,
            reputation,
            guildPrompt: guildPromptFor(voiceCtx, voiceBehavior),
            rateLimitMax: voiceSettings.aiRateLimitMax
        });

        timing('ai_generation', aiStartedAt);
        console.log(`[ZiGBoT VC] AI reply ready in ${Date.now() - aiStartedAt} ms`);

        defaultMemory.addMessage(memoryKey, 'user', transcript, authorName);
        defaultMemory.addMessage(memoryKey, 'assistant', replyText);

        // Speak first: the database bookkeeping below must never delay the voice.
        const playbackStartedAt = Date.now();
        const speaking = speak(guild.id, voiceSettings, replyText)
            .catch((error) => console.error(`[ZiGBoT VOICE] Could not speak the reply: ${error.message}`));

        // Voice transcripts feed the same accountability ledger as text.
        if (voiceReputationAllowed) {
            const voiceSignals = detectBehaviorSignals(transcript);
            await recordBehaviorSignals(guild.id, userId, voiceSignals.negative, 'voice-scan');
            await recordBehaviorSignals(guild.id, userId, voiceSignals.positive, 'voice-scan');
        }

        await speaking;
        timing('reply_speech_complete', playbackStartedAt);
        timing('end_to_end_after_asr', turnStartedAt);
    } catch (error) {
        console.error(`[ZiGBoT VOICE ROUTE] ${error.message}`);
    }
}

// Readiness report for GET /healthz and /owner status: booleans, counts and
// provider names only (no ids, tokens or settings).
function botStatus() {
    const ready = Boolean(client.isReady?.());
    return {
        ok: ready,
        discord: { ready, guilds: client.guilds?.cache?.size ?? 0, ping: Number.isFinite(client.ws?.ping) ? Math.round(client.ws.ping) : null },
        database: { mongo: Boolean(brain.getMemoryStatus?.().connected), supabase: Boolean(guildStore.enabled && !guildStore.lastError) },
        ai: { providers: (ai.client?.providers || []).map((p) => p.name) },
        workers: { scheduler: features.scheduler.status() },
        maintenance: features.isMaintenance(),
        uptimeSeconds: Math.round(process.uptime())
    };
}
startHealthServer(undefined, { getStatus: botStatus });

// Connect the brain before login: warn storage is core to moderation, and
// starting without it would be a silent broken state. Fail fast instead.
(async () => {
    try {
        await brain.connectBrain(process.env.MONGODB_URI);
        warnStore = brain;
        console.log(`[ZiGBoT AFK] ${await afkStore.load()} member(s) AFK restored.`);
        console.log('[ZiGBoT LOGIN] Connecting to Discord...');
        const loginStartedAt = Date.now();
        const loginWatch = setInterval(() => {
            if (client.isReady()) {
                clearInterval(loginWatch);
                return;
            }
            console.error(`[ZiGBoT LOGIN] Still not connected after ${Math.round((Date.now() - loginStartedAt) / 1000)}s (ws.status=${client.ws?.status}, shards=${client.ws?.shards?.size ?? 0}).`);
        }, 30_000);
        loginWatch.unref?.();
        client.login(settings.discordToken).then(() => {
            clearInterval(loginWatch);
            console.log(`[ZiGBoT LOGIN] Discord login finished in ${Date.now() - loginStartedAt} ms.`);
        }).catch((error) => {
            clearInterval(loginWatch);
            console.log(`[ZiGBoT LOGIN] Discord login failed after ${Date.now() - loginStartedAt} ms: ${error?.message || error}`);
            process.exit(1);
        });
    } catch (error) {
        console.error(`[ZiGBoT DB] MongoDB connection failed: ${error.message}`);
        console.error('[ZiGBoT DB] MONGODB_URI is required. Create a free cluster at cloud.mongodb.com (M0 tier), put the connection string in .env, and restart.');
        process.exit(1);
    }
})();
