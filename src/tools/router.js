const {
    PermissionFlagsBits,
    ChannelType
} = require('discord.js');
const { ownerAuthorization, botPermission } = require('../security/authorization');
const { auditLog } = require('../logging/auditLog');
const { joinMemberVoiceChannel, leaveGuildVoice, isInGuildVoice } = require('../voice/voiceManager');
const music = require('../music/player');
const musicSources = require('../music/sources');
const { musicAccessProblem } = require('../music/access');
const { startListening, stopListening } = require('../voice/voiceConversation');
const { buildVoicePanel } = require('../voice/panel');
const brain = require('../db/brain');
const { ACTION_FEATURES } = require('../../dashboard/lib/shared/constants');
const { hasFeature } = require('../../dashboard/lib/shared/resolve');
const { behaviorForMember } = require('../guildConfig/context');
const BEHAVIOR_SIGNALS = {
    POSITIVE: { HELPFUL: 'helpful', SUPPORTIVE: 'supportive', KIND: 'kind', DEESCALATION: 'deescalation' },
    NEGATIVE: { TOXIC: 'toxic', SLURS: 'slurs', HARASSMENT: 'harassment', SPAM: 'spam', WARNING: 'warning' }
};

const adminActions = new Set([
    'send_message', 'create_role', 'delete_role', 'add_role', 'remove_role',
    'create_channel', 'delete_channel', 'rename_channel', 'timeout_member', 'untimeout_member',
    'kick_member', 'ban_member', 'unban_member', 'delete_messages',
    'start_voice_listening', 'stop_voice_listening', 'warn_member',
    'memory_status', 'behavior_status', 'set_slowmode', 'lock_channel',
    'unlock_channel', 'set_nickname', 'temp_ban_member'
]);

// Destructive actions require interactive Confirm/Cancel before execution.
// timeout_member is punitive, so it belongs here alongside kick/ban/delete.
const destructiveActions = new Set([
    'delete_role', 'remove_role', 'delete_channel', 'timeout_member', 'untimeout_member',
    'kick_member', 'ban_member', 'unban_member', 'delete_messages',
    'warn_member', 'temp_ban_member', 'set_slowmode', 'lock_channel',
    'unlock_channel', 'set_nickname'
]);
const caseActions = new Set([
    'create_role', 'delete_role', 'add_role', 'remove_role',
    'create_channel', 'delete_channel', 'rename_channel',
    'timeout_member', 'untimeout_member', 'kick_member', 'ban_member',
    'temp_ban_member', 'unban_member', 'delete_messages', 'warn_member',
    'set_slowmode', 'lock_channel', 'unlock_channel', 'set_nickname'
]);

// Aliases accept common phrasings and canonicalize to the action above.
const actionAliases = new Map([
    ['kick', 'kick_member'],
    ['ban', 'ban_member'],
    ['unban', 'unban_member'],
    ['timeout', 'timeout_member'],
    ['warn', 'timeout_member'],
    ['play_music', 'play'],
    ['play_track', 'play'],
    ['pause', 'pause_music'],
    ['resume', 'resume_music'],
    ['skip', 'skip_music'],
    ['stop', 'stop_music'],
    ['queue', 'queue_music'],
    ['nowplaying', 'now_playing'],
    ['volume', 'volume_music'],
    ['loop', 'loop_music'],
    ['shuffle', 'shuffle_music'],
    ['search', 'search_music'],
    ['remove', 'remove_music'],
    ['clearqueue', 'clear_queue'],
    ['help', 'bot_help'],
    ['serverinfo', 'get_server_info'],
    ['memberinfo', 'get_member_info'],
    ['channelinfo', 'get_channel_info'],
    ['botinfo', 'get_bot_info'],
    ['memberprofile', 'get_member_profile'],
    ['memberpermissions', 'get_member_permissions'],
    ['join', 'join_voice'],
    ['leave', 'leave_voice']
]);

// Every supported action plus the permission each requires inside a guild.
// The catalog is the source of truth for gating and /help output.
const actionCatalog = new Map([
    ['send_message', { permission: PermissionFlagsBits.SendMessages, description: 'Send a message to this channel.' }],
    ['create_role', { permission: PermissionFlagsBits.ManageRoles, description: 'Create a role.' }],
    ['delete_role', { permission: PermissionFlagsBits.ManageRoles, description: 'Delete a role.' }],
    ['add_role', { permission: PermissionFlagsBits.ManageRoles, description: 'Give a role to a member.' }],
    ['remove_role', { permission: PermissionFlagsBits.ManageRoles, description: 'Take a role from a member.' }],
    ['create_channel', { permission: PermissionFlagsBits.ManageChannels, description: 'Create a text channel.' }],
    ['delete_channel', { permission: PermissionFlagsBits.ManageChannels, description: 'Delete a text channel.' }],
    ['rename_channel', { permission: PermissionFlagsBits.ManageChannels, description: 'Rename a text channel (channel = existing name, message = new name).' }],
    ['timeout_member', { permission: PermissionFlagsBits.ModerateMembers, description: 'Timeout a member for a number of minutes.' }],
    ['untimeout_member', { permission: PermissionFlagsBits.ModerateMembers, description: 'Remove a member timeout.' }],
    ['kick_member', { permission: PermissionFlagsBits.KickMembers, description: 'Kick a member.' }],
    ['ban_member', { permission: PermissionFlagsBits.BanMembers, description: 'Ban a member.' }],
    ['unban_member', { permission: PermissionFlagsBits.BanMembers, description: 'Unban a user by ID.' }],
    ['delete_messages', { permission: PermissionFlagsBits.ManageMessages, description: 'Bulk delete 1-100 recent messages in this channel.' }],
    ['set_slowmode', { permission: PermissionFlagsBits.ManageChannels, description: 'Set channel slowmode from 0 to 21600 seconds.' }],
    ['lock_channel', { permission: PermissionFlagsBits.ManageChannels, description: 'Prevent @everyone from sending messages in a channel.' }],
    ['unlock_channel', { permission: PermissionFlagsBits.ManageChannels, description: 'Restore the channel @everyone send-message override.' }],
    ['set_nickname', { permission: PermissionFlagsBits.ManageNicknames, description: 'Set or reset a member nickname.' }],
    ['temp_ban_member', { permission: PermissionFlagsBits.BanMembers, description: 'Temporarily ban a member for 1-40320 minutes (server opt-in required).' }],
    ['start_voice_listening', { permission: PermissionFlagsBits.Connect, description: 'Start temporary push-to-talk voice listening.' }],
    ['stop_voice_listening', { permission: PermissionFlagsBits.Connect, description: 'Stop voice listening.' }],
    ['get_server_info', { permission: null, description: 'Show server info.' }],
    ['get_member_info', { permission: null, description: 'Show info about a member.' }],
    ['get_member_profile', { permission: null, description: 'Show a member account creation date and banner.' }],
    ['get_member_permissions', { permission: null, description: 'Show a member’s effective server permissions.' }],
    ['get_channel_info', { permission: null, description: 'Show info about a channel.' }],
    ['get_bot_info', { permission: null, description: 'Show ZiGBoT identity, uptime, server count, and gateway ping.' }],
    ['join_voice', { permission: null, description: 'Join your current voice channel.' }],
    ['leave_voice', { permission: null, description: 'Leave the voice channel.' }],
    ['voice_status', { permission: null, description: 'Show voice connection status.' }],
    ['play', { permission: null, description: 'Play a song by name or YouTube link (or a direct https audio URL).' }],
    ['pause_music', { permission: null, description: 'Pause playback.' }],
    ['resume_music', { permission: null, description: 'Resume playback.' }],
    ['skip_music', { permission: null, description: 'Skip the current track.' }],
    ['stop_music', { permission: null, description: 'Stop playback and clear the queue.' }],
    ['queue_music', { permission: null, description: 'Show the music queue.' }],
    ['now_playing', { permission: null, description: 'Show the currently playing track.' }],
    ['volume_music', { permission: null, description: 'Set playback volume (0-100).' }],
    ['loop_music', { permission: null, description: 'Loop the current track, the whole queue, or turn looping off.' }],
    ['search_music', { permission: null, description: 'Search for a song and pick which result to play.' }],
    ['shuffle_music', { permission: null, description: 'Shuffle the upcoming songs.' }],
    ['remove_music', { permission: null, description: 'Remove a song from the queue by its position.' }],
    ['clear_queue', { permission: null, description: 'Clear the upcoming songs (the current one keeps playing).' }],
    ['warn_member', { permission: PermissionFlagsBits.ModerateMembers, description: 'Warn a member (destructive: needs confirmation).' }],
    ['list_warnings', { permission: null, description: 'List warnings for a member.' }],
    ['memory_status', { permission: null, description: 'Owner/admin diagnostic: report the real state of my persistent memory (MongoDB connection, stored memories).' }],
    ['forget_memory', { permission: null, description: 'Delete stored memories (your own; admins may target another member).' }],
    ['behavior_status', { permission: null, description: 'Owner/admin: inspect a member\'s behavior record and standing (live from the accountability ledger).' }],
    ['bot_help', { permission: null, description: 'List everything ZiGBoT can do.' }]
]);

function normalizeAction(rawAction) {
    if (typeof rawAction !== 'string') return null;
    const key = rawAction.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (actionCatalog.has(key)) return key;
    const aliased = actionAliases.get(key);
    return aliased || null;
}

function text(value, field, max = 100) {
    if (typeof value !== 'string' || !value.trim() || value.length > max) {
        throw new Error(`${field} is required and must be ${max} characters or fewer.`);
    }
    return value.trim();
}

function findMember(guild, target) {
    if (!target) return null;
    const id = target.match(/^<@!?(\d+)>$/)?.[1] || target;
    return guild.members.cache.get(id)
        || guild.members.cache.find((member) => [member.user.username, member.displayName, member.user.tag].some((name) => name.toLowerCase() === target.toLowerCase()));
}

/**
 * The member a "who is X?" question means: the cache first, then Discord's
 * member search for a name the cache has not seen. null when nobody matches.
 */
async function memberToDescribe(guild, target) {
    const name = String(target ?? '').trim().replace(/^@/, '');
    if (!guild || !name) return null;
    const cached = findMember(guild, name);
    if (cached) return cached;
    const found = await guild.members.fetch({ query: name.slice(0, 100), limit: 1 }).catch(() => null);
    return found?.first?.() || null;
}

function findRole(guild, name) {
    if (!name) return null;
    const id = name.match(/^<@&(\d+)>$/)?.[1] || name;
    return guild.roles.cache.get(id) || guild.roles.cache.find((role) => role.name.toLowerCase() === name.toLowerCase());
}

function findChannel(guild, name) {
    if (!name) return null;
    const id = name.match(/^<#(\d+)>$/)?.[1] || name;
    return guild.channels.cache.get(id) || guild.channels.cache.find((channel) => channel.name.toLowerCase() === name.replace(/^#/, '').toLowerCase());
}

function formatUptime(milliseconds) {
    if (!Number.isFinite(milliseconds) || milliseconds < 0) return 'unavailable';
    const totalMinutes = Math.floor(milliseconds / 60_000);
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const minutes = totalMinutes % 60;
    const parts = [];
    if (days) parts.push(`${days} day${days === 1 ? '' : 's'}`);
    if (hours) parts.push(`${hours} hour${hours === 1 ? '' : 's'}`);
    if (minutes || parts.length === 0) parts.push(`${minutes} minute${minutes === 1 ? '' : 's'}`);
    return parts.join(' ');
}

// Discord's own rule, applied to the PERSON ASKING: anyone but the server
// owner may only act on members and roles BELOW their own highest role. The
// bot's (usually higher) position must never be lent to someone who could
// not do the action themselves. Fails closed when the requester's roles are
// unknown. Returns an error string, or null when allowed.
function requesterHierarchyProblem(message, { member = null, role = null } = {}) {
    const guild = message.guild;
    if (guild?.ownerId && guild.ownerId === message.author?.id) return null;
    const own = message.member?.roles?.highest?.position;
    if (!Number.isFinite(own)) return '❌ I could not check your role position, so I will not do that.';
    if (member) {
        if (guild?.ownerId && member.id === guild.ownerId) return '❌ Nobody but the server owner can do that to the server owner.';
        const theirs = member.roles?.highest?.position;
        if (!Number.isFinite(theirs) || theirs >= own) return `❌ ${member.displayName}'s highest role is the same as or higher than yours (role hierarchy), so I will not do that for you.`;
    }
    if (role && role.position >= own) return `❌ The ${role.name} role is the same as or higher than your highest role (role hierarchy), so I will not do that for you.`;
    return null;
}

function botHierarchyProblem(message, member) {
    if (member?.id && member.id === message.guild?.ownerId) {
        return '❌ ZiGBoT cannot moderate the server owner.';
    }
    if (member?.manageable === false || member?.moderatable === false) {
        return '❌ ZiGBoT cannot manage that member because of role hierarchy or permissions.';
    }
    const botHighest = (message.guild?.members?.me || message.guild?.me)?.roles?.highest;
    const targetHighest = member?.roles?.highest;
    if (!botHighest || !targetHighest) return '❌ I could not verify ZiGBoT role hierarchy, so I will not do that.';
    const comparison = typeof botHighest.comparePositionTo === 'function'
        ? botHighest.comparePositionTo(targetHighest)
        : Number(botHighest.position) - Number(targetHighest.position);
    if (!Number.isFinite(comparison) || comparison <= 0) {
        return '❌ ZiGBoT’s highest role must be above the target member’s role.';
    }
    return null;
}

async function denied(message, settings, intent, reason) {
    await auditLog({ message, settings, event: 'SECURITY', action: intent.action, target: intent.target, result: 'DENIED', details: { reason } });
    return `❌ ${reason}`;
}

// Owner/admin gate. Two-layer check:
//   1. serverOwner() — the strict original guarantee (config ID = author ID =
//      actual guild owner), kept intact as a fallback, extended per guild by
//      GUILD_OWNER_IDS and ADMIN_ROLE_NAMES.
//   2. botPermission() — the bot's own Discord permissions (unchanged).
//   3. Multi-server (dashboard-configured guilds): the REAL Discord guild
//      owner or a member with the Administrator permission is allowed.
//      Anyone else needs BOTH the role-mapped feature for the action
//      (moderation / admin_tools) AND the actual Discord permission the
//      action requires (e.g. Kick Members for kick). Role mappings can only
//      narrow access; they never grant a permission the member lacks.
function memberHasPermission(member, permission) {
    try {
        return Boolean(member?.permissions?.has?.(permission));
    } catch {
        return false;
    }
}

function isAuthorizedActor(message, settings, { action = null } = {}) {
    const strictOwner = ownerAuthorization(message, settings);
    if (strictOwner.allowed) return { allowed: true };

    const authorId = message.author?.id;
    if (!authorId || !message.guild) return { allowed: false, reason: strictOwner.reason };

    // Per-guild configured owner IDs (legacy GUILD_CONFIG env support).
    if (settings.guildOwnerIds instanceof Map && settings.guildOwnerIds.get(message.guild.id) === authorId) {
        return { allowed: true };
    }

    // Per-guild admin roles: member has one of the configured role names.
    const adminRoleNames = settings.guildAdminRoleNames?.get?.(message.guild.id);
    if (Array.isArray(adminRoleNames) && adminRoleNames.length > 0 && message.member?.roles?.cache) {
        const normalized = new Set(adminRoleNames.map((name) => String(name).trim().toLowerCase()).filter(Boolean));
        const hasAdminRole = message.member.roles.cache.some((role) => normalized.has(role.name.trim().toLowerCase()));
        if (hasAdminRole) return { allowed: true };
    }

    const ctx = settings.guildContext;
    if (!ctx || ctx.mode !== 'multi' || String(ctx.guildId) !== String(message.guild.id)) {
        return { allowed: false, reason: strictOwner.reason };
    }

    // Trusted gateway data only: guild.ownerId and member.permissions.
    if (message.guild.ownerId && message.guild.ownerId === authorId) return { allowed: true };
    const member = message.member;
    if (!member) return { allowed: false, reason: 'I could not verify your server membership.' };
    if (memberHasPermission(member, PermissionFlagsBits.Administrator)) return { allowed: true };

    const feature = ACTION_FEATURES[action] || 'admin_tools';
    const behavior = behaviorForMember(ctx, member);
    if (!hasFeature(behavior, feature)) {
        return { allowed: false, reason: `Your roles are not allowed to use ${feature === 'moderation' ? 'moderation' : 'admin'} tools in this server. A server admin can change this in the ZiGBoT dashboard.` };
    }
    const required = (action && actionCatalog.get(action)?.permission) || PermissionFlagsBits.ManageGuild;
    if (!memberHasPermission(member, required)) {
        return { allowed: false, reason: 'You do not have the Discord permission this action needs.' };
    }
    return { allowed: true };
}

async function authorize(message, settings, intent, permission) {
    const owner = isAuthorizedActor(message, settings, { action: intent.action });
    if (!owner.allowed) return denied(message, settings, intent, owner.reason);
    // null permission = no Discord-level permission needed (e.g. memory_status);
    // the owner/admin identity gate above is the whole check for those.
    if (permission) {
        const permissionResult = botPermission(message.guild, permission);
        if (!permissionResult.allowed) return denied(message, settings, intent, permissionResult.reason);
    }
    return null;
}

// Where listening problems are reported: the channel the command came from.
function voiceNotify(message) {
    const channel = message.channel;
    return channel?.send ? (content) => channel.send({ content, allowedMentions: { parse: [] } }) : null;
}

// Real state of the opt-in summaries feature for one server (diagnostics).
function summariesDiagnostic(settings, guildId) {
    if (!settings.memorySummariesEnabled) return 'OFF (MEMORY_SUMMARIES_ENABLED is not true)';
    if (!settings.nvidiaApiKey) return '⚠️ switched on, but NVIDIA_API_KEY is missing — not running';
    const guilds = settings.memorySummariesGuilds || [];
    if (guilds.length > 0 && !guilds.includes(String(guildId))) return 'ON, but not in this server (MEMORY_SUMMARIES_GUILDS)';
    return 'ON in this server — opt-in per member with /memory summaries';
}

// Real state of channel summaries (the /summarychannels list) for one server.
async function channelSummariesDiagnostic(settings, guildId) {
    if (!settings.memorySummariesChannelsEnabled) return 'OFF (MEMORY_SUMMARIES_CHANNELS_ENABLED is not true)';
    if (!summariesDiagnostic(settings, guildId).startsWith('ON in this server')) return 'switched on, but conversation summaries are not running in this server';
    try {
        const count = (await brain.getSummaryChannels(guildId)).length;
        return `ON — ${count} channel${count === 1 ? '' : 's'} on the list (/summarychannels); read only for members who consented to them`;
    } catch (error) {
        return `⚠️ channel list lookup failed (${error.message})`;
    }
}

async function executeTool(message, settings, intent, context = {}) {
    if (!message.guild) return '❌ These tools only work inside a server.';
    let target = intent.target || intent.channel || intent.role || 'server';
    let caseTargetId = null;

    if (adminActions.has(intent.action)) {
        const failure = await authorize(message, settings, intent, actionCatalog.get(intent.action).permission);
        if (failure) return failure;
    } else if (ACTION_FEATURES[intent.action] && settings.guildContext?.mode === 'multi') {
        // Member-level features (music, voice) can be switched off per server or per role.
        const behavior = behaviorForMember(settings.guildContext, message.member);
        // Leaving is allowed to anyone who may use music OR voice (music servers with voice chat off).
        const allowed = hasFeature(behavior, ACTION_FEATURES[intent.action])
            || (intent.action === 'leave_voice' && hasFeature(behavior, 'music'));
        if (!allowed) {
            const label = ACTION_FEATURES[intent.action] === 'music' ? 'Music' : 'Voice';
            if (settings.guildContext.premium === false) {
                return `💎 ${label} is a ZiGBoT Premium feature. A server admin can upgrade this server from the ZiGBoT dashboard.`;
            }
            return `❌ ${label} commands are turned off for you in this server.`;
        }
    }

    // Music request channel + DJ role (dashboard Music settings).
    if (ACTION_FEATURES[intent.action] === 'music' || intent.action === 'leave_voice') {
        const musicActive = music.isActive(message.guild.id);
        const musicProblem = musicAccessProblem({
            action: intent.action,
            member: message.member,
            channel: message.channel,
            config: settings.guildContext?.config,
            musicActive,
            currentTrack: musicActive ? music.queue(message.guild.id).current : null
        });
        if (musicProblem) return musicProblem;
    }

    // Warn storage is optional: warns are no-ops until the database is wired.
    const warnStore = context.warnStore || null;
    const moderationStore = context.moderationStore || (brain.isModerationAvailable?.() ? brain : null);

    try {
        const { guild } = message;
        let result;

        switch (intent.action) {
            case 'bot_help': {
                result = '**ZiGBoT actions:**\n' + [...actionCatalog.values()]
                    .map(({ description }) => `• ${description}`)
                    .join('\n')
                    + '\n• Everyone: `/memory` to see, search, add, correct, share, export, or delete your own memories, or turn memory off (private replies).'
                    + '\n• Verified server owner: ask “what do you know about” and mention a member for their memory status (counts only, never contents).';
                break;
            }
            case 'get_server_info':
                result = `**${guild.name}**\nMembers: ${guild.memberCount}\nChannels: ${guild.channels.cache.size}\nCreated: <t:${Math.floor(guild.createdTimestamp / 1000)}:D>`;
                break;
            case 'get_member_info': {
                const member = findMember(guild, text(intent.target, 'Member'));
                if (!member) return '❌ I could not find that member.';
                result = `**${member.displayName}**\nID: ${member.id}\nJoined: <t:${Math.floor(member.joinedTimestamp / 1000)}:D>`;
                break;
            }
            case 'get_member_profile': {
                const member = findMember(guild, text(intent.target, 'Member'));
                if (!member) return '❌ I could not find that member.';
                const createdAt = Number(member.user?.createdTimestamp);
                let banner = 'Banner: No banner is set.';
                let user = member.user;
                if (!user?.banner && message.client?.users?.fetch) {
                    try {
                        user = await message.client.users.fetch(member.id, { force: true });
                    } catch (error) {
                        console.error(`[ZiGBoT UTILITIES] Banner lookup failed for ${member.id}: ${error?.message || error}`);
                        banner = 'Banner: Banner lookup failed; try again later.';
                        user = null;
                    }
                } else if (!message.client?.users?.fetch && !user?.banner) {
                    banner = 'Banner: Lookup unavailable.';
                }
                if (user?.banner) {
                    const url = user.bannerURL?.({ size: 1024 });
                    banner = url ? `Banner: ${url}` : 'Banner: Set, but its URL is unavailable.';
                }
                result = `**${member.displayName}**\nID: ${member.id}\nAccount created: ${Number.isFinite(createdAt) && createdAt > 0 ? `<t:${Math.floor(createdAt / 1000)}:D>` : 'Unavailable'}\n${banner}`;
                break;
            }
            case 'get_member_permissions': {
                const member = findMember(guild, text(intent.target, 'Member'));
                if (!member) return '❌ I could not find that member.';
                const permissions = member.permissions?.toArray?.();
                result = Array.isArray(permissions)
                    ? `**${member.displayName}** server permissions:\n${permissions.length ? permissions.join(', ') : 'None'}`
                    : `❌ I could not read ${member.displayName}'s server permissions.`;
                break;
            }
            case 'get_bot_info': {
                const client = message.client;
                if (!client?.user) {
                    result = '❌ ZiGBoT information is unavailable in this context.';
                    break;
                }
                const serverCount = client.guilds?.cache?.size;
                const ping = client.ws?.ping;
                result = `**${client.user.tag || client.user.username || 'ZiGBoT'}**\nID: ${client.user.id}\nServers: ${Number.isInteger(serverCount) ? serverCount : 'unavailable'}\nUptime: ${formatUptime(client.uptime)}\nGateway ping: ${Number.isFinite(ping) ? `${Math.round(ping)} ms` : 'unavailable'}`;
                break;
            }
            case 'get_channel_info': {
                const channel = findChannel(guild, text(intent.channel || intent.target, 'Channel'));
                if (!channel) return '❌ I could not find that channel.';
                result = `**#${channel.name}**\nType: ${channel.type}\nID: ${channel.id}`;
                break;
            }
            case 'join_voice': {
                const voiceChannel = await joinMemberVoiceChannel(message);
                target = voiceChannel.name;
                // Voice chat is the point of joining: start capturing and
                // transcribing immediately when the pipeline is configured.
                const canListen = settings.voiceMode === 'push-to-talk' && typeof context.onVoiceTranscript === 'function';
                if (canListen) {
                    const started = startListening(guild, settings, context.onVoiceTranscript, { notify: voiceNotify(message) });
                    result = started
                        ? `✅ Joined **${voiceChannel.name}** and I am listening — talk to me!`
                        : `✅ Joined **${voiceChannel.name}**. Already listening.`;
                } else {
                    result = `✅ Joined **${voiceChannel.name}**. Voice capture is not enabled; I will not record or process audio yet.`;
                }
                // Buttons for the rest (listen / status / leave) instead of typed commands.
                result = buildVoicePanel(guild, result);
                break;
            }
            case 'leave_voice':
                result = leaveGuildVoice(guild)
                    ? '✅ Left the voice channel.'
                    : 'ℹ️ I am not currently in a voice channel.';
                break;
            case 'say': {
                // Lazy require: ai/client.js requires tools/router.js, so a
                // top-level import here would be circular.
                const { moderateReplyText } = require('../ai/client');
                const { speak } = require('../voice/voiceConversation');
                const words = text(intent.message, 'Words', 500);
                const guard = moderateReplyText(words);
                if (!guard.allowed) {
                    await auditLog({ message, settings, event: 'SECURITY', action: 'say', target: 'voice', result: 'BLOCKED', details: { reason: guard.reason } });
                    result = '❌ I am not saying that.';
                    break;
                }
                if (!isInGuildVoice(guild)) {
                    result = '❌ I need to be in a voice channel to speak.';
                    break;
                }
                await speak(guild.id, settings, guard.text);
                result = `🗣️ Said: "${guard.text}"`;
                target = guard.text;
                break;
            }
            case 'voice_status': {
                if (!isInGuildVoice(guild)) {
                    result = '🔇 I am not connected to a voice channel.';
                    break;
                }
                const listening = typeof context.isVoiceListening === 'function'
                    ? context.isVoiceListening(guild.id)
                    : null;
                result = listening === null
                    ? '🔊 Connected to voice. (Diagnostic state unavailable.)'
                    : listening
                        ? '🔊 Connected and LISTENING. If replies are silent, watch the host logs for [ZiGBoT VC] lines.'
                        : '⚠️ Connected but NOT listening — voice capture failed to start. Check host logs for [ZiGBoT VOICE] errors.';
                break;
            }
                break;
            case 'start_voice_listening':
                if (settings.voiceMode !== 'push-to-talk') return '❌ Voice listening is disabled by configuration.';
                if (typeof context.onVoiceTranscript !== 'function') return '❌ Local voice processing is not configured.';
                result = startListening(guild, settings, context.onVoiceTranscript, { notify: voiceNotify(message) })
                    ? '✅ I am listening temporarily. Use `@ZiGBoT stop listening` when finished.'
                    : 'ℹ️ I am already listening.';
                break;
            case 'stop_voice_listening':
                result = stopListening(guild.id)
                    ? '✅ Voice listening stopped. Temporary audio is deleted after processing.'
                    : 'ℹ️ I was not listening.';
                break;
            case 'play': {
                const query = text(intent.target, 'Song name or link', 2000);
                if (!message.member?.voice?.channel && !isInGuildVoice(guild)) return '❌ Join a voice channel first.';
                // Look the song up before joining, so a bad search never drags the bot into voice.
                const track = intent.track || await music.resolve(query);
                if (!isInGuildVoice(guild)) await joinMemberVoiceChannel(message);
                const musicConfig = settings.guildContext?.config || {};
                music.configure(guild.id, { idleMinutes: musicConfig.music_idle_minutes, defaultVolume: musicConfig.music_default_volume });
                // The music panel (src/music/panel.js) shows playback in this channel.
                const added = music.queueTrack(guild.id, track, message.author.id, {
                    announce: (content) => message.channel?.send({ content, allowedMentions: { parse: [] } }),
                    channel: message.channel || null
                });
                result = added.startedNow
                    ? `🎶 Starting ${music.describeTrack(added.track)}${added.track.source && added.track.source !== 'direct' ? ` from ${musicSources.SOURCE_LABEL[added.track.source]}` : ''}`
                    : `✅ Added ${music.describeTrack(added.track)} to the queue (position ${added.position}).`;
                target = added.track.url;
                break;
            }
            case 'pause_music':
                result = music.pause(guild.id) ? '⏸️ Music paused.' : '❌ Music is not playing.';
                break;
            case 'resume_music':
                result = music.resume(guild.id) ? '▶️ Music resumed.' : '❌ Music is not paused.';
                break;
            case 'skip_music':
                result = music.skip(guild.id) ? '⏭️ Skipped the current track.' : '❌ Nothing is playing.';
                break;
            case 'stop_music':
                music.stop(guild.id);
                result = '⏹️ Music stopped and the queue was cleared.';
                break;
            case 'queue_music': {
                const currentQueue = music.queue(guild.id);
                if (!currentQueue.current && currentQueue.tracks.length === 0) {
                    result = '🎵 Nothing is currently playing.';
                    break;
                }
                const upNext = currentQueue.tracks.slice(0, 10)
                    .map((track, index) => `${index + 1}. ${music.describeTrack(track)}`);
                const more = currentQueue.tracks.length > 10 ? `\n…and ${currentQueue.tracks.length - 10} more` : '';
                result = [
                    currentQueue.current ? `🎵 Now playing: ${music.describeTrack(currentQueue.current)}${currentQueue.loop !== 'off' ? ` 🔁 (${currentQueue.loop})` : ''}` : null,
                    upNext.length ? `**Up next:**\n${upNext.join('\n')}${more}` : 'Nothing else queued.'
                ].filter(Boolean).join('\n');
                break;
            }
            case 'now_playing': {
                const currentQueue = music.queue(guild.id);
                const track = currentQueue.current;
                if (!track) {
                    result = '🎵 Nothing is currently playing.';
                    break;
                }
                const elapsed = music.formatDuration(currentQueue.elapsedMs / 1000) || '0:00';
                const total = music.formatDuration(track.duration);
                result = [
                    `${currentQueue.paused ? '⏸️ Paused' : '🎵 Now playing'}: ${music.describeTrack(track)}${track.artist ? ` — ${track.artist}` : ''}`,
                    `⏱️ ${elapsed}${total ? ` / ${total}` : ''} · 🔊 ${currentQueue.volume}% · 🔁 ${currentQueue.loop} · requested by <@${track.requestedBy}>`,
                    track.url
                ].join('\n');
                break;
            }
            case 'volume_music':
                result = `🔊 Volume set to ${music.setVolume(guild.id, intent.volume)}%.`;
                break;
            case 'loop_music': {
                const mode = intent.loop ? music.setLoop(guild.id, String(intent.loop).toLowerCase()) : music.toggleLoop(guild.id);
                result = mode === 'track' ? '🔂 Looping the current song.' : mode === 'queue' ? '🔁 Looping the whole queue.' : '➡️ Loop is off.';
                break;
            }
            case 'shuffle_music': {
                const count = music.shuffle(guild.id);
                result = count > 1 ? `🔀 Shuffled ${count} songs.` : '❌ Add at least two songs to the queue to shuffle.';
                break;
            }
            case 'remove_music': {
                const removed = music.remove(guild.id, intent.position ?? intent.count);
                result = `🗑️ Removed ${music.describeTrack(removed)} from the queue.`;
                target = removed.url;
                break;
            }
            case 'clear_queue': {
                const count = music.clearQueue(guild.id);
                result = count ? `🧹 Cleared ${count} song${count === 1 ? '' : 's'} from the queue.` : 'ℹ️ The queue is already empty.';
                break;
            }
            case 'search_music': {
                const query = text(intent.target, 'Song name', 200);
                // Returns a message payload with a pick list (src/music/search.js).
                const { searchPayload } = require('../music/search');
                result = await searchPayload({ query, userId: message.author.id });
                target = query;
                break;
            }            case 'send_message': {
                const content = text(intent.message, 'Message', 1900);
                // Lock pings down: an AI-authored message may only ever notify
                // real users already named via <@id>, never @everyone/@here/roles.
                // discord.js v14 send() takes ONE argument: the options must
                // be inside it (a second argument is silently ignored).
                await message.channel.send({ content, allowedMentions: { parse: ['users'] } });
                result = '✅ Message sent.';
                break;
            }
            case 'create_role': {
                const name = text(intent.role || intent.target, 'Role name', 100);
                const role = await guild.roles.create({ name, reason: intent.reason || 'Requested by server owner through ZiGBoT' });
                result = `✅ Created the ${role} role.`;
                target = name;
                break;
            }
            case 'delete_role': {
                const role = findRole(guild, text(intent.role || intent.target, 'Role'));
                if (!role) return '❌ I could not find that role.';
                if (role.managed || role.position >= guild.members.me.roles.highest.position) return '❌ I cannot manage that role.';
                const outranked = requesterHierarchyProblem(message, { role });
                if (outranked) return outranked;
                await role.delete(intent.reason || 'Requested by server owner through ZiGBoT');
                result = `✅ Deleted the ${role.name} role.`;
                break;
            }
            case 'add_role':
            case 'remove_role': {
                const member = findMember(guild, text(intent.target, 'Member'));
                const role = findRole(guild, text(intent.role, 'Role'));
                if (!member) return '❌ I could not find that member.';
                if (!role) return '❌ I could not find that role.';
                if (role.managed || role.position >= guild.members.me.roles.highest.position) return '❌ I cannot manage that role.';
                const outranked = requesterHierarchyProblem(message, { role });
                if (outranked) return outranked;
                if (intent.action === 'add_role') await member.roles.add(role, intent.reason);
                else await member.roles.remove(role, intent.reason);
                result = `✅ ${intent.action === 'add_role' ? 'Added' : 'Removed'} ${role.name} ${intent.action === 'add_role' ? 'to' : 'from'} ${member.displayName}.`;
                break;
            }
            case 'create_channel': {
                const name = text(intent.channel || intent.target, 'Channel name', 100).replace(/^#/, '').replace(/\s+/g, '-').toLowerCase();
                const channel = await guild.channels.create({ name, type: ChannelType.GuildText, reason: intent.reason || 'Requested by server owner through ZiGBoT' });
                result = `✅ Created ${channel}.`;
                target = name;
                break;
            }
            case 'delete_channel': {
                const channel = findChannel(guild, text(intent.channel || intent.target, 'Channel'));
                if (!channel || !channel.isTextBased()) return '❌ I could not find that text channel.';
                await channel.delete(intent.reason || 'Requested by server owner through ZiGBoT');
                result = `✅ Deleted #${channel.name}.`;
                break;
            }
            case 'rename_channel': {
                // Schema contract: channel = existing channel, message = new name.
                const channel = findChannel(guild, text(intent.channel || intent.target, 'Channel'));
                const name = text(intent.message, 'New channel name', 100).replace(/^#/, '').replace(/\s+/g, '-').toLowerCase();
                if (!channel) return '❌ I could not find that channel.';
                await channel.setName(name, intent.reason || 'Requested by server owner through ZiGBoT');
                result = `✅ Renamed the channel to #${name}.`;
                break;
            }
            case 'warn_member': {
                if (!warnStore) return '❌ Warning storage is not configured.';
                const member = findMember(guild, text(intent.target, 'Member'));
                if (!member) return '❌ I could not find that member.';
                caseTargetId = member.id;
                const outranked = requesterHierarchyProblem(message, { member });
                if (outranked) return outranked;
                const reason = text(intent.reason || intent.message || 'No reason provided', 'Reason', 500);
                const warning = await warnStore.addWarning(guild.id, member.id, reason, message.author.id);
                const warningCount = await warnStore.countWarnings(guild.id, member.id);
                // Accountability: every issued warning is also a negative
                // behavior signal. A recording failure must not undo the warn.
                try {
                    await brain.recordBehavior(guild.id, member.id, 'warning', { source: 'warn_member', note: reason.slice(0, 200) });
                } catch (behaviorError) {
                    console.error(`[ZiGBoT BEHAVIOR] Failed to record warning signal: ${behaviorError.message}`);
                }
                let escalation = '';
                if (settings.guildContext?.config?.warning_escalation_enabled && warningCount >= 3 && warningCount % 3 === 0) {
                    if (!moderationStore?.addTemporaryPunishment) {
                        escalation = ' Warning escalation was not applied because persistent punishment storage is unavailable.';
                    } else {
                        const botProblem = botHierarchyProblem(message, member);
                        if (botProblem) {
                            escalation = ' Warning escalation was not applied because ZiGBoT cannot safely moderate this member.';
                        } else {
                            const expiresAt = Date.now() + 10 * 60 * 1000;
                            try {
                                const punishment = await moderationStore.addTemporaryPunishment({
                                    guildId: guild.id,
                                    userId: member.id,
                                    type: 'timeout',
                                    expiresAt,
                                    actorId: message.author.id,
                                    reason: `Warning escalation: ${reason}`
                                });
                                try {
                                    await member.timeout(10 * 60 * 1000, 'Warning escalation: 3 warnings');
                                    escalation = ' Reached the warning threshold and received a 10-minute timeout.';
                                } catch (error) {
                                    try {
                                        await moderationStore.deleteTemporaryPunishment?.(guild.id, punishment.id);
                                    } catch (cleanupError) {
                                        console.error(`[ZiGBoT MODERATION] Escalation cleanup failed: ${cleanupError?.message || cleanupError}`);
                                    }
                                    console.error(`[ZiGBoT MODERATION] Warning escalation failed: ${error?.message || error}`);
                                    escalation = ` The warning was recorded, but the automatic timeout failed: ${error?.message || error}.`;
                                }
                            } catch (error) {
                                console.error(`[ZiGBoT MODERATION] Warning escalation persistence failed: ${error?.message || error}`);
                                escalation = ` The warning was recorded, but escalation could not be persisted: ${error?.message || error}.`;
                            }
                        }
                    }
                }
                result = `⚠️ Warned ${member.displayName} (warning #${warning.id}): ${reason}. They now have ${warningCount} warning(s).${escalation}`;
                target = member.displayName;
                break;
            }
            case 'list_warnings': {
                if (!warnStore) return '❌ Warning storage is not configured.';
                const member = findMember(guild, text(intent.target, 'Member'));
                if (!member) return '❌ I could not find that member.';
                caseTargetId = member.id;
                const warnings = await warnStore.listWarnings(guild.id, member.id);
                if (warnings.length === 0) {
                    result = `ℹ️ ${member.displayName} has no warnings.`;
                } else {
                    result = `⚠️ Warnings for ${member.displayName}:\n` + warnings
                        .map((warning) => `• #${warning.id} — ${warning.reason} (by <@${warning.issued_by}>, <t:${Math.floor(warning.created_at / 1000)}:R>)`)
                        .join('\n');
                }
                target = member.displayName;
                break;
            }
            case 'memory_status': {
                // Owner/admin gate already ran via adminActions above. Report
                // ONLY real state from db/brain.js — never optimistic claims.
                const status = brain.getMemoryStatus();
                const lines = [
                    `🧠 **Memory diagnostics** (live from MongoDB, not guesses):`,
                    `• MongoDB connected: ${status.connected ? '✅ yes' : '❌ no'}`,
                    `• Memory collection available: ${status.persistentMemory ? '✅ yes' : '❌ no'}`,
                    `• Persistent memory enabled: ${status.persistentMemory ? '✅ yes' : '❌ no'}`,
                    `• Conversation (short-term) memory: ${status.conversationMemory ? '✅ active (in-process, per-channel)' : '❌ off'}`,
                    `• Memory retrieval before replies: ${status.memoryRetrieval ? '✅ yes' : '⚠️ no — recall skipped'}`,
                    `• Memory writes after replies: ${!status.memoryWrite ? '❌ no — saves disabled' : '⏸️ no automatic capture — only explicit /memory remember saves (plus opt-in conversation summaries)'}`,
                    `• Last successful write: ${status.lastWriteOkAt ? `<t:${Math.floor(status.lastWriteOkAt / 1000)}:R>` : 'none since start'} · last successful read: ${status.lastReadOkAt ? `<t:${Math.floor(status.lastReadOkAt / 1000)}:R>` : 'none since start'}`,
                    '• Cross-member memory sharing: opt-in only (members choose with /memory share; members with memory off are excluded)',
                    `• Conversation summaries: ${summariesDiagnostic(settings, guild.id)}`,
                    `• Channel summaries: ${await channelSummariesDiagnostic(settings, guild.id)}`
                ];
                if (status.lastError) lines.push(`• Last memory error: ${status.lastError}`);
                else lines.push('• Last memory error: none');
                // Per-user count is optional: omit target -> the requester's own memories.
                // Another member's count is shown only when THEY have memory on.
                const member = intent.target ? findMember(guild, intent.target) : null;
                if (intent.target && !member) {
                    lines.push(`⚠️ Could not resolve member "${intent.target}" for a per-user count.`);
                } else {
                    const userId = member ? member.id : message.author.id;
                    const label = member ? member.displayName : 'you';
                    try {
                        const isOther = userId !== message.author.id;
                        const preference = isOther ? await brain.getMemoryPreference(guild.id, userId) : null;
                        if (preference && !preference.enabled) {
                            lines.push(`• Stored memories for ${label}: hidden — this member turned personal memory off`);
                        } else {
                            // Saved memories and automatic summaries are counted
                            // separately; summary text is never shown here.
                            const count = await brain.countMemories(guild.id, userId, { excludeSource: 'summary' });
                            const summaries = await brain.countMemories(guild.id, userId, { source: 'summary' });
                            lines.push(`• Stored memories for ${label}: **${count}** saved · **${summaries}** automatic summar${summaries === 1 ? 'y' : 'ies'}`);
                        }
                    } catch (error) {
                        lines.push(`• Stored memories for ${label}: ⚠️ lookup failed (${error.message}) — nothing shown`);
                    }
                }
                result = lines.join('\n');
                break;
            }
            case 'behavior_status': {
                // Owner/admin gate already ran via adminActions. Every number
                // comes from the REAL behavior ledger — never estimated.
                const member = intent.target
                    ? findMember(guild, intent.target)
                    : guild.members.cache.get(message.author.id) || null;
                if (!member) return '❌ I could not find that member.';
                if (!brain.isBehaviorAvailable()) {
                    return '⚠️ The behavior accountability system is temporarily unavailable (MongoDB unreachable) — no record can be shown right now, and I will not invent one.';
                }
                try {
                    const summary = await brain.getBehaviorSummary(guild.id, member.id);
                    const lines = [
                        `🧾 **Behavior record for ${member.displayName}** (live from MongoDB, ${summary.windowDays}-day window):`,
                        `• Positive signals: **${summary.positive}** (+1 each)`,
                        `• Negative signals: **${summary.negative}** (−2 each)`,
                        `• Net score: **${summary.net}** → standing: **${summary.tier.toUpperCase()}**`,
                        `• Recorded events (all time): ${summary.totalEvents}`
                    ];
                    if (summary.recentEvents.length > 0) {
                        lines.push('• Latest signals: ' + summary.recentEvents
                            .map((event) => `${event.kind === 'positive' ? '➕' : '➖'} ${event.signal} (<t:${Math.floor(event.created_at / 1000)}:R>)`)
                            .join(', '));
                    } else {
                        lines.push('• Latest signals: none on record');
                    }
                    result = lines.join('\n');
                    target = member.displayName;
                } catch (error) {
                    result = `❌ Behavior lookup failed: ${error.message}. No standing was invented — the ledger is unreachable.`;
                }
                break;
            }
            case 'forget_memory': {
                // Self-service by default. Inspecting/deleting ANOTHER user's
                // memories requires the owner/admin gate, mirroring §9 security.
                let targetMember = null;
                let targetUserId = message.author.id;
                let targetName = 'you';
                if (intent.target) {
                    targetMember = findMember(guild, intent.target);
                    if (!targetMember) return '❌ I could not find that member.';
                    if (targetMember.id !== message.author.id) {
                        const failure = await authorize(message, settings, intent, null);
                        if (failure) return failure;
                    }
                    targetUserId = targetMember.id;
                    targetName = targetMember.displayName;
                }
                if (!brain.isMemoryAvailable()) {
                    return '⚠️ Persistent memory is currently unavailable (MongoDB unreachable) — nothing was deleted, and nothing is stored right now.';
                }
                try {
                    const deleted = await brain.deleteAllMemories(guild.id, targetUserId);
                    result = deleted > 0
                        ? `🗑️ Deleted **${deleted}** stored memor${deleted === 1 ? 'y' : 'ies'} for ${targetName}. They are gone from MongoDB for real.`
                        : `ℹ️ ${targetName === 'you' ? 'You have' : `${targetName} has`} no stored memories — nothing was deleted (and I will not claim otherwise).`;
                    target = targetName;
                } catch (error) {
                    result = `❌ Deletion failed: ${error.message}. Whatever was stored is still stored — I did not delete anything.`;
                }
                break;
            }
            case 'timeout_member': {
                const member = findMember(guild, text(intent.target, 'Member'));
                const minutes = Number(intent.durationMinutes);
                if (!member) return '❌ I could not find that member.';
                caseTargetId = member.id;
                if (!Number.isInteger(minutes) || minutes < 1 || minutes > 40320) return '❌ Timeout duration must be between 1 minute and 28 days.';
                const outranked = requesterHierarchyProblem(message, { member });
                if (outranked) return outranked;
                const botHierarchy = botHierarchyProblem(message, member);
                if (botHierarchy) return botHierarchy;
                const reason = intent.reason || 'Requested by server owner through ZiGBoT';
                let punishment = null;
                if (moderationStore?.addTemporaryPunishment) {
                    punishment = await moderationStore.addTemporaryPunishment({
                        guildId: guild.id,
                        userId: member.id,
                        type: 'timeout',
                        expiresAt: Date.now() + minutes * 60 * 1000,
                        actorId: message.author.id,
                        reason
                    });
                }
                try {
                    await member.timeout(minutes * 60 * 1000, reason);
                } catch (error) {
                    if (punishment) {
                        try {
                            await moderationStore.deleteTemporaryPunishment?.(guild.id, punishment.id);
                        } catch (cleanupError) {
                            console.error(`[ZiGBoT MODERATION] Timeout persistence cleanup failed: ${cleanupError?.message || cleanupError}`);
                        }
                    }
                    throw error;
                }
                // Accountability: timeouts count against the member's record too.
                try {
                    await brain.recordBehavior(guild.id, member.id, 'warning', { source: 'timeout_member', note: intent.reason ? String(intent.reason).slice(0, 200) : null });
                } catch (behaviorError) {
                    console.error(`[ZiGBoT BEHAVIOR] Failed to record timeout signal: ${behaviorError.message}`);
                }
                result = `✅ Timed out ${member.displayName} for ${minutes} minutes.`;
                break;
            }
            case 'untimeout_member': {
                const member = findMember(guild, text(intent.target, 'Member'));
                if (!member) return '❌ I could not find that member.';
                caseTargetId = member.id;
                const outranked = requesterHierarchyProblem(message, { member });
                if (outranked) return outranked;
                const botHierarchy = botHierarchyProblem(message, member);
                if (botHierarchy) return botHierarchy;
                await member.timeout(null, intent.reason || 'Timeout removed by ZiGBoT moderator action');
                result = `✅ Removed ${member.displayName}'s timeout.`;
                try {
                    await moderationStore?.cancelTemporaryPunishments?.(guild.id, member.id, 'timeout');
                } catch (error) {
                    console.error(`[ZiGBoT MODERATION] Could not clear timeout expiry record: ${error?.message || error}`);
                    result += ' ⚠️ The Discord timeout was removed, but its expiry record could not be cleared.';
                }
                target = member.displayName;
                break;
            }
            case 'temp_ban_member': {
                if (!settings.guildContext?.config?.temporary_bans_enabled) {
                    return denied(message, settings, intent, 'Temporary bans are disabled for this server. Enable them in the dashboard moderation settings.');
                }
                const member = findMember(guild, text(intent.target, 'Member'));
                const minutes = Number(intent.durationMinutes);
                if (!member) return '❌ I could not find that member.';
                caseTargetId = member.id;
                if (!Number.isInteger(minutes) || minutes < 1 || minutes > 40320) return '❌ Temporary ban duration must be between 1 minute and 28 days.';
                if (!member.bannable) return '❌ I cannot ban that member because of role hierarchy or permissions.';
                const outranked = requesterHierarchyProblem(message, { member });
                if (outranked) return outranked;
                const botHierarchy = botHierarchyProblem(message, member);
                if (botHierarchy) return botHierarchy;
                if (!moderationStore?.addTemporaryPunishment) {
                    return denied(message, settings, intent, 'Persistent temporary punishment storage is unavailable; no ban was applied.');
                }
                const reason = intent.reason || 'Requested temporary ban through ZiGBoT';
                const punishment = await moderationStore.addTemporaryPunishment({
                    guildId: guild.id,
                    userId: member.id,
                    type: 'ban',
                    expiresAt: Date.now() + minutes * 60 * 1000,
                    actorId: message.author.id,
                    reason
                });
                try {
                    await member.ban({ reason });
                } catch (error) {
                    try {
                        await moderationStore.deleteTemporaryPunishment?.(guild.id, punishment.id);
                    } catch (cleanupError) {
                        console.error(`[ZiGBoT MODERATION] Temporary ban persistence cleanup failed: ${cleanupError?.message || cleanupError}`);
                    }
                    throw error;
                }
                result = `✅ Temporarily banned ${member.displayName} for ${minutes} minutes.`;
                target = member.displayName;
                break;
            }
            case 'kick_member': {
                const member = findMember(guild, text(intent.target, 'Member'));
                if (!member) return '❌ I could not find that member.';
                caseTargetId = member.id;
                if (!member.kickable) return '❌ I cannot kick that member because of role hierarchy or permissions.';
                const outranked = requesterHierarchyProblem(message, { member });
                if (outranked) return outranked;
                await member.kick(intent.reason || 'Requested by server owner through ZiGBoT');
                result = `✅ Kicked ${member.displayName}.`;
                break;
            }
            case 'ban_member': {
                const member = findMember(guild, text(intent.target, 'Member'));
                if (!member) return '❌ I could not find that member.';
                caseTargetId = member.id;
                if (!member.bannable) return '❌ I cannot ban that member because of role hierarchy or permissions.';
                const outranked = requesterHierarchyProblem(message, { member });
                if (outranked) return outranked;
                await member.ban({ reason: intent.reason || 'Requested by server owner through ZiGBoT' });
                result = `✅ Banned ${member.displayName}.`;
                break;
            }
            case 'unban_member': {
                const targetId = text(intent.target, 'User ID');
                await guild.members.unban(targetId, intent.reason || 'Requested by server owner through ZiGBoT');
                caseTargetId = targetId;
                result = `✅ Unbanned ${targetId}.`;
                break;
            }
            case 'delete_messages': {
                const count = Number(intent.count);
                if (!Number.isInteger(count) || count < 1 || count > 100) return '❌ Message count must be between 1 and 100.';
                // Delete the N messages BEFORE the command, so the confirmation
                // and result message are never swept up; then remove the command.
                let deleted;
                if (message.id && message.channel.messages?.fetch) {
                    const before = await message.channel.messages.fetch({ before: message.id, limit: count });
                    deleted = await message.channel.bulkDelete(before, true);
                    await message.delete?.().catch(() => {});
                } else {
                    deleted = await message.channel.bulkDelete(count, true);
                }
                result = `✅ Deleted ${deleted.size} message${deleted.size === 1 ? '' : 's'}.`;
                target = `#${message.channel.name}`;
                caseTargetId = message.channel.id;
                break;
            }
            case 'set_slowmode': {
                const channel = findChannel(guild, text(intent.channel || intent.target, 'Channel'));
                const seconds = Number(intent.durationSeconds);
                if (!channel || !channel.isTextBased?.() || !channel.setRateLimitPerUser) return '❌ I could not find a text channel that supports slowmode.';
                if (!Number.isInteger(seconds) || seconds < 0 || seconds > 21600) return '❌ Slowmode must be a whole number from 0 to 21600 seconds.';
                await channel.setRateLimitPerUser(seconds, intent.reason || 'Requested by server owner through ZiGBoT');
                result = seconds === 0 ? `✅ Slowmode disabled in #${channel.name}.` : `✅ Set #${channel.name} slowmode to ${seconds} seconds.`;
                target = `#${channel.name}`;
                caseTargetId = channel.id;
                break;
            }
            case 'lock_channel':
            case 'unlock_channel': {
                const channel = findChannel(guild, text(intent.channel || intent.target, 'Channel'));
                if (!channel || !channel.isTextBased?.() || !channel.permissionOverwrites?.edit || !guild.roles?.everyone) {
                    return '❌ I could not find a text channel that can be locked.';
                }
                const locked = intent.action === 'lock_channel';
                await channel.permissionOverwrites.edit(
                    guild.roles.everyone,
                    { SendMessages: locked ? false : null, SendMessagesInThreads: locked ? false : null },
                    intent.reason || `Requested ${locked ? 'lock' : 'unlock'} through ZiGBoT`
                );
                result = `✅ #${channel.name} ${locked ? 'locked' : 'unlocked'}.`;
                target = `#${channel.name}`;
                caseTargetId = channel.id;
                break;
            }
            case 'set_nickname': {
                const member = findMember(guild, text(intent.target, 'Member'));
                if (!member) return '❌ I could not find that member.';
                caseTargetId = member.id;
                const outranked = requesterHierarchyProblem(message, { member });
                if (outranked) return outranked;
                const botHierarchy = botHierarchyProblem(message, member);
                if (botHierarchy) return botHierarchy;
                const rawNickname = intent.nickname ?? intent.message;
                const nickname = typeof rawNickname === 'string' && rawNickname.trim().toLowerCase() !== 'reset'
                    ? text(rawNickname, 'Nickname', 32)
                    : null;
                await member.setNickname(nickname, intent.reason || 'Requested by server owner through ZiGBoT');
                result = nickname ? `✅ Set ${member.displayName}'s nickname to ${nickname}.` : `✅ Reset ${member.displayName}'s nickname.`;
                target = member.displayName;
                break;
            }
            default:
                return '❌ I could not map that request to a supported tool.';
        }

        if (caseActions.has(intent.action) && moderationStore?.createModerationCase) {
            try {
                await moderationStore.createModerationCase(guild.id, {
                    action: intent.action,
                    target: String(target),
                    targetId: caseTargetId,
                    actorId: message.author.id,
                    reason: typeof intent.reason === 'string' ? intent.reason.slice(0, 500) : null,
                    result: 'SUCCESS',
                    details: intent.action === 'delete_messages' ? { count: Number(intent.count) } : {}
                });
            } catch (error) {
                console.error(`[ZiGBoT MODERATION] Case persistence failed for ${intent.action}: ${error?.message || error}`);
                result += ' ⚠️ The action completed, but its moderation case could not be saved.';
            }
        }
        await auditLog({ message, settings, event: 'ADMIN ACTION', action: intent.action, target, result: 'SUCCESS', details: { reason: intent.reason } });
        return result;
    } catch (error) {
        await auditLog({ message, settings, event: 'ADMIN ACTION', action: intent.action, target, result: 'FAILED', details: { error: error.message } });
        return `❌ I couldn't complete that action: ${error.message}`;
    }
}

// "purge 10", "clear 25 messages", "delete 5 msgs" -> 10 / 25 / 5; else null.
function parsePurgeCommand(text) {
    const match = /^\s*(?:purge|prune|clear|delete)\s+(\d{1,3})(?:\s+(?:messages?|msgs?|chats?))?\s*$/i.exec(String(text || ''));
    if (!match) return null;
    const count = Number(match[1]);
    return count >= 1 && count <= 100 ? count : null;
}

module.exports = { parsePurgeCommand, memberToDescribe, executeTool, adminActions, destructiveActions, actionCatalog, actionAliases, normalizeAction, isAuthorizedActor };
