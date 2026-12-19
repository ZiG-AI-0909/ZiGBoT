import Link from 'next/link';
import OfficeTools from '@/components/OfficeTools';
import './office-tools.css';
import './office-contacts.css';
import './office-campaigns.css';

export const metadata = {
    title: 'Office Tools | ZiGBoT',
    description: 'A focused workspace for quotations, business messaging and document intake.'
};

export default function Page() {
    return <main className="office-page">
        <header className="office-nav"><Link className="office-brand" href="/">ZiG<span>BoT</span><small>WORKSPACE</small></Link><Link href="/" className="office-back">← Back to ZiGBoT</Link></header>
        <OfficeTools />
    </main>;
}
