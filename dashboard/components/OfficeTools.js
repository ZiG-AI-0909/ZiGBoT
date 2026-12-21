'use client';

import { useEffect, useMemo, useState } from 'react';

const starterItems = [
    { id: 1, name: 'Consulting services', qty: 8, rate: 1250 },
    { id: 2, name: 'Implementation & onboarding', qty: 1, rate: 6800 }
];
const money = (n) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(n) || 0);
const todayIso = () => {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
};
const readLocal = (key, fallback) => {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
};
const writeLocal = (key, value) => {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch { /* Storage can be full or blocked; the draft stays in memory. */ }
};
function csvCells(line) {
    const cells = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
        const char = line[i];
        if (char === '"' && line[i + 1] === '"' && quoted) { cell += '"'; i += 1; }
        else if (char === '"') quoted = !quoted;
        else if (char === ',' && !quoted) { cells.push(cell.trim()); cell = ''; }
        else cell += char;
    }
    cells.push(cell.trim());
    return cells;
}
const toCsv = (rows) => rows
    .map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(','))
    .join('\r\n');
const downloadCsv = (filename, rows) => {
    const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
};
const isOptedIn = (value) => ['yes', 'true', '1', 'opted_in', 'subscribed'].includes(String(value || '').trim().toLowerCase());
const DOC_STATUSES = ['Needs review', 'In review', 'Reviewed'];

const NAV = [
    ['overview', 'Overview', '▦'],
    ['quote', 'BOQ & quotations', '▤'],
    ['contacts', 'Contacts', '♙'],
    ['campaign', 'Bulk campaigns', '✉'],
    ['documents', 'Document intake', '↥'],
    ['tasks', 'Task tracker', '✓'],
    ['notes', 'Meeting notes', '✎']
];

const TOOL_CARDS = [
    ['quote', 'quote-icon', '▤', 'FINANCE & SALES', 'Quote builder', 'Turn line items into a client-ready quote with tax calculations.'],
    ['contacts', 'contact-icon', '♙', 'CUSTOMER RELATIONSHIPS', 'Contact book', 'Keep customer and supplier details organized in this browser.'],
    ['campaign', 'campaign-icon', '✉', 'CUSTOMER SUCCESS', 'Bulk campaigns', 'Prepare personalized WhatsApp or email drafts for opted-in contacts.'],
    ['documents', 'document-icon', '↥', 'OPERATIONS', 'Document intake', 'Organize incoming files and track the next review step.'],
    ['tasks', 'task-icon', '✓', 'DAILY WORK', 'Task tracker', 'Track follow-ups, due dates and priorities for the day.'],
    ['notes', 'note-icon', '✎', 'TEAM WORK', 'Meeting notes', 'Keep decisions and action points from each meeting together.']
];

export default function OfficeTools({ account = null } = {}) {
    const [active, setActive] = useState('overview');
    const [items, setItems] = useState(starterItems);
    const [tax, setTax] = useState(18);
    const [client, setClient] = useState('Acme Industries');
    const [quoteNo, setQuoteNo] = useState('');
    const [quoteDate, setQuoteDate] = useState('');
    const [terms, setTerms] = useState('');
    const [saved, setSaved] = useState(false);
    const [recipient, setRecipient] = useState('');
    const [campaign, setCampaign] = useState('Hello {{name}}, we’re sharing an update from our team. Reply to this message if you’d like to learn more.');
    const [documents, setDocuments] = useState([]);
    const [contacts, setContacts] = useState([]);
    const [contactForm, setContactForm] = useState({ name: '', company: '', email: '', phone: '', optedIn: false });
    const [contactSearch, setContactSearch] = useState('');
    const [channel, setChannel] = useState('whatsapp');
    const [audience, setAudience] = useState([]);
    const [emailSubject, setEmailSubject] = useState('An update from our team');
    const [notice, setNotice] = useState('');
    const [tasks, setTasks] = useState([]);
    const [taskForm, setTaskForm] = useState({ title: '', due: '', priority: 'Medium' });
    const [notes, setNotes] = useState([]);
    const [noteForm, setNoteForm] = useState({ title: '', date: '', attendees: '', notes: '' });
    const [today, setToday] = useState('');
    const [emailConsent, setEmailConsent] = useState(false);
    const [sending, setSending] = useState(false);
    const [sendResult, setSendResult] = useState('');
    const [sendError, setSendError] = useState('');

    const totals = useMemo(() => {
        const subtotal = items.reduce((sum, row) => sum + (Number(row.qty) || 0) * (Number(row.rate) || 0), 0);
        const taxAmount = subtotal * (Number(tax) || 0) / 100;
        return { subtotal, taxAmount, total: subtotal + taxAmount };
    }, [items, tax]);

    useEffect(() => {
        const now = new Date();
        setToday(now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
        const data = readLocal('zigbot-office-tools', null);
        if (data?.items) setItems(data.items);
        if (data?.tax != null) setTax(data.tax);
        if (data?.client) setClient(data.client);
        if (data?.quoteNo) setQuoteNo(data.quoteNo);
        if (data?.quoteDate) setQuoteDate(data.quoteDate);
        if (data?.terms) setTerms(data.terms);
        if (data?.campaign) setCampaign(data.campaign);
        if (data?.channel) setChannel(data.channel);
        if (data?.emailSubject) setEmailSubject(data.emailSubject);
        setQuoteNo((current) => current || `Q-${now.getFullYear()}-001`);
        setQuoteDate((current) => current || todayIso());
        setContacts(readLocal('zigbot-office-contacts', []));
        setDocuments(readLocal('zigbot-office-documents', []));
        setTasks(readLocal('zigbot-office-tasks', []));
        const loadedNotes = readLocal('zigbot-office-meeting-notes', []);
        setNotes(loadedNotes);
        setNoteForm((form) => ({ ...form, date: todayIso() }));
    }, []);

    const saveDraft = () => {
        writeLocal('zigbot-office-tools', { items, tax, client, quoteNo, quoteDate, terms, campaign, channel, emailSubject });
        setSaved(true);
        setTimeout(() => setSaved(false), 2200);
    };
    const addItem = () => setItems((rows) => [...rows, { id: Date.now(), name: 'New line item', qty: 1, rate: 0 }]);
    const changeItem = (id, key, value) => setItems((rows) => rows.map((row) => row.id === id ? { ...row, [key]: value } : row));
    const setTool = (tool) => { setActive(tool); setNotice(''); };
    const saveContacts = (next) => { setContacts(next); writeLocal('zigbot-office-contacts', next); };
    const saveDocuments = (next) => { setDocuments(next); writeLocal('zigbot-office-documents', next); };
    const saveTasks = (next) => { setTasks(next); writeLocal('zigbot-office-tasks', next); };
    const saveNotes = (next) => { setNotes(next); writeLocal('zigbot-office-meeting-notes', next); };
    const preview = campaign.replaceAll('{{name}}', recipient.trim() || 'there');
    const optedIn = audience.filter((row) => row.optedIn);
    const eligible = channel === 'email' ? optedIn.filter((row) => String(row.email || '').trim()) : optedIn;
    const greeting = (() => {
        const hour = new Date().getHours();
        if (hour < 12) return 'Good morning.';
        if (hour < 17) return 'Good afternoon.';
        return 'Good evening.';
    })();
    const openTasks = tasks.filter((task) => !task.done).length;
    const visibleContacts = contacts.filter((contact) => {
        const query = contactSearch.trim().toLowerCase();
        if (!query) return true;
        return [contact.name, contact.company, contact.email, contact.phone].some((value) => String(value || '').toLowerCase().includes(query));
    });

    const importContacts = async (file) => {
        if (!file) return;
        const lines = (await file.text()).split(/\r?\n/).filter((line) => line.trim());
        if (lines.length < 2) { setNotice('Add a header row and at least one contact to your CSV.'); return; }
        const headers = csvCells(lines[0]).map((header) => header.toLowerCase().replace(/[^a-z0-9]/g, ''));
        const index = (...keys) => headers.findIndex((header) => keys.includes(header));
        const nameIndex = index('name', 'firstname', 'fullname');
        const companyIndex = index('company', 'organisation', 'organization');
        const emailIndex = index('email', 'emailaddress');
        const phoneIndex = index('phone', 'phonenumber', 'mobile', 'whatsapp');
        const consentIndex = index('optin', 'consent', 'subscribed', 'optedin', 'whatsappoptin', 'emailoptin');
        if (nameIndex < 0 && emailIndex < 0 && phoneIndex < 0) {
            setNotice('CSV needs a name, email or phone column.');
            return;
        }
        const parsed = lines.slice(1).map((line) => csvCells(line)).map((cells, id) => ({
            id: Date.now() + id,
            name: nameIndex < 0 ? '' : cells[nameIndex] || '',
            company: companyIndex < 0 ? '' : cells[companyIndex] || '',
            email: emailIndex < 0 ? '' : cells[emailIndex] || '',
            phone: phoneIndex < 0 ? '' : cells[phoneIndex] || '',
            optedIn: consentIndex < 0 ? false : isOptedIn(cells[consentIndex])
        })).filter((row) => row.name || row.email || row.phone);
        saveContacts([...contacts, ...parsed]);
        setNotice(`Imported ${parsed.length} contact${parsed.length === 1 ? '' : 's'}; ${parsed.filter((row) => row.optedIn).length} have recorded opt-in.`);
    };
    const exportContacts = () => downloadCsv('zigbot-contacts.csv', [
        ['name', 'company', 'email', 'phone', 'opt_in'],
        ...contacts.map((row) => [row.name, row.company, row.email, row.phone, row.optedIn ? 'yes' : 'no'])
    ]);
    const useContactsInCampaign = () => {
        const rows = contacts.map((row, id) => ({ id, name: row.name, email: row.email, phone: row.phone, optedIn: Boolean(row.optedIn) }));
        setAudience(rows);
        setActive('campaign');
        setNotice(rows.length ? `Loaded ${rows.length} saved contact${rows.length === 1 ? '' : 's'}; ${rows.filter((row) => row.optedIn).length} have recorded opt-in.` : 'Add contacts first to use them in a campaign.');
    };
    const importAudience = async (file) => {
        if (!file) return;
        const lines = (await file.text()).split(/\r?\n/).filter((line) => line.trim());
        if (lines.length < 2) { setNotice('Add a header row and at least one contact to your CSV.'); return; }
        const headers = csvCells(lines[0]).map((header) => header.toLowerCase().replace(/[^a-z0-9]/g, ''));
        const index = (...keys) => headers.findIndex((header) => keys.includes(header));
        const nameIndex = index('name', 'firstname', 'fullname');
        const emailIndex = index('email', 'emailaddress');
        const phoneIndex = index('phone', 'phonenumber', 'mobile', 'whatsapp');
        const consentIndex = index('optin', 'consent', 'subscribed', 'optedin', 'whatsappoptin', 'emailoptin');
        if (consentIndex < 0 || (channel === 'email' ? emailIndex < 0 : phoneIndex < 0)) {
            setNotice(`CSV needs ${channel === 'email' ? 'email' : 'phone'} and an opt_in/consent column.`);
            return;
        }
        const parsed = lines.slice(1).map((line) => csvCells(line)).map((cells, id) => ({
            id, name: nameIndex < 0 ? '' : cells[nameIndex] || '',
            email: emailIndex < 0 ? '' : cells[emailIndex] || '',
            phone: phoneIndex < 0 ? '' : cells[phoneIndex] || '',
            optedIn: isOptedIn(cells[consentIndex])
        })).filter((row) => channel === 'email' ? row.email : row.phone);
        setAudience(parsed);
        setNotice(`Imported ${parsed.length} contacts; ${parsed.filter((row) => row.optedIn).length} have recorded opt-in.`);
    };
    const exportCampaign = () => {
        const rows = eligible.map((row) => [
            row.name,
            channel === 'email' ? row.email : row.phone,
            channel === 'email' ? emailSubject : '',
            campaign.replaceAll('{{name}}', row.name || 'there')
        ]);
        downloadCsv(`zigbot-${channel}-campaign-drafts.csv`, [['name', channel === 'email' ? 'email' : 'phone', 'subject', 'message'], ...rows]);
    };
    const sendEmails = async () => {
        if (!eligible.length || !emailConsent || sending) return;
        setSending(true);
        setSendResult('');
        setSendError('');
        try {
            const response = await fetch('/api/office/send-email', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    subject: emailSubject,
                    message: campaign,
                    recipients: eligible.map((row) => ({ name: row.name, email: row.email }))
                })
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
                setSendError(data?.error || 'Could not send the emails. Please try again.');
                return;
            }
            setSendResult(`Sent ${data?.sent ?? eligible.length} email${(data?.sent ?? eligible.length) === 1 ? '' : 's'}.`);
        } catch {
            setSendError('Could not reach the server. Check your connection and try again.');
        } finally {
            setSending(false);
        }
    };
    const addTask = (event) => {
        event.preventDefault();
        if (!taskForm.title.trim()) return;
        saveTasks([...tasks, { id: Date.now(), title: taskForm.title.trim(), due: taskForm.due, priority: taskForm.priority, done: false }]);
        setTaskForm({ title: '', due: '', priority: 'Medium' });
    };
    const toggleTask = (id) => saveTasks(tasks.map((task) => task.id === id ? { ...task, done: !task.done } : task));
    const addNote = (event) => {
        event.preventDefault();
        if (!noteForm.title.trim() || !noteForm.notes.trim()) return;
        saveNotes([...notes, { id: Date.now(), ...noteForm, title: noteForm.title.trim(), notes: noteForm.notes.trim() }]);
        setNoteForm({ title: '', date: noteForm.date || todayIso(), attendees: '', notes: '' });
    };

    return <div className="office-layout">
        <aside className="office-sidebar">
            <div className="office-workspace-label">WORKSPACE</div>
            <div className="office-workspace">
                <span className="office-workspace-icon">O</span>
                <span><strong>Office workspace</strong><small>{account?.email || 'Business operations'}</small></span>
                <span className="office-chevron">⌄</span>
            </div>
            <div className="office-workspace-label office-tools-label">TOOLS</div>
            <nav aria-label="Office tools">
                {NAV.map(([id, label, icon]) => <button key={id} className={`office-nav-item ${active === id ? 'selected' : ''}`} onClick={() => setTool(id)}>
                    <span className="office-nav-icon">{icon}</span>{label}
                    {id === 'quote' ? <span className="office-nav-count">NEW</span> : null}
                    {id === 'tasks' && openTasks ? <span className="office-nav-count">{openTasks}</span> : null}
                </button>)}
            </nav>
            <div className="office-sidebar-note">
                <span className="office-lock">♧</span>
                <strong>Your work, kept local</strong>
                <p>Drafts, contacts and notes stay in this browser. No messages are sent.</p>
            </div>
        </aside>
        <section className="office-main">
            <div className="office-crumb">Workspace <span>/</span> {NAV.find((item) => item[0] === active)?.[1]}</div>

            {active === 'overview' ? <>
                <div className="office-heading-row">
                    <div>
                        <div className="office-eyebrow">{today ? today.toUpperCase() : 'OFFICE WORKSPACE'}</div>
                        <h1>{greeting}</h1>
                        <p>Bring your day’s business workflows into one calm workspace.</p>
                    </div>
                    <button className="office-primary" onClick={() => setTool('quote')}>＋ Create a quote</button>
                </div>
                <div className="office-banner">
                    <div className="office-banner-copy">
                        <span className="office-banner-kicker">OFFICE TOOLS · BETA</span>
                        <h2>Thoughtful tools for<br />the work that moves you forward.</h2>
                        <p>Build a clear quotation, prepare a customer update, track tasks or organize incoming documents.</p>
                        <button onClick={() => setTool('quote')}>Start with a quote <span>→</span></button>
                    </div>
                    <div className="office-banner-art">
                        <div className="office-art-orbit orbit-one" />
                        <div className="office-art-orbit orbit-two" />
                        <div className="office-art-card"><span>QUOTE SUMMARY</span><strong>₹ 19,824.00</strong><small>Ready for review</small><i>✓</i></div>
                        <div className="office-art-stamp">ZB<br /><small>OFFICE</small></div>
                    </div>
                </div>
                <div className="office-section-heading">
                    <div><h2>Your workbench</h2><p>Purpose-built tools to keep everyday work moving.</p></div>
                    <span className="office-count">{String(TOOL_CARDS.length).padStart(2, '0')} TOOLS</span>
                </div>
                <div className="office-tool-cards">
                    {TOOL_CARDS.map(([id, iconClass, icon, meta, title, text]) => <button key={id} className="office-tool-card" onClick={() => setTool(id)}>
                        <span className={`office-card-icon ${iconClass}`}>{icon}</span>
                        <span className="office-card-meta">{meta}</span>
                        <strong>{title}</strong>
                        <p>{text}</p>
                        <span className="office-card-link">Open tool <b>→</b></span>
                    </button>)}
                </div>
                <div className="office-footnote"><span>◈</span> Made for careful work. Review every draft before sharing it with a client.</div>
            </> : null}

            {active === 'quote' ? <>
                <div className="office-print-head">
                    <strong>ZiGBoT</strong> · Quotation {quoteNo || ''}
                </div>
                <div className="office-heading-row">
                    <div>
                        <div className="office-eyebrow">FINANCE & SALES</div>
                        <h1>Quote builder</h1>
                        <p>Build a transparent estimate with clear line items and tax.</p>
                    </div>
                    <button className="office-primary" onClick={saveDraft}>{saved ? '✓ Saved' : 'Save draft'}</button>
                </div>
                <div className="office-quote-grid">
                    <div className="office-panel">
                        <div className="office-panel-head">
                            <div><h2>Quote details</h2><p>Set the client and describe the work.</p></div>
                            <span className="office-draft-tag">DRAFT</span>
                        </div>
                        <div className="office-quote-meta">
                            <label className="office-field-label">QUOTE NO.<input value={quoteNo} onChange={(e) => setQuoteNo(e.target.value)} placeholder="Q-2026-001" /></label>
                            <label className="office-field-label">DATE<input type="date" value={quoteDate} onChange={(e) => setQuoteDate(e.target.value)} /></label>
                        </div>
                        <label className="office-field-label">CLIENT / ORGANIZATION<input value={client} onChange={(e) => setClient(e.target.value)} placeholder="Company or client name" /></label>
                        <div className="office-line-head">
                            <span>LINE ITEMS</span>
                            <button onClick={addItem}>＋ Add item</button>
                        </div>
                        {items.map((row) => <div className="office-line-item" key={row.id}>
                            <input aria-label="Item description" value={row.name} onChange={(e) => changeItem(row.id, 'name', e.target.value)} />
                            <label>QTY<input type="number" min="0" value={row.qty} onChange={(e) => changeItem(row.id, 'qty', e.target.value)} /></label>
                            <label>RATE<input type="number" min="0" value={row.rate} onChange={(e) => changeItem(row.id, 'rate', e.target.value)} /></label>
                            <button aria-label="Remove line item" onClick={() => setItems((rows) => rows.filter((item) => item.id !== row.id))}>×</button>
                        </div>)}
                        <label className="office-field-label office-tax">TAX RATE (%)<input type="number" min="0" max="100" value={tax} onChange={(e) => setTax(e.target.value)} /></label>
                        <label className="office-field-label office-tax">NOTES / TERMS<textarea className="office-terms" rows="3" value={terms} onChange={(e) => setTerms(e.target.value)} placeholder="Payment terms, validity or delivery notes" /></label>
                    </div>
                    <div className="office-panel office-summary">
                        <div className="office-summary-top"><span className="office-summary-icon">▤</span><span>ESTIMATE SUMMARY</span></div>
                        <div className="office-summary-client">Prepared for <strong>{client || 'Your client'}</strong></div>
                        <div className="office-total-row"><span>Subtotal</span><strong>{money(totals.subtotal)}</strong></div>
                        <div className="office-total-row"><span>Tax ({tax || 0}%)</span><strong>{money(totals.taxAmount)}</strong></div>
                        <div className="office-total-final"><span>Total estimate</span><strong>{money(totals.total)}</strong></div>
                        {terms ? <p className="office-summary-terms">{terms}</p> : null}
                        <p>Amounts are calculated from the line items above. Review your tax rate and terms before sharing.</p>
                        <button onClick={() => window.print()}>Print / Save as PDF <span>↗</span></button>
                        <button className="office-summary-save" onClick={saveDraft}>{saved ? 'Saved to this browser ✓' : 'Save this draft'}</button>
                    </div>
                </div>
            </> : null}

            {active === 'contacts' ? <>
                <div className="office-heading-row">
                    <div>
                        <div className="office-eyebrow">CUSTOMER RELATIONSHIPS</div>
                        <h1>Contact book</h1>
                        <p>Keep a lightweight customer and supplier directory.</p>
                    </div>
                    <span className="office-count">{contacts.length} CONTACT{contacts.length === 1 ? '' : 'S'}</span>
                </div>
                <div className="office-contacts-grid">
                    <div className="office-panel">
                        <div className="office-panel-head">
                            <div><h2>Add a contact</h2><p>Contact details are saved only in this browser.</p></div>
                        </div>
                        <form onSubmit={(e) => {
                            e.preventDefault();
                            saveContacts([...contacts, { ...contactForm, id: Date.now(), name: contactForm.name.trim() }]);
                            setContactForm({ name: '', company: '', email: '', phone: '', optedIn: false });
                        }}>
                            <label className="office-field-label">NAME<input required value={contactForm.name} onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })} placeholder="Contact name" /></label>
                            <label className="office-field-label">COMPANY<input value={contactForm.company} onChange={(e) => setContactForm({ ...contactForm, company: e.target.value })} placeholder="Organization" /></label>
                            <label className="office-field-label">EMAIL<input type="email" value={contactForm.email} onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })} placeholder="name@company.com" /></label>
                            <label className="office-field-label">PHONE<input type="tel" value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })} placeholder="Phone number" /></label>
                            <label className="office-check"><input type="checkbox" checked={contactForm.optedIn} onChange={(e) => setContactForm({ ...contactForm, optedIn: e.target.checked })} /><span>This contact has given opt-in consent for messages.</span></label>
                            <button className="office-primary">Add contact</button>
                        </form>
                        <div className="office-campaign-divider" />
                        <div className="office-contact-import">
                            <label className="office-csv-upload">
                                <input type="file" accept=".csv,text/csv" onChange={(e) => { importContacts(e.target.files?.[0]); e.target.value = ''; }} />
                                <span>＋</span>
                                <strong>Import contacts CSV</strong>
                                <small>Columns: name, company, email, phone, opt_in</small>
                            </label>
                            {notice ? <span className="office-copy-notice" role="status">{notice}</span> : null}
                        </div>
                    </div>
                    <div className="office-panel">
                        <div className="office-panel-head">
                            <div><h2>Directory</h2><p>Customers, prospects and suppliers.</p></div>
                            <div className="office-contact-tools">
                                <button type="button" onClick={exportContacts} disabled={!contacts.length}>Export CSV</button>
                                <button type="button" onClick={useContactsInCampaign} disabled={!contacts.length}>Use in campaign</button>
                            </div>
                        </div>
                        {contacts.length > 1 ? <input className="office-search" aria-label="Search contacts" value={contactSearch} onChange={(e) => setContactSearch(e.target.value)} placeholder="Search name, company, email or phone" /> : null}
                        {visibleContacts.length ? visibleContacts.map((contact) => <div className="office-contact-row" key={contact.id}>
                            <span className="office-contact-avatar">{(contact.name || contact.email || contact.phone || '?').slice(0, 1).toUpperCase()}</span>
                            <span className="office-doc-name">
                                <strong>{contact.name || contact.email || contact.phone}</strong>
                                <small>{[contact.company, contact.email, contact.phone].filter(Boolean).join(' · ') || 'No additional details'}</small>
                            </span>
                            {contact.optedIn ? <span className="office-optin-tag">OPTED IN</span> : null}
                            <button className="office-contact-delete" onClick={() => saveContacts(contacts.filter((row) => row.id !== contact.id))} aria-label={`Remove ${contact.name || contact.email || contact.phone}`}>×</button>
                        </div>) : <div className="office-empty-intake">
                            <span>♙</span>
                            <strong>{contacts.length ? 'No matching contacts' : 'No contacts added yet'}</strong>
                            <p>{contacts.length ? 'Try a different search word.' : 'Add a customer or supplier to start your directory.'}</p>
                        </div>}
                    </div>
                </div>
            </> : null}

            {active === 'campaign' ? <>
                <div className="office-heading-row">
                    <div>
                        <div className="office-eyebrow">CUSTOMER SUCCESS</div>
                        <h1>Bulk campaigns</h1>
                        <p>Prepare personalized WhatsApp and email drafts from your opted-in audience.</p>
                    </div>
                    <button className="office-primary" onClick={saveDraft}>{saved ? '✓ Saved' : 'Save draft'}</button>
                </div>
                <div className="office-channel-switch" role="tablist" aria-label="Campaign channel">
                    <button role="tab" aria-selected={channel === 'whatsapp'} className={channel === 'whatsapp' ? 'active' : ''} onClick={() => { setChannel('whatsapp'); setAudience([]); setNotice(''); setSendResult(''); setSendError(''); setEmailConsent(false); }}>◉ WhatsApp</button>
                    <button role="tab" aria-selected={channel === 'email'} className={channel === 'email' ? 'active' : ''} onClick={() => { setChannel('email'); setAudience([]); setNotice(''); setSendResult(''); setSendError(''); setEmailConsent(false); }}>✉ Email</button>
                </div>
                <div className="office-campaign-grid">
                    <div className="office-panel">
                        <div className="office-panel-head">
                            <div><h2>1. Choose opted-in audience</h2><p>Import a CSV with {channel === 'email' ? 'email' : 'phone'}, name, and opt_in columns, or use your contact book.</p></div>
                            <span className="office-draft-tag">{optedIn.length} ELIGIBLE</span>
                        </div>
                        <label className="office-csv-upload">
                            <input type="file" accept=".csv,text/csv" onChange={(e) => { importAudience(e.target.files?.[0]); e.target.value = ''; }} />
                            <span>＋</span>
                            <strong>Import contact CSV</strong>
                            <small>Contacts without recorded opt-in are excluded from the export.</small>
                        </label>
                        <button type="button" className="office-secondary-btn" onClick={useContactsInCampaign}>Use opted-in contacts from contact book</button>
                        {audience.length ? <div className="office-audience-summary">{optedIn.length} opted-in of {audience.length} imported contacts will be included.</div> : null}
                        <div className="office-campaign-divider" />
                        <h2 className="office-campaign-subhead">2. Write your {channel === 'email' ? 'email' : 'WhatsApp'} message</h2>
                        {channel === 'email' ? <label className="office-field-label">SUBJECT<input value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)} placeholder="Email subject" /></label> : null}
                        <label className="office-field-label">MESSAGE<textarea className="office-bulk-message" rows="7" value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="Write your message. Personalize with {{name}}." /></label>
                        <p className="office-campaign-help">Use <code>{'{{name}}'}</code> to personalize each recipient’s draft.</p>
                        <div className="office-message-hint">Drafts only. Connect an authorized WhatsApp Business or email provider to send campaigns.</div>
                    </div>
                    <div className="office-panel office-preview">
                        <span className="office-preview-label">RECIPIENT PREVIEW</span>
                        <div className="office-preview-recipient">{channel === 'email' ? 'jordan@example.com' : '+91 90000 00000'} · Jordan</div>
                        {channel === 'email' ? <div className="office-preview-subject">{emailSubject}</div> : null}
                        <div className="office-chat-window">
                            <div className="office-chat-header">
                                <span>{channel === 'email' ? '✉' : '◉'}</span>
                                <div><strong>{channel === 'email' ? 'Email preview' : 'WhatsApp preview'}</strong><small>Personalized draft</small></div>
                            </div>
                            <div className="office-chat-bubble">{preview}</div>
                        </div>
                        <label className="office-field-label office-preview-name">PREVIEW NAME<input value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="Jordan" /></label>
                        <div className="office-export-count">{eligible.length} opted-in recipient{eligible.length === 1 ? '' : 's'}</div>
                        <button className="office-export-button" disabled={!eligible.length} onClick={exportCampaign}>Export personalized CSV ↓</button>
                        {notice ? <span className="office-copy-notice" role="status">{notice}</span> : null}
                        {channel === 'email' ? <div className="office-send-email">
                            <div className="office-campaign-divider" />
                            <h2 className="office-campaign-subhead">3. Send emails</h2>
                            <label className="office-check">
                                <input type="checkbox" checked={emailConsent} onChange={(e) => setEmailConsent(e.target.checked)} />
                                <span>I confirm every recipient gave opt-in consent for email.</span>
                            </label>
                            <button className="office-export-button" disabled={!eligible.length || !emailConsent || sending} onClick={sendEmails}>{sending ? 'Sending…' : `Send ${eligible.length} email${eligible.length === 1 ? '' : 's'}`}</button>
                            {sendResult ? <p className="office-send-ok" role="status">{sendResult}</p> : null}
                            {sendError ? <p className="office-send-error" role="alert">{sendError}</p> : null}
                            <p className="office-campaign-help">Sends through Resend from the server. Up to 50 recipients per send. The free plan allows 100 emails a day. Use <code>{'{{name}}'}</code> in the subject or message to personalize it.</p>
                        </div> : null}
                        <p className="office-campaign-help">Review the exported drafts before sending through your provider.</p>
                    </div>
                </div>
            </> : null}

            {active === 'documents' ? <>
                <div className="office-heading-row">
                    <div>
                        <div className="office-eyebrow">OPERATIONS</div>
                        <h1>Document intake</h1>
                        <p>Collect incoming files and make the next review step visible.</p>
                    </div>
                    {documents.length ? <button className="office-secondary-btn" onClick={() => saveDocuments([])}>Clear queue</button> : null}
                </div>
                <div className="office-panel office-intake">
                    <div className="office-panel-head">
                        <div><h2>Intake queue</h2><p>Files are not uploaded. Only file names and review status are kept in this browser.</p></div>
                        <span className="office-draft-tag">{documents.length} FILE{documents.length === 1 ? '' : 'S'}</span>
                    </div>
                    <label className="office-dropzone">
                        <input type="file" multiple onChange={(e) => {
                            const stamp = Date.now();
                            const selected = [...e.target.files].map((file, i) => ({ id: stamp + i, name: file.name, size: file.size, type: file.type || 'Document', status: DOC_STATUSES[0] }));
                            saveDocuments([...documents, ...selected]);
                            e.target.value = '';
                        }} />
                        <span className="office-upload-icon">↥</span>
                        <strong>Choose files to add to intake</strong>
                        <span>PDF, spreadsheets, images and office documents</span>
                        <small>Files are not uploaded or analyzed.</small>
                    </label>
                    {documents.length ? <div className="office-doc-list">
                        {documents.map((file, i) => <div className="office-doc-row" key={file.id ?? `${file.name}-${i}`}>
                            <span className="office-file-icon">▧</span>
                            <span className="office-doc-name"><strong>{file.name}</strong><small>{file.type || 'Document'} · {(file.size / 1024).toFixed(0)} KB</small></span>
                            <button
                                type="button"
                                className="office-review-status"
                                title="Change review status"
                                onClick={() => {
                                    const next = DOC_STATUSES[(DOC_STATUSES.indexOf(file.status || DOC_STATUSES[0]) + 1) % DOC_STATUSES.length];
                                    saveDocuments(documents.map((row, index) => index === i ? { ...row, status: next } : row));
                                }}
                            >{file.status || DOC_STATUSES[0]}</button>
                            <button aria-label={`Remove ${file.name}`} onClick={() => saveDocuments(documents.filter((_, index) => index !== i))}>×</button>
                        </div>)}
                    </div> : <div className="office-empty-intake">
                        <span>▤</span>
                        <strong>Your intake queue is clear</strong>
                        <p>Add documents to see them organized here.</p>
                    </div>}
                </div>
            </> : null}

            {active === 'tasks' ? <>
                <div className="office-heading-row">
                    <div>
                        <div className="office-eyebrow">DAILY WORK</div>
                        <h1>Task tracker</h1>
                        <p>Keep follow-ups, due dates and priorities in one simple list.</p>
                    </div>
                    <span className="office-count">{openTasks} OPEN · {tasks.length} TOTAL</span>
                </div>
                <div className="office-two-col">
                    <div className="office-panel">
                        <div className="office-panel-head">
                            <div><h2>Add a task</h2><p>Tasks are saved only in this browser.</p></div>
                        </div>
                        <form onSubmit={addTask}>
                            <label className="office-field-label">TASK<input required value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} placeholder="Follow up with a client" /></label>
                            <div className="office-quote-meta">
                                <label className="office-field-label">DUE DATE<input type="date" value={taskForm.due} onChange={(e) => setTaskForm({ ...taskForm, due: e.target.value })} /></label>
                                <label className="office-field-label">PRIORITY<select value={taskForm.priority} onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value })}><option>Low</option><option>Medium</option><option>High</option></select></label>
                            </div>
                            <button className="office-primary">Add task</button>
                        </form>
                    </div>
                    <div className="office-panel">
                        <div className="office-panel-head">
                            <div><h2>Your tasks</h2><p>Click the box when a task is done.</p></div>
                            {tasks.length ? <button type="button" className="office-link-btn" onClick={() => saveTasks([])}>Clear all</button> : null}
                        </div>
                        {tasks.length ? <div className="office-task-list">
                            {[...tasks].sort((a, b) => Number(a.done) - Number(b.done)).map((task) => <div className={`office-task-row ${task.done ? 'done' : ''}`} key={task.id}>
                                <label className="office-check">
                                    <input type="checkbox" checked={task.done} onChange={() => toggleTask(task.id)} aria-label={`Mark ${task.title} as done`} />
                                    <span>
                                        <strong>{task.title}</strong>
                                        <small>{[task.due ? `Due ${task.due}` : 'No due date', `${task.priority} priority`].join(' · ')}</small>
                                    </span>
                                </label>
                                <span className={`office-priority priority-${String(task.priority || 'Medium').toLowerCase()}`}>{task.priority}</span>
                                <button className="office-contact-delete" aria-label={`Remove ${task.title}`} onClick={() => saveTasks(tasks.filter((row) => row.id !== task.id))}>×</button>
                            </div>)}
                        </div> : <div className="office-empty-intake">
                            <span>✓</span>
                            <strong>No tasks yet</strong>
                            <p>Add a task to plan your next step.</p>
                        </div>}
                    </div>
                </div>
            </> : null}

            {active === 'notes' ? <>
                <div className="office-heading-row">
                    <div>
                        <div className="office-eyebrow">TEAM WORK</div>
                        <h1>Meeting notes</h1>
                        <p>Record decisions, attendees and action points in one place.</p>
                    </div>
                    <span className="office-count">{notes.length} NOTE{notes.length === 1 ? '' : 'S'}</span>
                </div>
                <div className="office-two-col">
                    <div className="office-panel">
                        <div className="office-panel-head">
                            <div><h2>New meeting note</h2><p>Notes are saved only in this browser.</p></div>
                        </div>
                        <form onSubmit={addNote}>
                            <label className="office-field-label">TITLE<input required value={noteForm.title} onChange={(e) => setNoteForm({ ...noteForm, title: e.target.value })} placeholder="Weekly project review" /></label>
                            <label className="office-field-label">DATE<input type="date" value={noteForm.date} onChange={(e) => setNoteForm({ ...noteForm, date: e.target.value })} /></label>
                            <label className="office-field-label">ATTENDEES<input value={noteForm.attendees} onChange={(e) => setNoteForm({ ...noteForm, attendees: e.target.value })} placeholder="Names, separated by commas" /></label>
                            <label className="office-field-label">NOTES<textarea className="office-bulk-message" required rows="6" value={noteForm.notes} onChange={(e) => setNoteForm({ ...noteForm, notes: e.target.value })} placeholder="Decisions, updates and action points" /></label>
                            <button className="office-primary">Save note</button>
                        </form>
                    </div>
                    <div className="office-panel">
                        <div className="office-panel-head">
                            <div><h2>Saved notes</h2><p>Newest notes appear first.</p></div>
                        </div>
                        {notes.length ? <div className="office-note-list">
                            {[...notes].reverse().map((note) => <article className="office-note" key={note.id}>
                                <div className="office-note-head">
                                    <strong>{note.title}</strong>
                                    <button className="office-contact-delete" aria-label={`Remove ${note.title}`} onClick={() => saveNotes(notes.filter((row) => row.id !== note.id))}>×</button>
                                </div>
                                <small>{[note.date, note.attendees ? `Attendees: ${note.attendees}` : ''].filter(Boolean).join(' · ')}</small>
                                <p>{note.notes}</p>
                            </article>)}
                        </div> : <div className="office-empty-intake">
                            <span>✎</span>
                            <strong>No meeting notes yet</strong>
                            <p>Save your first note to keep decisions and action points.</p>
                        </div>}
                    </div>
                </div>
            </> : null}

            <footer className="office-main-footer"><span>ZiGBoT Office Tools</span><span>Private drafts · Review before sharing</span></footer>
        </section>
    </div>;
}
