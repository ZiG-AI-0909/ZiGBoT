import { NextResponse } from 'next/server';
import { createUserClient } from '@/lib/supabase/server';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

// Only same-site paths are accepted as a post-login target.
const safeNext = (value) => (/^\/(?!\/)[^\s\\]*$/.test(String(value || '')) ? String(value) : null);

// GET /auth/login -> Discord OAuth via Supabase Auth (PKCE). Scope "guilds"
// lets the callback list the servers the user can manage.
// GET /auth/login?provider=google -> Google (Gmail) OAuth, used by Office Tools.
export async function GET(request) {
    const url = new URL(request.url);
    const origin = env.siteUrl || url.origin;
    const provider = url.searchParams.get('provider') === 'google' ? 'google' : 'discord';
    const next = safeNext(url.searchParams.get('next'));
    const supabase = await createUserClient();
    const { data, error } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
            redirectTo: `${origin}/auth/callback`,
            scopes: provider === 'google' ? 'openid email profile' : 'identify guilds'
        }
    });
    if (error || !data?.url) {
        console.error('[auth] signInWithOAuth failed:', error?.message);
        const fallback = provider === 'google' ? '/features/office-tools?error=login_failed' : '/?error=login_failed';
        return NextResponse.redirect(`${origin}${fallback}`, { status: 303 });
    }
    const response = NextResponse.redirect(data.url, { status: 303 });
    response.cookies.set('zb_auth_provider', provider, { httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:'), path: '/', maxAge: 600 });
    if (next) response.cookies.set('zb_auth_next', next, { httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:'), path: '/', maxAge: 600 });
    return response;
}
