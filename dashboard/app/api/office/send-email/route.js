import { handler, json, readJson, HttpError } from '@/lib/http';
import { requireGoogleUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

// Bulk email for Office Tools. Sends one personalized email per recipient
// through Resend's batch endpoint (plain fetch, no extra dependency). Only a
// signed-in Google account may call this, and only opted-in recipients that
// the caller lists. The API key never leaves the server.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_RECIPIENTS = 50;
const SUBJECT_MAX = 200;
const MESSAGE_MAX = 10000;

const escapeHtml = (value) => String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const personalize = (text, name) => text.replaceAll('{{name}}', name || 'there');
const htmlBody = (text) => `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1d2c37">${escapeHtml(text).replaceAll('\n', '<br>')}</div>`;

export const POST = handler(async (request) => {
    await requireGoogleUser();
    const body = await readJson(request, 512 * 1024);

    const subject = String(body?.subject || '').trim();
    const message = String(body?.message || '').trim();
    if (!subject || subject.length > SUBJECT_MAX) throw new HttpError(400, `Add a subject (${SUBJECT_MAX} characters at most).`);
    if (!message || message.length > MESSAGE_MAX) throw new HttpError(400, `Add a message (${MESSAGE_MAX} characters at most).`);

    const raw = Array.isArray(body?.recipients) ? body.recipients : [];
    const seen = new Set();
    const recipients = [];
    for (const row of raw) {
        const email = String(row?.email || '').trim().toLowerCase();
        if (!EMAIL_RE.test(email) || email.length > 254 || seen.has(email)) continue;
        seen.add(email);
        recipients.push({ email, name: String(row?.name || '').trim().slice(0, 100) });
    }
    if (!recipients.length) throw new HttpError(400, 'Add at least one valid recipient email.');
    if (recipients.length > MAX_RECIPIENTS) throw new HttpError(400, `Send ${MAX_RECIPIENTS} emails at a time or fewer.`);

    const apiKey = (process.env.RESEND_API_KEY || '').trim();
    const from = (process.env.OFFICE_EMAIL_FROM || '').trim();
    if (!apiKey || !from) {
        throw new HttpError(503, 'Email sending is not set up yet. Add RESEND_API_KEY and OFFICE_EMAIL_FROM on the server.');
    }
    const replyTo = (process.env.OFFICE_EMAIL_REPLY_TO || '').trim();
    const footer = '\n\nYou received this email because you opted in to updates. To stop receiving them, reply to this email with "unsubscribe".';

    const emails = recipients.map(({ email, name }) => {
        const text = personalize(message, name) + footer;
        const item = {
            from,
            to: [email],
            subject: personalize(subject, name),
            text,
            html: htmlBody(personalize(message, name))
        };
        if (replyTo) item.reply_to = replyTo;
        return item;
    });

    let response;
    try {
        response = await fetch('https://api.resend.com/emails/batch', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'Idempotency-Key': `office-${crypto.randomUUID()}`
            },
            body: JSON.stringify(emails)
        });
    } catch (error) {
        console.error('[office email] request failed:', error?.message || error);
        throw new HttpError(502, 'Could not reach the email service. Please try again.');
    }

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        console.error('[office email] provider error:', response.status, String(result?.message || result?.name || 'unknown').slice(0, 300));
        if (response.status === 401) {
            throw new HttpError(502, 'The email service rejected the API key. Check RESEND_API_KEY on the server.');
        }
        if (response.status === 403 || response.status === 422) {
            throw new HttpError(502, 'The email service refused the request. Check that OFFICE_EMAIL_FROM uses a verified sender domain.');
        }
        if (response.status === 429) {
            throw new HttpError(429, 'The email daily limit is reached. Try again later.');
        }
        throw new HttpError(502, 'The email service refused the request. Check the server logs.');
    }

    const sent = Array.isArray(result?.data) ? result.data.length : recipients.length;
    return json({ sent });
});
