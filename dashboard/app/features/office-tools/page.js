import Link from 'next/link';
import OfficeTools from '@/components/OfficeTools';
import { getCurrentUser, isGoogleUser } from '@/lib/auth';
import './office-tools.css';
import './office-contacts.css';
import './office-campaigns.css';

export const metadata = {
    title: 'Office Tools | ZiGBoT',
    description: 'A focused workspace for quotations, business messaging and document intake.'
};

// Dynamic: the page checks the Google (Gmail) sign-in on the server.
export const dynamic = 'force-dynamic';

const ERRORS = {
    login_failed: 'Google sign-in did not complete. Please try again.'
};

export default async function Page({ searchParams }) {
    const params = await searchParams;
    const error = ERRORS[params?.error];

    let current = null;
    try {
        current = await getCurrentUser();
    } catch {
        current = null;
    }
    const signedInWithGoogle = Boolean(current && isGoogleUser(current.user));
    const googleIdentity = current?.user?.identities?.find((identity) => identity.provider === 'google')?.identity_data || {};
    const account = signedInWithGoogle
        ? {
            name: googleIdentity.full_name || googleIdentity.name || current.user.user_metadata?.full_name || 'Signed in',
            email: googleIdentity.email || current.user.email || ''
        }
        : null;
    const needsGoogle = Boolean(current && !signedInWithGoogle);

    return <main className="office-page">
        <header className="office-nav">
            <Link className="office-brand" href="/">ZiG<span>BoT</span><small>WORKSPACE</small></Link>
            <div className="office-nav-right">
                {account ? <span className="office-account">{account.email || account.name}</span> : null}
                {account ? <form action="/auth/logout" method="post"><button className="office-logout" type="submit">Log out</button></form> : null}
                <Link href="/" className="office-back">← Back to ZiGBoT</Link>
            </div>
        </header>
        {signedInWithGoogle ? <OfficeTools account={account} /> : <section className="office-gate">
            <div className="office-gate-card">
                <span className="office-gate-icon">G</span>
                <div className="office-eyebrow">OFFICE TOOLS</div>
                <h1>{needsGoogle ? 'Sign in with Google to continue' : 'Sign in with Google to open Office Tools'}</h1>
                <p>{needsGoogle
                    ? 'You are signed in, but Office Tools need a Google (Gmail) login.'
                    : 'Your drafts, tasks, notes and bulk email tools stay private to your account.'}</p>
                {error ? <p className="office-gate-error" role="alert">{error}</p> : null}
                <a className="office-primary office-gate-button" href="/auth/login?provider=google&next=/features/office-tools">Continue with Google →</a>
                <small>Use a Google account or a Google Workspace (Gmail) account. No password is stored by ZiGBoT.</small>
            </div>
        </section>}
    </main>;
}
