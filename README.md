# ZiGBoT — Complete Project Documentation

> **Multi-server + web dashboard:** ZiGBoT can now be used in any server, with per-server AI behaviour, role mappings and channels configured from a Next.js dashboard (Vercel) backed by Supabase. See **[MULTI_SERVER.md](MULTI_SERVER.md)** for architecture, security model and deployment steps.

**ZiGBoT** (v1.0.0) is a witty, stress-relieving Discord chat companion and auto-reply bot. It mingles with server members, lightens the mood with dry Gen-Z / Hinglish humor, and offers fun conversation to de-stress. Built on **Node.js** with **discord.js** and LLM integrations (**NVIDIA NIM** / OpenAI-compatible APIs).

- **Personality:** Savage roast mode by default; gentle/wholesome mode for members with specific roles; JARVIS-like respect for the verified server owner.
- **Creator:** Bhavesh Kumar Tiwari (ZiG) — https://aibhaveshportfolio.vercel.app/

---

## 1. Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js (CommonJS), entry: `index.js` → `src/index.js` |
| Discord | `discord.js` v14.27, `@discordjs/voice` v0.19, `@discordjs/opus` (codec), `prism-media`, `ffmpeg-static` |
| AI | `openai` SDK v7.5 pointed at `https://integrate.api.nvidia.com/v1`, default model `openai/gpt-oss-20b` |
| Config | `dotenv` (`.env`), validated in `src/config/settings.js` |
| Persistence | `mongodb` (official Node.js driver) via MongoDB Atlas — warns survive restarts; all collections in `src/db/brain.js` |
| Tests | Node's built-in `node:test` runner (`npm test`), syntax checks via `npm run check` |

---

## 2. File Structure

```
index.js                      # 1-line launcher → src/index.js
src/
  index.js                    # Discord client, MessageCreate + InteractionCreate handlers,
                              #   intent dispatch (runIntent), all-channel memory capture, voice transcript handling
  slash.js                    # Slash commands (/play /kick /ban /help): definitions,
                              #   registration, interaction → intent conversion
  config/settings.js          # Env parsing/validation, role name defaults, GUILD_CONFIG parsing
  ai/
    client.js                 # OpenAI client, savage/gentle system prompts, creator FAQ,
                              #   intent classifier (JSON schema), crisis gate, moderation filter
    memory.js                 # Per-channel sliding conversation memory (8 msgs / 15 min TTL,
                              #   sweeps inactive channels)
    rateLimiter.js            # Per-user sliding-window AI quota limiter
    triggerDetector.js        # Stress/fun keyword regexes (English + Hinglish) + cooldown tracker
    roleDetector.js           # Role normalization (Unicode-safe), gentle/gender/non-gentle detection
  routing/
    voiceRoute.js             # Deterministic voice-transcript → intent routing;
                              #   destructive/admin actions blocked from voice
  security/
    authorization.js          # Owner checks (config ID must match actual guild owner), bot permission checks
    confirmation.js           # Destructive-action Confirm/Cancel buttons (45s expiry, audited)
    ownerCommands.js          # Owner-only roast targeting and private member-memory lookup
  logging/auditLog.js         # Console + optional LOG_CHANNEL_ID audit entries
  tools/router.js             # ~30 admin/info/voice/music/warn intents with auth gates,
                              #   action catalog (permissions + descriptions), destructive set
  db/
    brain.js                  # MongoDB Atlas connection (native driver), users/warnings
                              #   collections, async warn store and 30-day memory (all queries live here)
  voice/
    voiceManager.js           # Join/leave voice, permission checks, reconnect retry logic
    localSpeech.js            # External STT/TTS executables ({input}/{output}/{text} templates)
    voiceConversation.js      # Opus capture → WAV → STT → transcript callback; TTS playback
  music/player.js             # Per-guild queue, HTTPS-only sources, ffmpeg → PCM playback, volume/loop
test/                         # music, authorization, autoReply, router, p3 suites (node --test)
```

---

## 3. Features

### 💬 Funny & Stress-Relief Auto-Reply
- **Direct Mentions & Message Replies**: Responds when pinged (`@ZiGBoT`) or when a user directly replies to one of ZiGBoT's messages.
- **Dedicated Chat Channels**: Auto-replies to all messages in channels configured in `CHAT_CHANNEL_IDS`.
- **Stress & Mingle Triggers**: Detects *stressed*, *exhausted*, *burnt out*, *deadlines*, or requests for *jokes/roasts/cheering up* — in English and Hinglish.
- **Anti-Spam Rate Limiting**: Per-channel **and** per-user cooldowns (`COOLDOWN_SECONDS`, default 15s) for keyword triggers, **plus** a separate per-user AI quota limiter (8 req/min by default) on every LLM call.
- **Sliding Multi-Turn Memory**: Keeps the last 8 messages per channel for 15 minutes; inactive channels are swept so nothing leaks.

### 🎭 Role-Based Personas
- **Savage mode** (default): dark humor, Gen-Z slang, English-Hinglish mix, Samay Raina-style roasts.
- **Gentle mode**: warm, wholesome, gender-neutral by default — for members with gentle roles (`she/her`, `gentleman`, `king`, `soft boy`, `queen`, … including fullwidth Unicode variants like `ｓｈｅ ﹒ ｈｅｒ`).
- **Owner mode**: verified server owner gets a respectful "Sir"/JARVIS tone — unless they hold the `Users.heer` role, which forces roast mode.
- **Gender pronouns** are only used when a member holds explicit `he/him` or `she/her` roles.
- **Creator FAQ**: "Who created you? / Why did ZiG make you? / How was this bot built?" get a short, casual answer in the server's language and the member's tone (several variations, no AI call; a custom persona answers in its own voice), with the creator's portfolio link.

### 🛡️ Security & Administration
- Text **and slash** entry points into the same permission-gated tool router.
- Owner-authorized tools for role/channel management and moderation; per-guild owner/admin-role support.
- Bot permission and role-hierarchy checks before every admin action.
- Interactive Confirm/Cancel buttons for every destructive action (45s expiry).
- Audit logging to console and optional `LOG_CHANNEL_ID`.
- Crisis-language override with helpline resources; post-generation moderation on every LLM reply.

### 🔊 Voice & Music
- Optional push-to-talk voice capture with local Whisper/Piper STT/TTS executables.
- Voice commands route deterministically; destructive/admin phrasing is redirected to text channels.
- Automatic voice reconnect with capped exponential backoff.
- HTTPS-only direct-audio music queue with playback controls, volume, and loop.

---

## 4. Message Flow (`src/index.js`)

1. **Intents:** Guilds, GuildMembers, GuildMessages, MessageContent, GuildVoiceStates.
2. Ignores bots. Determines reply eligibility:
   - Direct mention `@ZiGBoT` (with/without `!`)
   - Reply to one of ZiGBoT's messages (fetched via `message.reference`)
   - Message in a configured `CHAT_CHANNEL_IDS` channel
   - `RESPOND_TO_ALL_MESSAGES=true`
   - Keyword trigger (`AUTO_REPLY_KEYWORDS=true`) — stress or fun regex match, gated by cooldowns
3. **Persona selection:**
   - Owner (verified: author ID **and** `guild.ownerId` match `SERVER_OWNER_ID`) → respectful tone, unless `Users.heer` role → roast mode.
   - Non-owner with gentle roles → gentle mode. Everyone else → savage mode.
4. **Bare mention** (no text): canned greeting per persona.
5. **Owner roast command:** owner says "roast him/her/them" + mentions a user → targeted savage roast of that user only.
6. **Crisis gate:** self-harm/crisis language overrides everything → sincere support with helplines (see §5).
7. **Intent classification** (temperature-0 LLM call) → tool action or `chat`.
8. **Dispatch** via `runIntent()` (see §5) → confirmation UI, tool execution, or fall-through.
9. **Chat path:** typing indicator → `ai.reply()` (system prompt + channel history) → moderation check → reply → stored in memory.
10. On AI failure: diagnostics logged, bot replies **"I am dead"**; on rate limit: friendly retry message.

---

## 5. Intent Routing & Safety Pipeline

Every eligible message (and every voice transcript) flows through this pipeline:

1. **Crisis gate** (`isCrisisMessage`): broad English + Hinglish self-harm/crisis patterns override everything — no tool routing, no persona, immediate sincere support with helpline numbers (Tele-MANAS 14416, Kiran 1800-599-0019, US 988). Deliberately tuned so hyperbole ("this deadline is killing me", "I'm dead laughing") stays roast while "I want to die", "marna chahta hun", "kill myself" can never reach the savage persona — and can't be bypassed by phrasing.
2. **Intent classification** (`classifyIntent`): temperature-0 LLM call with a strict JSON schema (`{"action", "target", "role", "channel", "message", "count", "durationMinutes", "volume", "reason"}`) returns `"chat"` (→ persona reply path) or a tool action. Output is never trusted — every field is re-validated/length-limited by the router's `text()` helpers. Aliases ("kick" → `kick_member`, "pause" → `pause_music` …) are canonicalized in `normalizeAction()`.
3. **Dispatch rules** (`runIntent`):

| Intent type | Path |
|---|---|
| `chat` | Persona/LLM reply path (savage/gentle/owner), unchanged |
| `bot_help` | Generated live from the action catalog — cannot drift from what the bot supports |
| Destructive (`delete_role`, `remove_role`, `delete_channel`, `timeout_member`, `kick_member`, `ban_member`, `unban_member`, `delete_messages`, `warn_member`) | `requestConfirmation()` Confirm/Cancel buttons first; only the original requester (who must be an authorized actor) can click Confirm |
| Other admin (`send_message`, role/channel create, `add_role`, voice listening …) | Authorization (strict owner → per-guild owner → admin role) + bot permission check, then `executeTool()` |
| Info/voice/music/warn-list | `executeTool()` directly, no owner gate |

4. **Post-generation moderation** (`moderateReplyText`): every LLM reply is checked before sending — slurs (including leetspeak), protected-class violence, threats, and self-harm encouragement are blocked locally and replaced with a deflection. Prompt text alone is never the safety boundary.
5. **AI rate limiting:** classification and persona replies both count against a per-user sliding-window quota (`AI_RATE_LIMIT_MAX` per `AI_RATE_LIMIT_WINDOW_SECONDS`, default 8/60s), independent of the chat cooldowns.

**Voice transcripts** (`src/routing/voiceRoute.js`) use deterministic keyword routing (no LLM call, nothing leaves the machine beyond the local STT executable). Only playback/info actions are allowed from voice; anything matching admin/destructive phrasing (kick/ban/timeout/delete/role/channel …) is blocked with a redirect: *"That command only works in a text channel, where I can check permissions and confirm anything destructive."*

**Stream safety:** all raw streams (`opusStream`, opus `decoder`, fetched audio stream, ffmpeg stdin/stdout/process) have `error` listeners — an unhandled stream error can no longer crash the process. `@discordjs/opus` is a declared dependency so opus decoding resolves cleanly with `npm install`.

---

## 6. AI Layer (`src/ai/client.js`)

- Two long system prompts:
  - **Savage** — dark humor, Gen-Z slang (English + Hinglish), roast guidelines, strict guardrails (no hate speech, no protected-class attacks, no threats/doxxing/harassment; genuine mental-health crisis → sincere caring support).
  - **Gentle** — wholesome, uplifting, gender-neutral by default, warm emojis (✨ 🌸 💖 👑 🤝).
- `getSystemPrompt()` composes tone + gender pronoun instruction + owner instruction.
- Sampling: `temperature: 1`, `top_p: 1`, `max_tokens: 4096`, non-streaming.
- `cleanOutput()` strips `ZiGBoT:` prefixes and echoed user quotes; `moderateReplyText()` then enforces guardrails locally (see §5).

---

## 7. Memory & Triggers

- **ConversationMemory** (`src/ai/memory.js`): Map keyed by channel ID; keeps the last 8 messages within 15 minutes; user messages prefixed `[DisplayName]:`. A `sweep()` runs on every add/read, evicting expired messages **and deleting channels that go fully inactive** — no unbounded growth.
- **TriggerTracker** (`src/ai/triggerDetector.js`): two cooldown maps (channel, user) so the bot never floods; resettable for tests.
- **RateLimiter** (`src/ai/rateLimiter.js`): per-user sliding-window quota protecting the NVIDIA API; users are tracked independently and recover automatically as the window slides.
- **Keyword lists:** stress (English + Hinglish: "tension mat le", "dimag kharab", "thak gaya", "exams aa gaye"…) and fun ("roast me", "joke sunao", "kya scene hai", "bore ho raha"…).

---

## 8. Security Model

- **Authorization layers** (`src/security/authorization.js` + `isAuthorizedActor()` in the router):
  1. **Strict owner (original guarantee, untouched):** `SERVER_OWNER_ID` must equal both the message author's ID and the actual `guild.ownerId`. This remains the single-server fallback.
  2. **Per-guild owners** (`GUILD_CONFIG`): configured owner ID for that specific guild only — power never crosses guilds.
  3. **Per-guild admin roles** (`GUILD_CONFIG.adminRoleNames`): case-insensitive role-name match, scoped to the configuring guild.
  - `botPermission()` always checks the bot's own Discord permissions before any admin action.
- **Confirmation** (`src/security/confirmation.js`): every destructive action gets interactive Confirm/Cancel buttons; the clicker must be the **original requester AND an authorized actor** (strict owner, per-guild owner, or configured admin role); 45s expiry; pending/cancelled/expired states all audited.
- **Audit log** (`src/logging/auditLog.js`): every security decision/action — success, failure, or denial — logged to console + optional log channel.
- **Role hierarchy:** the bot never manages a role at or above its own highest role, never touches managed roles, and never kicks/bans a member discord.js reports as not `kickable`/`bannable`.
- **Compliance:** music accepts only direct `https://` URLs — no scraping, search, or DRM-bypass logic, by design.
- **Secrets:** `DISCORD_TOKEN`, `NVIDIA_API_KEY`, and raw voice transcripts are never logged or printed (`STORE_TRANSCRIPTS=false` by default).

---

## 9. Tools Router (`src/tools/router.js`)

The action catalog is the single source of truth (action → required permission + description); `bot_help` and the classifier schema are generated from it, so help output can't drift.

| Category | Intents |
|---|---|
| Info | `get_server_info`, `get_member_info`, `get_channel_info` |
| Admin (auth-gated) | `send_message`, `create_role`, `delete_role`*, `add_role`, `remove_role`*, `create_channel`, `delete_channel`*, `rename_channel`, `timeout_member`*, `kick_member`*, `ban_member`*, `unban_member`*, `delete_messages`* (1–100), `warn_member`* |
| Moderation (open) | `list_warnings` |
| Memory | `memory_status` (owner/admin diagnostics), `forget_memory` (own memories; admin-gated for others) |
| Accountability | `behavior_status` (owner/admin: a member's behavior record and standing, live from the ledger) |
| Voice | `join_voice`, `leave_voice`, `voice_status`, `start_voice_listening`, `stop_voice_listening` |
| Music | `play` (direct HTTPS URL), `pause_music`, `resume_music`, `skip_music`, `stop_music`, `queue_music`, `now_playing`, `volume_music` (0–100), `loop_music` |
| Meta | `bot_help` (live-generated) |

\* = destructive → requires the Confirm/Cancel flow before execution.

> ✅ **The router is fully wired:** every message is classified into a tool intent and dispatched through `executeTool()` — admin, info, voice, music, and warn commands are live, from text, slash, and voice entry points.

---

## 10. Slash Commands (`src/slash.js`)

Second entry point into the exact same router/authorization/confirmation path as text commands — `/play`, `/kick`, `/ban`, `/help`.

- Registered on startup: per-guild when `SLASH_COMMAND_GUILD_IDS` is set (instant), otherwise globally (may take up to an hour to propagate).
- `/kick` and `/ban` carry Discord's `DefaultMemberPermissions` (hidden from members without Kick/Ban Members) **and** still require the Confirm/Cancel flow before executing.
- `/help` renders from the live action catalog.
- Interactions are converted to the same validated intent shape; all field validation happens inside `executeTool`, never in the converter.

---

## 11. Voice & Music

### Voice Pipeline (`src/voice/`)
1. Speaking-start event → opus stream capture (ends 1s after silence).
2. Decoded via `prism-media` + `@discordjs/opus` → max 15s PCM buffer.
3. WAV written to a temp dir → external **STT** command (e.g., Whisper) → transcript callback.
4. Temp files always deleted after processing.
5. Transcripts route through the deterministic voice router (§5) — destructive/admin actions are blocked from voice and redirected to a text channel.
6. **TTS:** external command (e.g., Piper) writes a WAV, played through an audio player, cleaned up on idle.

### Reconnect Handling (`src/voice/voiceManager.js`)
Transient disconnects (channel moves, regional blips) no longer kill playback silently: up to 3 reconnect attempts with capped exponential backoff (2s → 15s), using discord.js's recommended signal-wait race. Destroyed connections are never resurrected; if reconnect finally fails, the connection and music queue are cleaned up and the failure is logged.

### Music Player (`src/music/player.js`)
- Per-guild state (queue, current track, volume, loop).
- HTTPS-only URL validation (any other protocol rejected).
- Streams through `ffmpeg` into raw s16le 48kHz stereo with inline volume; all ffmpeg/stream pipes have error listeners.
- Track end (Idle) → auto-advance; loop toggle replays the current track; queue cleared on voice leave.

---

## 12. Warn System & Persistence (`src/db/`)

- **MongoDB Atlas via the official `mongodb` Node.js driver** (no ODM), connected at startup from `MONGODB_URI`; database `zigbot` with `users`, `warnings`, `counters`, `memories`, and `behaviors` collections.
- **All queries live in `src/db/brain.js`** — unique index on `users.userId`, compound index on `warnings (guildId, userId, created_at)`, index on `memories (guildId, userId, created_at desc)` and `behaviors (guildId, userId, created_at desc)`; warning/memory ids come from an atomic counter, mirroring the old SQLite AUTOINCREMENT.
- **`warn_member`** (destructive → confirmation flow) records who warned, the reason, and when; **`list_warnings`** shows a member's warnings with timestamps. Every warning AND timeout also lands in the behavior ledger as a negative accountability signal.
- Warns survive restarts. The DB is required at startup: if `connectBrain()` fails, the bot logs a clear error and exits instead of running in a broken state.
- **Persistent long-term memory** (`memories` collection): every guild message delivered to the bot is checked automatically, including messages in channels where it does not reply. Only durable facts, preferences, and notable events are saved; ordinary chat and crisis messages are skipped, and passwords/API keys/tokens are refused outright. All entries expire after 30 days (MongoDB TTL plus read-time filtering and startup cleanup), including topic-tagged events. The verified server owner can ask “what do you know about” and mention a member to receive that member's stored summary privately by DM. Users can ask what ZiGBoT remembers about themselves and delete their own memories with `forget_memory` (admins may target other members).
- Everything else (conversation memory, music queues) intentionally stays in-process.

---

## 13. Configuration Reference (`.env.example`)

### Required
| Variable | Description |
|---|---|
| `DISCORD_TOKEN` | Discord bot token from the Developer Portal |
| `NVIDIA_API_KEY` | NVIDIA NIM API key used for chat, voice transcription, AI replies in voice, and summaries |
| `MONGODB_URI` | MongoDB Atlas connection string (free M0 tier at cloud.mongodb.com) — the process exits at startup without it |

### Behavior
| Variable | Default | Description |
|---|---|---|
| `SERVER_OWNER_ID` | — | Discord user ID of the server owner (ZiG: `1296202178263912448`). Single-server fallback; still requires matching `guild.ownerId`. |
| `SERVER_OWNER_ROLE_NAME` | `꧁༺ ZiG ༻꧂` | Display name of the owner's role (informational) |
| `GUILD_CONFIG` | — | Per-guild owners/admins (multi-server). JSON: `{"<guildId>": {"ownerId": "...", "adminRoleNames": ["..."]}}` |
| `AI_MODEL` | `openai/gpt-oss-20b` | NVIDIA NIM model used for chat completions and AI summaries |
| `LOG_CHANNEL_ID` | — | Channel that receives audit log entries |
| `RESPOND_TO_ALL_MESSAGES` | `false` | Reply to every message in every server |
| `CHAT_CHANNEL_IDS` | — | Comma-separated channel IDs for always-on chat |
| `AUTO_REPLY_KEYWORDS` | `false` | Enable stress/fun keyword triggers |
| `COOLDOWN_SECONDS` | `15` | Anti-spam cooldown per channel and per user (keyword triggers) |
| `REPLY_TYPING_WPM_MIN` | `80` | Minimum simulated typing speed for a reply |
| `REPLY_TYPING_WPM_MAX` | `140` | Maximum simulated typing speed for a reply |
| `REPLY_TYPING_DELAY_MIN_MS` | `250` | Fastest reply delay floor |
| `REPLY_TYPING_DELAY_MAX_MS` | `2200` | Slowest reply delay ceiling |
| `REPLY_MULTI_MESSAGE_BASE_GAP_MS` | `350` | Gap between split multi-part replies |
| `REPLY_MULTI_MESSAGE_JITTER_MS` | `200` | Extra jitter added to multi-part gaps |
| `REPLY_MULTI_MESSAGE_SPLIT_CHANCE` | `0.12` | Chance a long reply is split into multiple messages |
| `AI_RATE_LIMIT_MAX` | `8` | Max AI calls per user per window (classification + replies) |
| `AI_RATE_LIMIT_WINDOW_SECONDS` | `60` | Sliding window for the AI rate limit |
| `SLASH_COMMAND_GUILD_IDS` | — | Comma-separated guild IDs for instant guild-only slash registration; empty = global |
| `MONGODB_URI` | — | MongoDB Atlas connection string for the warn system (free M0 tier at cloud.mongodb.com) |
| `HUMOR_STYLE` | `witty_stress_relief` | Personality preset |

### Roles
| Variable | Description |
|---|---|
| `GENTLE_ROLE_NAMES` | Roles that receive gentle, wholesome treatment |
| `FEMALE_ROLE_NAMES` | Roles that map to she/her pronouns |
| `MALE_ROLE_NAMES` | Roles that map to he/him pronouns |
| `FEMALE_ROLE_IDS` | Discord role IDs that map to she/her pronouns |
| `MALE_ROLE_IDS` | Discord role IDs that map to he/him pronouns |
| `NON_GENTLE_ROLE_NAMES` | Roles (e.g., `Users.heer`) that force savage mode even for the owner |

### Voice
| Variable | Default | Description |
|---|---|---|
| `VOICE_MODE` | `push-to-talk` | Voice mode |
| `STORE_TRANSCRIPTS` | `false` | Persist voice transcripts (temp files deleted by default) |
| `NVIDIA_SPEECH` | `true` | Use NVIDIA hosted ASR and TTS fallback (no local binaries — Render-friendly). `false` restores local STT/TTS fallback |
| `NVIDIA_ASR_FUNCTION_ID` | multilingual Parakeet | Override the hosted Riva ASR model function-id |
| `NVIDIA_TTS_ENDPOINT` | Magpie multilingual | Override the hosted Magpie TTS base URL |
| `NVIDIA_TTS_LANGUAGE` | `en-US` | TTS language (use `hi-IN` for Hindi) |
| `NVIDIA_TTS_VOICE` | `Magpie-Multilingual.EN-US.Aria` | TTS voice name (list via the endpoint's `list_voices`) |
| `SARVAM_API_KEY` | — | Optional Sarvam TTS key; Sarvam speaks NVIDIA-generated replies when configured |
| `SARVAM_VOICE` / `SARVAM_MODEL` / `SARVAM_PACE` | `shubh` / `bulbul:v3` / provider default | Optional Sarvam voice output settings |
| `STT_COMMAND` / `STT_ARGS` | — | Legacy local STT executable + JSON arg template (`{input}`, `{output}`) — only used when `NVIDIA_SPEECH=false` or as fallback |
| `TTS_COMMAND` / `TTS_ARGS` | — | Legacy local TTS executable + JSON arg template (`{text}`, `{output}`) — only used when `NVIDIA_SPEECH=false` or as fallback |
| `STT_TIMEOUT_MS` / `TTS_TIMEOUT_MS` | `60000` | Executable timeouts (legacy local path) |

---

## 14. Tests (6 suites, 130 tests)

| Suite | Covers |
|---|---|
| `test/music.test.js` | HTTPS-only source validation, volume bounds (0–100) |
| `test/authorization.test.js` | Owner checks, guild-owner match requirement, roast-target gating |
| `test/autoReply.test.js` | Creator-question regexes, prompt contents, `Users.heer` override, gender-neutrality rules, stress/fun/neutral triggers, cooldowns, memory window **+ sweep**, Unicode role detection, settings parsing, **crisis-gate cases (incl. hyperbole false-positive guards)**, **moderation blocks & banter pass-through** |
| `test/router.test.js` | **Non-owner admin denial, destructive-set completeness, catalog/permission consistency, info/music/help without owner auth, alias canonicalization, role-hierarchy block, voice blocks destructive actions, voice allows playback/info** |
| `test/memory.test.js` | **Memory store CRUD + indexes, credential refusal, capability truth-telling (connected/unconnected/failing), simulated restart persistence, memory-question detection & truthful answers, selective save heuristics, owner-gated `memory_status`, `forget_memory` auth + honest zero-delete reporting** |
| `test/behavior.test.js` | **Behavior ledger CRUD + indexes, sliding-window scoring (+1/−2, 30-day window), tier boundaries, conservative signal detection (banter never punished), structural spam tracker, reputation grounding blocks, truthful reputation answers, owner-gated `behavior_status`, automatic `warning` signal on warns** |
| `test/p3.test.js` | **Rate-limiter window & per-user independence, Mongo warn store (add/count/list, indexes, default profile shape, unconnected guard) via fake client, strict-fallback unchanged, per-guild owner scoping, admin-role matching/scoping, warn routing, slash intent conversion** |

Run everything:
```bash
npm test         # all suites
npm run check    # syntax-check every source file
```

---

## 15. Getting Started

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Configure your credentials in `.env` (see §13). At minimum:
   - `DISCORD_TOKEN` — from the Discord Developer Portal.
   - `NVIDIA_API_KEY` — for NVIDIA NIM inference.
3. Start the bot:
   ```bash
   npm start
   ```

Quick sanity checks after inviting the bot:
- `@ZiGBoT help` (or `/help`) — lists every live action, generated from the catalog.
- `@ZiGBoT kick @someone` as the owner — should produce a Confirm/Cancel prompt, not an instant kick.
- Same command as a non-owner — should be denied and audited.

### YouTube Live Chat (optional)

ZiGBoT can watch a YouTube live stream's chat, greet viewers, and support owner-only moderation commands.
This feature is entirely opt-in and never blocks the Discord bot: any missing
`YOUTUBE_*` variable or a failing YouTube API call leaves everything else working.

**One-time Google Cloud setup**
1. Create a Google Cloud project at https://console.cloud.google.com.
2. Enable the **YouTube Data API v3** (APIs & Services → Library).
3. Configure the **OAuth consent screen** — External; add the Google account(s)
   that will consent as test users.
4. Create an **OAuth client ID** of type *Web application* with redirect URI
   `http://127.0.0.1:5455/oauth-callback` (matches `scripts/youtube-auth.js`).
5. `cp .env.example .env` and set `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET`.

**One-time OAuth run (on your local machine, never the server)**
```bash
node scripts/youtube-auth.js
```
A browser opens, you consent to the `youtube.force-ssl` scope, and the script
prints ONLY the refresh token — paste it into `.env` as `YOUTUBE_REFRESH_TOKEN`.
The client id/secret are never printed or logged.

**Which account consents?** Use the **separate bot channel's** account
(recommended in this project's design). That way replies are posted from the
bot channel. Two consequences:
- the bot channel must be promoted to a **live-chat moderator** of the owner's
  stream (owner clicks the chat participant list → add moderator), otherwise
  moderation actions in later phases are rejected with 403;
- because the token is NOT the stream owner's, live detection cannot use
  `liveBroadcasts.list(mine=true)`. The implemented detector instead polls the
  owner's **uploads playlist** (`playlistItems.list` + `videos.list`, 2 units
  per poll) and finds the item whose `liveBroadcastContent == "live"`.

**7-day refresh-token expiry warning:** while the OAuth consent screen is in
**Testing** status, refresh tokens expire after 7 days. When that happens the
bot logs `auth failure (refresh token expired?)` and pauses YouTube until you
re-run `scripts/youtube-auth.js`. Publish the consent screen to
**In production** to stop the expiry.

**Runtime options** (all in `.env.example`, all optional):
- `YOUTUBE_OWNER_HANDLE` — whose channel to detect (default `@YourBoyZiG`).
- `YOUTUBE_OWNER_CHANNEL_ID` — hard override for the channel id.
- `YOUTUBE_AUTO_DETECT=true|false` (default on) with
  `YOUTUBE_DETECT_INTERVAL_MS` (default 3 minutes) and
  `YOUTUBE_ACTIVE_HOURS=HH-HH` (server-local, wrapping windows like `22-4` allowed).
- `YOUTUBE_QUOTA_BUDGET` — daily safety cap in units (default 10000).

**Owner Discord commands**
- `/watch <videoId>` — force the bot to watch a specific stream's chat.
- `/unwatch` — stop.
- `/ytstatus` — is YouTube enabled? which video? how much quota used today?
- `/ytgreet on|off` — owner-only runtime switch for Phase 2 greetings and direct mentions.
- `/ytroast on|off|status` — owner-only roast-mode control and stream counters.

**Phase 2 greeting replies:** `YOUTUBE_GREETINGS=true` (default) enables short greeting and direct-mention replies. Greetings are limited to one per viewer per stream; mentions have a 60-second per-viewer cooldown. Replies are queued at least 5 seconds apart, capped at 60 per stream by default, and stop when daily quota reaches the 2,500-unit reserve. `YOUTUBE_ENGAGEMENT_PROMPTS=false` keeps the older unsolicited YouTube-chat prompts disabled; set it to `true` to restore them. The bot ignores its own/owner/moderator messages, configured channel IDs, common chat bots, old backlog, and commands.

**Phase 3 YouTube moderation:** `YOUTUBE_MODERATION=true` (default) enables owner-only live-chat commands using `YOUTUBE_COMMAND_PREFIX` (default `!`). Every command requires both the resolved stream-owner channel ID and YouTube's `isChatOwner` flag. Supported commands are `!timeout <target> [minutes] [reason]` (default 5 minutes), `!ban <target> [reason]` (requires `!confirm` or `!cancel` within 30 seconds), `!unban <target>` (only removes bans created by this bot), and `!delete <target> [count]` (up to 10 cached messages from the last 30 minutes). Names must resolve to one recent chatter; exact `UC...` channel IDs can be used when names are ambiguous. Moderation stops at the configurable 400-unit quota reserve and 25 actions per stream by default, and ban/timeout requests have a 2-second cooldown. Attempts and results are written to `LOG_CHANNEL_ID`. `/ytmod on|off` controls moderation at runtime, while `/ytstatus` reports its state and action count.

**Phase 4 YouTube roast mode:** `YOUTUBE_ROAST=true` (default) permits owner-only roast commands; automatic roast mode still starts **off for every stream**. With mode enabled using `!roastmode on` or `/ytroast on`, a viewer's first eligible greeting gets a short roast instead of a friendly greeting; `/ytroast off|status` controls or reports it. The owner can also use `!roast <target>` for one roast, `!noroast <target>` to protect a viewer, and `!yesroast <target>` to remove that protection. Targets use recent chat names or quoted names; ambiguous matches are refused. The owner, bot, moderators, and paying members (unless `YOUTUBE_ROAST_MEMBERS=true`) are protected. A viewer's latest cached message is checked for crisis language before any AI call; matching viewers are skipped. AI sees only the display name as untrusted data. Generated text passes the existing AI output guardrail plus a strict one-line, 200-character, no-link, no-hashtag, no-mention filter. Filtered or failed greeting roasts use the normal friendly greeting; rejected command roasts are not posted. The per-stream off-limits list is best-effort stored in MongoDB `ytNoRoast` with a 24-hour TTL.

Each roast uses one NVIDIA request and one 20-unit YouTube chat insert. The existing sender queue keeps its 5-second global spacing; roast generation is limited to one per 10 seconds, 25 successful roasts per stream, and one per viewer every 2 minutes. The existing greeting quota reserve applies before a roast is generated/sent. YouTube gets a separate small AI bucket of 2 requests per minute, and each request times out after 8 seconds. All limits are configurable with `YOUTUBE_MAX_ROASTS_PER_STREAM`, `YOUTUBE_ROAST_INTERVAL_MS`, `YOUTUBE_ROAST_VIEWER_COOLDOWN_MS`, `YOUTUBE_ROAST_AI_RATE_LIMIT_MAX`, `YOUTUBE_ROAST_AI_RATE_LIMIT_WINDOW_MS`, and `YOUTUBE_ROAST_AI_TIMEOUT_MS`. `YOUTUBE_ROAST_MEMBERS` defaults to false. Roast attempts are audited to `LOG_CHANNEL_ID`; generated text appears only as a preview capped at 60 characters. `/ytstatus` includes roast mode, successful roasts, and AI calls for the current stream.

The YouTube bot channel must be a **live-chat moderator** of the stream to timeout/ban viewers or delete messages. Add it through the chat participant list → ⋮ → Add moderator. A 403 pauses moderation for the stream; `/ytmod on` retries after moderator access has been fixed.

**Quota math** (live chat via `liveChatMessages.list`, 5 units per poll at the
API's own `pollingIntervalMillis` pacing ~5s→10s+): roughly 1,800–3,600
units/hour of active stream, or ~4,000–9,000 units per 2–3 hour stream —
about one stream per day within the default 10,000. Detection adds ~40
units/hour of polling. The bot also posts an initial chat welcome asking viewers
to like, subscribe, and join the conversation, then rotates a prompt every 15
minutes (20 quota units per message). It replies to mild jokes aimed at the
streamer/bot with a playful comeback, and gives viewers who use detected
English or Hindi/Hinglish profanity a 5-minute timeout (200 quota units per
timeout). The bot account must be a live-chat moderator for timeouts to work.
When the quota budget runs out, the bot logs it,
pauses every YouTube call until midnight Pacific, and keeps the Discord bot
running normally.

Manual step for the channel owner (not automatable): add the bot channel as a
live-chat moderator of https://www.youtube.com/@YourBoyZiG during a live
stream, via the chat's participant list → ⋮ → Add moderator. Moderation
commands require this permission.

---

## 16. Design Notes & Limitations

- **Multi-server:** per-guild owners/admins via `GUILD_CONFIG`; conversation memory, music queues, and voice sessions are per-guild.
- **Persistence scope:** warnings and selective 30-day personal memories are persisted in MongoDB Atlas (required at startup). Short-term conversation memory and music queues intentionally stay in-process and reset on restart. Automatic memory capture depends on Discord delivering guild messages to the bot; grant it View Channel access in each channel to monitor, and enable the privileged Message Content intent in the Discord Developer Portal.
- **Voice listening** uses NVIDIA hosted speech recognition by default (`NVIDIA_SPEECH=true`): Discord audio is downsampled in pure JS (no ffmpeg) and sent to the hosted Riva ASR endpoint. NVIDIA NIM generates the AI response; if `SARVAM_API_KEY` is configured, Sarvam converts that response to speech, with NVIDIA Magpie TTS as the fallback. Without Sarvam, NVIDIA TTS speaks replies directly. Set `NVIDIA_SPEECH=false` to use the configured local speech commands instead.
- **Slash-command global registration** (when `SLASH_COMMAND_GUILD_IDS` is empty) can take up to an hour to propagate on Discord's side; guild-scoped registration is instant.
- **Compliance stance:** playback is restricted to direct HTTPS sources — no YouTube/Spotify scraping, search, or DRM bypass, by explicit design.
- **Safety in depth:** crisis gate → intent classification → authorization → confirmation → execution → audit → post-generation moderation. Prompts are never the only safety boundary.
- **Behavior accountability:** positive/negative signals (conservative detection + structural spam + admin warnings/timeouts) feed a 30-day sliding-window ledger (+1/−2). The AI's treatment adapts to the derived standing (valued/respected/neutral/rocky/hostile) via prompt ground truth — sharper for rocky/hostile members, warmer for valued ones, with every guardrail intact. "What's my reputation?" is answered from the real record.

---

## 17. Keep the Render bot awake (GitHub Actions keep-alive)

Render sleeps a free web service after 15 minutes with no HTTP traffic. The bot answers on its health server (`src/health.js`):

- `GET /` → `200` plain text `ZiGBoT is alive` (unchanged).
- `GET /health` → `200` JSON `{"success":true,"service":"ZigBot","status":"healthy","timestamp":"<ISO date>","uptime":<seconds>}`. No database work, no internal data. The keep-alive uses this path.
- `GET /healthz` → JSON readiness report (200 ready, 503 not), unchanged.

The workflow `.github/workflows/render-keepalive.yml` sends one `GET` request to the health URL every 14 minutes. It also runs on demand (`workflow_dispatch`). It uses no external cron service and no third-party actions.

### 1. Add the repository secret

1. Open the GitHub repository → **Settings** → **Secrets and variables** → **Actions**.
2. Click **New repository secret**.
3. Name: `RENDER_HEALTH_URL`.
4. Value: `https://zigbot-7nzk.onrender.com/health`.
5. Click **Add secret**. The value is masked in workflow logs.

If the secret is missing, the workflow stops with a clear error message.

### 2. Find the Render health endpoint URL

1. Open the Render dashboard → your bot service (a **Web Service**, not a background worker).
2. Copy the URL at the top of the service page, for example `https://zigbot-bot.onrender.com`.
3. Add `/health` at the end. Open it in a browser: you should see `{"success":true,"service":"ZigBot","status":"healthy","timestamp":"...","uptime":123}`.

The URL is not stored in the repo, so the secret is the only place it lives.

### 3. Enable GitHub Actions

1. Open the repository → **Actions** tab.
2. If GitHub asks, click **I understand my workflows, go ahead and enable them**.
3. Open **Render keep-alive** in the left list. Scheduled runs start on the next 14-minute boundary.

### 4. Run the workflow manually

1. Open **Actions** → **Render keep-alive**.
2. Click **Run workflow** → **Run workflow**.
3. Open the new run and the `Ping Render health endpoint` job. The log shows each attempt, the HTTP status and the response body head.

### 5. Troubleshoot a failed health check

- **"Repository secret RENDER_HEALTH_URL is not set"** → add the secret from step 1. Check the name for typos.
- **HTTP 404** → the URL path is wrong. Use the exact service URL plus `/health`.
- **HTTP 502 / 503 / 504, or timeout** → the service is waking up or crashed. Open the Render dashboard → **Logs** and check the last deploy and the bot log.
- **curl exit 6 / 7** → the host is wrong or DNS failed. Copy the URL again from Render.
- **Workflow passes but the bot is offline** → check the Render log for `ZiGBoT is online`. A crash loop needs a code or env fix on Render.

### Limits (honest)

- GitHub schedules are not exact. A run can be delayed a few minutes when GitHub is busy. The 14-minute interval leaves a 1-minute buffer before Render's 15-minute sleep.
- An HTTP ping keeps the **web service** awake. It cannot keep a **background worker** awake, because a worker has no HTTP port.
- GitHub disables scheduled workflows after 60 days with no repository activity. Push a commit or use **Run workflow** to keep it on.
- **Free-tier minutes:** Actions is free for public repositories. For a private repository, each job is billed as at least 1 minute. About 103 runs a day is about 3,100 minutes a month, which is more than the 2,000 free minutes. Use a public repository, or accept the extra minutes.
- Render's free plan gives 750 instance hours a month. One service kept awake uses about 730 hours, so keep only this service awake on the free plan.
- A keep-alive is not a guarantee. Render can still restart or redeploy the service, and the bot reconnects by itself after a restart.
