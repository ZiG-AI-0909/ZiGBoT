const { Readable } = require('node:stream');
const prism = require('prism-media');
const {
    AudioPlayerStatus,
    EndBehaviorType,
    createAudioPlayer,
    createAudioResource,
    getVoiceConnection,
    StreamType,
    VoiceConnectionStatus
} = require('@discordjs/voice');
const localSpeech = require('./localSpeech');
const nvidiaSpeech = require('./nvidiaSpeech');
const groqSpeech = require('./groqSpeech');
const sarvamSpeech = require('./sarvamSpeech');

const sessions = new Map();

// Per-guild TTS playback queue: when several people talk over each other,
// their replies play sequentially instead of overlapping into garbage.
const playbackQueues = new Map(); // guildId -> Promise chain tail

// Leave the voice channel after it has been empty of humans for this long.
const EMPTY_VC_CHECK_MS = 15_000;
const EMPTY_VC_LEAVE_AFTER_MS = 60_000;

/**
 * Transcribes one utterance: NVIDIA hosted ASR first (Render-safe, no local
 * binaries), local STT command as a configured fallback. Returns '' when
 * nothing intelligible was captured.
 */
async function transcribeUtterance(settings, chunks) {
    // Whisper large-v3 on Groq first (best for Hinglish), then NVIDIA, then local.
    const failures = [];
    const startedAt = Date.now();
    const audioBytes = chunks.reduce((total, chunk) => total + (chunk?.length || 0), 0);
    const audioSeconds = (audioBytes / (48_000 * 2 * 2)).toFixed(1);
    if (groqSpeech.isGroqEnabled(settings)) {
        const providerStartedAt = Date.now();
        try {
            const transcript = await groqSpeech.transcribePcmChunks(settings, chunks);
            console.log(`[ZiGBoT VC TIMING] stage=asr provider=Groq elapsed_ms=${Date.now() - providerStartedAt} audio_s=${audioSeconds} result=${transcript ? 'text' : 'empty'}`);
            return transcript;
        } catch (error) {
            console.error(`[ZiGBoT VC TIMING] stage=asr provider=Groq elapsed_ms=${Date.now() - providerStartedAt} outcome=fallback error=${error.message}`);
            failures.push(`Groq: ${error.message}`);
        }
    }
    if (settings.useNvidiaSpeech !== false) {
        const providerStartedAt = Date.now();
        try {
            const transcript = await nvidiaSpeech.transcribePcmChunks(settings, chunks);
            console.log(`[ZiGBoT VC TIMING] stage=asr provider=NVIDIA elapsed_ms=${Date.now() - providerStartedAt} audio_s=${audioSeconds} result=${transcript ? 'text' : 'empty'}`);
            if (transcript) return transcript;
            if (!failures.length) return '';
        } catch (error) {
            console.error(`[ZiGBoT VC TIMING] stage=asr provider=NVIDIA elapsed_ms=${Date.now() - providerStartedAt} outcome=fallback error=${error.message}`);
            failures.push(`NVIDIA: ${error.message}`);
        }
    }
    if (!settings.sttCommand) {
        // Every service failed: say so instead of looking like silence.
        if (failures.length) throw new Error(`speech-to-text failed (${failures.join(' | ').slice(0, 300)})`);
        return '';
    }
    const { directory, wavPath } = await nvidiaSpeech.writeTemporaryWav(chunks);
    try {
        const providerStartedAt = Date.now();
        const transcript = (await localSpeech.transcribeWav(settings, wavPath)) || '';
        console.log(`[ZiGBoT VC TIMING] stage=asr provider=local elapsed_ms=${Date.now() - providerStartedAt} audio_s=${audioSeconds} result=${transcript ? 'text' : 'empty'} total_asr_ms=${Date.now() - startedAt}`);
        return transcript;
    } finally {
        await nvidiaSpeech.removeTemporaryDirectory(directory).catch(() => {});
    }
}

function stopListening(guildId) {
    const session = sessions.get(guildId);
    if (!session) return false;
    session.enabled = false;
    session.receiver.speaking.off('start', session.onSpeakingStart);
    if (session.emptyCheckInterval) clearInterval(session.emptyCheckInterval);
    sessions.delete(guildId);
    return true;
}

// Auto-leave: when every human has left the bot's voice channel, stop
// listening and disconnect so the bot never sits alone in an empty VC.
function watchForEmptyChannel(guild, session) {
    session.emptyCheckInterval = setInterval(() => {
        const botChannelId = guild.members?.me?.voice?.channelId;
        if (!botChannelId) {
            stopListening(guild.id);
            return;
        }
        const humansPresent = guild.voiceStates.cache.some(
            (state) => state.channelId === botChannelId && !state.member?.user?.bot
        );
        if (!humansPresent) {
            console.log(`[ZiGBoT VOICE] Channel empty in ${guild.name}; disconnecting.`);
            stopListening(guild.id);
            const connection = getVoiceConnection(guild.id);
            if (connection) connection.destroy();
        }
    }, EMPTY_VC_CHECK_MS);
    session.emptyCheckInterval.unref?.();
}

// How often a "I heard you but could not understand" note may be posted.
const FAILURE_NOTICE_EVERY_MS = 2 * 60_000;

/**
 * notify(text) posts a short note in the text channel the listening was
 * started from, e.g. when speech-to-text keeps failing.
 */
function startListening(guild, settings, onTranscript, { notify = null } = {}) {
    const connection = getVoiceConnection(guild.id);
    if (!connection) throw new Error('Join a voice channel before starting voice listening.');
    const existing = sessions.get(guild.id);
    if (existing && existing.receiver === connection.receiver) {
        if (notify) existing.notify = notify;
        return false;
    }
    // A session left over from an earlier (now destroyed) connection would
    // listen to nothing: replace it.
    if (existing) stopListening(guild.id);

    const receiver = connection.receiver;
    const session = { enabled: true, activeUsers: new Set(), receiver, notify, lastFailureNotice: 0 };
    sessions.set(guild.id, session);
    watchForEmptyChannel(guild, session);
    connection.once(VoiceConnectionStatus.Destroyed, () => {
        if (sessions.get(guild.id) === session) stopListening(guild.id);
    });

    const onSpeakingStart = (userId) => {
        if (!session.enabled || session.activeUsers.has(userId)) {
            console.log(`[ZiGBoT VC] speaking event ignored (enabled=${session.enabled}, busy=${session.activeUsers.has(userId)}) user=${userId}`);
            return;
        }
        console.log(`[ZiGBoT VC] capturing audio from user=${userId}`);
        const captureStartedAt = Date.now();
        session.activeUsers.add(userId);
        const opusStream = receiver.subscribe(userId, {
            end: { behavior: EndBehaviorType.AfterSilence, duration: 1000 }
        });
        const decoder = new prism.opus.Decoder({ frameSize: 960, channels: 2, rate: 48000 });
        const chunks = [];
        let totalBytes = 0;
        let endReason = 'silence';
        // Unhandled 'error' on a raw stream would crash the whole process.
        // A decrypt error (Discord's DAVE voice encryption) must also end the
        // capture: keep what was heard and release the user.
        opusStream.on('error', (error) => {
            console.error(`[ZiGBoT VOICE] opus stream: ${error.message}`);
            endReason = 'stream error';
            if (!decoder.writableEnded) decoder.end();
        });
        decoder.on('error', (error) => {
            console.error(`[ZiGBoT VOICE] decoder: ${error.message}`);
            finish('decoder error');
        });
        // A decrypt failure destroys the opus stream, and pipe() never ends the
        // decoder in that case: end it ourselves so the user is not stuck "busy".
        opusStream.once('close', () => {
            if (!decoder.writableEnded) decoder.end();
        });
        opusStream.pipe(decoder);
        decoder.on('data', (chunk) => {
            if (totalBytes < 48_000 * 2 * 2 * 15) {
                chunks.push(chunk);
                totalBytes += chunk.length;
            }
        });
        // Runs exactly once, however the capture ends (end, decoder error/close,
        // or the watchdog), so activeUsers is always released.
        let finished = false;
        const watchdog = setTimeout(() => {
            console.log(`[ZiGBoT VC] capture watchdog fired user=${userId}`);
            opusStream.destroy();
            finish('watchdog');
        }, 30_000);
        watchdog.unref?.();
        decoder.once('end', () => finish(endReason));
        decoder.once('close', () => finish(endReason));
        const finish = async (reason = endReason) => {
            if (finished) return;
            finished = true;
            clearTimeout(watchdog);
            session.activeUsers.delete(userId);
            if (!session.enabled || chunks.length === 0) {
                console.log(`[ZiGBoT VC] utterance discarded (enabled=${session.enabled}, chunks=${chunks.length}) user=${userId}`);
                return;
            }
            // Under half a second is a cough, a click or a cut-off glitch.
            if (totalBytes < 48_000 * 2 * 2 * 0.5) {
                console.log(`[ZiGBoT VC] utterance too short (${reason}); ignoring. user=${userId}`);
                return;
            }
            const seconds = (totalBytes / (48_000 * 2 * 2)).toFixed(1);
            console.log(`[ZiGBoT VC TIMING] stage=capture elapsed_ms=${Date.now() - captureStartedAt} audio_s=${seconds} ended_by=${reason}`);
            console.log(`[ZiGBoT VC] utterance captured (${seconds}s, ${totalBytes} bytes, ended by ${reason}) user=${userId}; transcribing...`);
            const asrStartedAt = Date.now();
            try {
                const transcript = await transcribeUtterance(settings, chunks);
                if (!transcript) {
                    console.log(`[ZiGBoT VC TIMING] stage=asr total_elapsed_ms=${Date.now() - asrStartedAt} result=empty`);
                    return;
                }
                console.log(`[ZiGBoT VC TIMING] stage=asr total_elapsed_ms=${Date.now() - asrStartedAt} result=text`);
                console.log(`[ZiGBoT VC] transcript: "${transcript}"`);
                const turnStartedAt = Date.now();
                await onTranscript({ guild, userId, transcript });
                console.log(`[ZiGBoT VC TIMING] stage=turn_after_asr elapsed_ms=${Date.now() - turnStartedAt}`);
            } catch (error) {
                console.error(`[ZiGBoT VOICE] ${error.message}`);
                if (typeof session.notify === 'function' && Date.now() - session.lastFailureNotice > FAILURE_NOTICE_EVERY_MS) {
                    session.lastFailureNotice = Date.now();
                    Promise.resolve(session.notify(`🎙️ I heard you, but couldn't understand it: ${error.message}`)).catch(() => {});
                }
            }
        };
    };
    session.onSpeakingStart = onSpeakingStart;
    receiver.speaking.on('start', onSpeakingStart);
    return true;
}

/**
 * Speaks text through the bot's voice connection using hosted Magpie TTS.
 * The returned PCM is already 48kHz stereo s16le, so it is fed to Discord as
 * StreamType.Raw — no ffmpeg involved in the voice path at all.
 * Falls back to a locally configured TTS command when NVIDIA speech is off.
 */
/**
 * Chat text -> something a voice can read: no mentions, links, custom emojis,
 * emoji, markdown or code. Returns '' when nothing speakable is left.
 */
function toSpeechText(text) {
    return String(text || '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/<a?:(\w+):\d+>/g, ' ')
        .replace(/<[@#][!&]?\d+>/g, ' ')
        .replace(/https?:\/\/\S+/g, ' a link ')
        .replace(/[*_~`|>#]+/g, ' ')
        .replace(/\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 600);
}

async function speak(guildId, settings, rawText) {
    const connection = getVoiceConnection(guildId);
    if (!connection) throw new Error('ZiGBoT is not connected to voice.');
    const text = toSpeechText(rawText);
    if (!text) return;

    let outputPath = null;
    let directory = null;
    let pcm = null;
    const ttsStartedAt = Date.now();
    let ttsProvider = 'local';

    // Sarvam (Indian voices) first, then NVIDIA, then a local TTS command.
    if (sarvamSpeech.isSarvamEnabled(settings)) {
        try {
            const result = await sarvamSpeech.synthesizeSpeech(settings, text);
            pcm = result.pcm;
            ttsProvider = `Sarvam "${result.speaker}"`;
        } catch (error) {
            console.error(`[ZiGBoT VOICE] Sarvam TTS failed, trying NVIDIA: ${error.message}`);
        }
    }
    if (!pcm && settings.useNvidiaSpeech !== false) {
        try {
            const result = await nvidiaSpeech.synthesizeSpeech(settings, text);
            outputPath = result.outputPath;
            directory = result.directory;
            pcm = result.pcm;
            ttsProvider = 'NVIDIA';
        } catch (error) {
            console.error(`[ZiGBoT VOICE] NVIDIA TTS failed, trying local TTS: ${error.message}`);
        }
    }
    if (!outputPath && !pcm) {
        const result = await localSpeech.synthesizeSpeech(settings, text);
        outputPath = result.outputPath;
        directory = result.directory;
    }

    const ttsMs = Date.now() - ttsStartedAt;

    // Queue behind any reply already playing in this guild.
    const queuedAt = Date.now();
    const previous = playbackQueues.get(guildId) || Promise.resolve();
    let release;
    const myTurn = new Promise((resolve) => { release = resolve; });
    playbackQueues.set(guildId, previous.then(() => myTurn));
    await previous.catch(() => {});

    try {
        const waitMs = Date.now() - queuedAt;
        console.log(`[ZiGBoT VC] speaking reply (${text.length} chars, ${ttsProvider} voice ready in ${ttsMs} ms${waitMs > 50 ? `, waited ${waitMs} ms for the previous reply` : ''})`);
        const player = createAudioPlayer();
        // Without this listener, a player error is an unhandled 'error' event
        // and crashes the whole process.
        player.on('error', (error) => console.error(`[ZiGBoT VC] playback error: ${error.message}`));
        const resource = pcm
            ? createAudioResource(Readable.from([pcm]), { inputType: StreamType.Raw })
            : createAudioResource(outputPath, { inputType: StreamType.Arbitrary });
        connection.subscribe(player);
        player.play(resource);
        // Watchdog so a stuck stream cannot block every future reply: the clip's
        // own length (48kHz stereo s16le = 192000 bytes/s) plus slack, else 2 min.
        const watchdogMs = pcm ? Math.ceil(pcm.length / 192) + 10_000 : 120_000;
        const finished = await new Promise((resolve) => {
            // Idle = finished; error = give up but never wedge the queue.
            player.once(AudioPlayerStatus.Idle, () => resolve(true));
            player.once('error', () => resolve(false));
            setTimeout(() => resolve(false), watchdogMs).unref?.();
        });
        if (finished) console.log('[ZiGBoT VC] playback finished.');
        else {
            console.error(`[ZiGBoT VC] playback did not finish within ${watchdogMs} ms (player ${player.state.status}, connection ${connection.state.status}) — skipping.`);
            player.stop(true);
        }
    } finally {
        release?.();
        if (directory) nvidiaSpeech.removeTemporaryDirectory(directory).catch(() => {});
    }
}

// True when the guild's voice session is actively capturing audio.
function isListening(guildId) {
    return sessions.get(guildId)?.enabled === true;
}

module.exports = { startListening, stopListening, speak, transcribeUtterance, isListening, toSpeechText };
