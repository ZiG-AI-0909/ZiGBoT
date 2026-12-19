'use client';

import { useEffect, useMemo, useState } from 'react';

const starterItems = [{ id: 1, name: 'Consulting services', qty: 8, rate: 1250 }, { id: 2, name: 'Implementation & onboarding', qty: 1, rate: 6800 }];
const money = (n) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(n) || 0);
function csvCells(line) {
    const cells = []; let cell = ''; let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
        const char = line[i];
        if (char === '"' && line[i + 1] === '"' && quoted) { cell += '"'; i += 1; }
        else if (char === '"') quoted = !quoted;
        else if (char === ',' && !quoted) { cells.push(cell.trim()); cell = ''; }
        else cell += char;
    }
    cells.push(cell.trim()); return cells;
}
const isOptedIn = (value) => ['yes', 'true', '1', 'opted_in', 'subscribed'].includes(String(value || '').trim().toLowerCase());

export default function OfficeTools() {
    const [active, setActive] = useState('overview');
    const [items, setItems] = useState(starterItems);
    const [tax, setTax] = useState(18);
    const [client, setClient] = useState('Acme Industries');
    const [saved, setSaved] = useState(false);
    const [recipient, setRecipient] = useState('');
    const [campaign, setCampaign] = useState('Hello {{name}}, we’re sharing an update from our team. Reply to this message if you’d like to learn more.');
    const [documents, setDocuments] = useState([]);
    const [contacts, setContacts] = useState([]);
    const [contactForm, setContactForm] = useState({ name: '', company: '', email: '', phone: '' });
    const [channel, setChannel] = useState('whatsapp');
    const [audience, setAudience] = useState([]);
    const [emailSubject, setEmailSubject] = useState('An update from our team');
    const [notice, setNotice] = useState('');
    const totals = useMemo(() => {
        const subtotal = items.reduce((sum, row) => sum + (Number(row.qty) || 0) * (Number(row.rate) || 0), 0);
        const taxAmount = subtotal * (Number(tax) || 0) / 100;
        return { subtotal, taxAmount, total: subtotal + taxAmount };
    }, [items, tax]);

    useEffect(() => {
        try {
            const data = JSON.parse(localStorage.getItem('zigbot-office-tools') || 'null');
            if (data?.items) setItems(data.items);
            if (data?.tax != null) setTax(data.tax);
            if (data?.client) setClient(data.client);
            if (data?.campaign) setCampaign(data.campaign);
            if (data?.channel) setChannel(data.channel);
            if (data?.emailSubject) setEmailSubject(data.emailSubject);
            setContacts(JSON.parse(localStorage.getItem('zigbot-office-contacts') || '[]'));
        } catch { /* Ignore invalid local drafts. */ }
    }, []);

    const saveDraft = () => {
        localStorage.setItem('zigbot-office-tools', JSON.stringify({ items, tax, client, campaign, channel, emailSubject }));
        setSaved(true);
        setTimeout(() => setSaved(false), 2200);
    };
    const addItem = () => setItems((rows) => [...rows, { id: Date.now(), name: 'New line item', qty: 1, rate: 0 }]);
    const changeItem = (id, key, value) => setItems((rows) => rows.map((row) => row.id === id ? { ...row, [key]: value } : row));
    const setTool = (tool) => { setActive(tool); setNotice(''); };
    const nav = [['overview', 'Overview', '▦'], ['quote', 'BOQ & quotations', '▤'], ['contacts', 'Contacts', '♙'], ['campaign', 'Bulk campaigns', '✉'], ['documents', 'Document intake', '↥']];
    const saveContacts = (next) => { setContacts(next); localStorage.setItem('zigbot-office-contacts', JSON.stringify(next)); };
    const preview = campaign.replaceAll('{{name}}', recipient.trim() || 'there');
    const optedIn = audience.filter((row) => row.optedIn);
    const importAudience = async (file) => {
        if (!file) return;
        const lines = (await file.text()).split(/\r?\n/).filter((line) => line.trim());
        if (lines.length < 2) { setNotice('Add a header row and at least one contact to your CSV.'); return; }
        const headers = csvCells(lines[0]).map((header) => header.toLowerCase().replace(/[^a-z0-9]/g, ''));
        const index = (...keys) => headers.findIndex((header) => keys.includes(header));
        const nameIndex = index('name', 'firstname', 'fullname');
        const emailIndex = index('email', 'emailaddress');
        const phoneIndex = index('phone', 'phonenumber', 'mobile', 'whatsapp');
        const consentIndex = index('optin', 'consent', 'subscribed', 'whatsappoptin', 'emailoptin');
        if (consentIndex < 0 || (channel === 'email' ? emailIndex < 0 : phoneIndex < 0)) {
            setNotice(`CSV needs ${channel === 'email' ? 'email' : 'phone'} and an opt_in/consent column.`); return;
        }
        const parsed = lines.slice(1).map((line) => csvCells(line)).map((cells, id) => ({
            id, name: nameIndex < 0 ? '' : cells[nameIndex] || '',
            email: emailIndex < 0 ? '' : cells[emailIndex] || '',
            phone: phoneIndex < 0 ? '' : cells[phoneIndex] || '',
            optedIn: isOptedIn(cells[consentIndex])
        })).filter((row) => channel === 'email' ? row.email : row.phone);
        setAudience(parsed); setNotice(`Imported ${parsed.length} contacts; ${parsed.filter((row) => row.optedIn).length} have recorded opt-in.`);
    };
    const exportCampaign = () => {
        const esc = (value) => `"${String(value || '').replaceAll('"', '""')}"`;
        const rows = optedIn.map((row) => [row.name, channel === 'email' ? row.email : row.phone, channel === 'email' ? emailSubject : '', campaign.replaceAll('{{name}}', row.name || 'there')]);
        const csv = [['name', channel === 'email' ? 'email' : 'phone', 'subject', 'message'], ...rows].map((row) => row.map(esc).join(',')).join('\r\n');
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const link = document.createElement('a'); link.href = url; link.download = `zigbot-${channel}-campaign-drafts.csv`; link.click(); URL.revokeObjectURL(url);
    };

    return <div className="office-layout">
        <aside className="office-sidebar"><div className="office-workspace-label">WORKSPACE</div><div className="office-workspace"><span className="office-workspace-icon">O</span><span><strong>Office workspace</strong><small>Business operations</small></span><span className="office-chevron">⌄</span></div>
            <div className="office-workspace-label office-tools-label">TOOLS</div><nav aria-label="Office tools">{nav.map(([id, label, icon]) => <button key={id} className={`office-nav-item ${active === id ? 'selected' : ''}`} onClick={() => setTool(id)}><span className="office-nav-icon">{icon}</span>{label}{id === 'quote' ? <span className="office-nav-count">NEW</span> : null}</button>)}</nav>
            <div className="office-sidebar-note"><span className="office-lock">♧</span><strong>Your work, kept local</strong><p>Drafts and documents stay in this browser. No messages are sent.</p></div>
        </aside>
        <section className="office-main">
            <div className="office-crumb">Workspace <span>/</span> {nav.find((item) => item[0] === active)?.[1]}</div>
            {active === 'overview' ? <>
                <div className="office-heading-row"><div><div className="office-eyebrow">TUESDAY, 15 DECEMBER 2026</div><h1>Good afternoon.</h1><p>Bring your day’s business workflows into one calm workspace.</p></div><button className="office-primary" onClick={() => setTool('quote')}>＋ Create a quote</button></div>
                <div className="office-banner"><div className="office-banner-copy"><span className="office-banner-kicker">OFFICE TOOLS · BETA</span><h2>Thoughtful tools for<br/>the work that moves you forward.</h2><p>Build a clear quotation, prepare a customer update or organize incoming documents.</p><button onClick={() => setTool('quote')}>Start with a quote <span>→</span></button></div><div className="office-banner-art"><div className="office-art-orbit orbit-one"/><div className="office-art-orbit orbit-two"/><div className="office-art-card"><span>QUOTE SUMMARY</span><strong>₹ 19,824.00</strong><small>Ready for review</small><i>✓</i></div><div className="office-art-stamp">ZB<br/><small>OFFICE</small></div></div></div>
                <div className="office-section-heading"><div><h2>Your workbench</h2><p>Purpose-built tools to keep everyday work moving.</p></div><span className="office-count">04 TOOLS</span></div>
                <div className="office-tool-cards">
                    <button className="office-tool-card" onClick={() => setTool('quote')}><span className="office-card-icon quote-icon">▤</span><span className="office-card-meta">FINANCE & SALES</span><strong>Quote builder</strong><p>Turn line items into a client-ready quote with tax calculations.</p><span className="office-card-link">Open tool <b>→</b></span></button>
                    <button className="office-tool-card" onClick={() => setTool('contacts')}><span className="office-card-icon contact-icon">♙</span><span className="office-card-meta">CUSTOMER RELATIONSHIPS</span><strong>Contact book</strong><p>Keep customer and supplier details organized in this browser.</p><span className="office-card-link">Open tool <b>→</b></span></button>
                    <button className="office-tool-card" onClick={() => setTool('campaign')}><span className="office-card-icon campaign-icon">✉</span><span className="office-card-meta">CUSTOMER SUCCESS</span><strong>Bulk campaigns</strong><p>Prepare personalized WhatsApp or email drafts for opted-in contacts.</p><span className="office-card-link">Open tool <b>→</b></span></button>
                    <button className="office-tool-card" onClick={() => setTool('documents')}><span className="office-card-icon document-icon">↥</span><span className="office-card-meta">OPERATIONS</span><strong>Document intake</strong><p>Organize incoming files and track the next review step.</p><span className="office-card-link">Open tool <b>→</b></span></button>
                </div><div className="office-footnote"><span>◈</span> Made for careful work. Review every draft before sharing it with a client.</div>
            </> : null}

            {active === 'quote' ? <><div className="office-heading-row"><div><div className="office-eyebrow">FINANCE & SALES</div><h1>Quote builder</h1><p>Build a transparent estimate with clear line items and tax.</p></div><button className="office-primary" onClick={saveDraft}>{saved ? '✓ Saved' : 'Save draft'}</button></div>
                <div className="office-quote-grid"><div className="office-panel"><div className="office-panel-head"><div><h2>Quote details</h2><p>Set the client and describe the work.</p></div><span className="office-draft-tag">DRAFT</span></div><label className="office-field-label">CLIENT / ORGANIZATION<input value={client} onChange={(e) => setClient(e.target.value)} placeholder="Company or client name"/></label><div className="office-line-head"><span>LINE ITEMS</span><button onClick={addItem}>＋ Add item</button></div>{items.map((row) => <div className="office-line-item" key={row.id}><input aria-label="Item description" value={row.name} onChange={(e) => changeItem(row.id, 'name', e.target.value)}/><label>QTY<input type="number" min="0" value={row.qty} onChange={(e) => changeItem(row.id, 'qty', e.target.value)}/></label><label>RATE<input type="number" min="0" value={row.rate} onChange={(e) => changeItem(row.id, 'rate', e.target.value)}/></label><button aria-label="Remove line item" onClick={() => setItems((rows) => rows.filter((item) => item.id !== row.id))}>×</button></div>)}<label className="office-field-label office-tax">TAX RATE (%)<input type="number" min="0" max="100" value={tax} onChange={(e) => setTax(e.target.value)}/></label></div>
                <div className="office-panel office-summary"><div className="office-summary-top"><span className="office-summary-icon">▤</span><span>ESTIMATE SUMMARY</span></div><div className="office-summary-client">Prepared for <strong>{client || 'Your client'}</strong></div><div className="office-total-row"><span>Subtotal</span><strong>{money(totals.subtotal)}</strong></div><div className="office-total-row"><span>Tax ({tax || 0}%)</span><strong>{money(totals.taxAmount)}</strong></div><div className="office-total-final"><span>Total estimate</span><strong>{money(totals.total)}</strong></div><p>Amounts are calculated from the line items above. Review your tax rate and terms before sharing.</p><button onClick={() => window.print()}>Print / Save as PDF <span>↗</span></button><button className="office-summary-save" onClick={saveDraft}>{saved ? 'Saved to this browser ✓' : 'Save this draft'}</button></div></div>
            </> : null}

            {active === 'contacts' ? <><div className="office-heading-row"><div><div className="office-eyebrow">CUSTOMER RELATIONSHIPS</div><h1>Contact book</h1><p>Keep a lightweight customer and supplier directory.</p></div><span className="office-count">{contacts.length} CONTACTS</span></div><div className="office-contacts-grid"><div className="office-panel"><div className="office-panel-head"><div><h2>Add a contact</h2><p>Contact details are saved only in this browser.</p></div></div><form onSubmit={(e) => { e.preventDefault(); saveContacts([...contacts, { ...contactForm, id: Date.now() }]); setContactForm({ name: '', company: '', email: '', phone: '' }); }}><label className="office-field-label">NAME<input required value={contactForm.name} onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })} placeholder="Contact name"/></label><label className="office-field-label">COMPANY<input value={contactForm.company} onChange={(e) => setContactForm({ ...contactForm, company: e.target.value })} placeholder="Organization"/></label><label className="office-field-label">EMAIL<input type="email" value={contactForm.email} onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })} placeholder="name@company.com"/></label><label className="office-field-label">PHONE<input type="tel" value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })} placeholder="Phone number"/></label><button className="office-primary">Add contact</button></form></div><div className="office-panel"><div className="office-panel-head"><div><h2>Directory</h2><p>Customers, prospects and suppliers.</p></div></div>{contacts.length ? contacts.map((contact) => <div className="office-contact-row" key={contact.id}><span className="office-contact-avatar">{contact.name.slice(0, 1).toUpperCase()}</span><span className="office-doc-name"><strong>{contact.name}</strong><small>{contact.company || contact.email || contact.phone || 'No additional details'}</small></span><button className="office-contact-delete" onClick={() => saveContacts(contacts.filter((row) => row.id !== contact.id))} aria-label={`Remove ${contact.name}`}>×</button></div>) : <div className="office-empty-intake"><span>♙</span><strong>No contacts added yet</strong><p>Add a customer or supplier to start your directory.</p></div>}</div></div></> : null}

            {active === 'campaign' ? <><div className="office-heading-row"><div><div className="office-eyebrow">CUSTOMER SUCCESS</div><h1>Bulk campaigns</h1><p>Prepare personalized WhatsApp and email drafts from your opted-in audience.</p></div><button className="office-primary" onClick={saveDraft}>{saved ? '✓ Saved' : 'Save draft'}</button></div><div className="office-channel-switch" role="tablist" aria-label="Campaign channel"><button role="tab" aria-selected={channel === 'whatsapp'} className={channel === 'whatsapp' ? 'active' : ''} onClick={() => { setChannel('whatsapp'); setAudience([]); setNotice(''); }}>◉ WhatsApp</button><button role="tab" aria-selected={channel === 'email'} className={channel === 'email' ? 'active' : ''} onClick={() => { setChannel('email'); setAudience([]); setNotice(''); }}>✉ Email</button></div><div className="office-campaign-grid"><div className="office-panel"><div className="office-panel-head"><div><h2>1. Choose opted-in audience</h2><p>Import a CSV with {channel === 'email' ? 'email' : 'phone'}, name, and opt_in columns.</p></div><span className="office-draft-tag">{optedIn.length} ELIGIBLE</span></div><label className="office-csv-upload"><input type="file" accept=".csv,text/csv" onChange={(e) => { importAudience(e.target.files?.[0]); e.target.value = ''; }}/><span>＋</span><strong>Import contact CSV</strong><small>Contacts without recorded opt-in are excluded from the export.</small></label>{audience.length ? <div className="office-audience-summary">{optedIn.length} opted-in of {audience.length} imported contacts will be included.</div> : null}<div className="office-campaign-divider"/><h2 className="office-campaign-subhead">2. Write your {channel === 'email' ? 'email' : 'WhatsApp'} message</h2>{channel === 'email' ? <label className="office-field-label">SUBJECT<input value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)} placeholder="Email subject"/></label> : null}<label className="office-field-label">MESSAGE<textarea className="office-bulk-message" rows="7" value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="Write your message. Personalize with {{name}}."/></label><p className="office-campaign-help">Use <code>{'{{name}}'}</code> to personalize each recipient’s draft.</p><div className="office-message-hint">Drafts only. Connect an authorized WhatsApp Business or email provider to send campaigns.</div></div><div className="office-panel office-preview"><span className="office-preview-label">RECIPIENT PREVIEW</span><div className="office-preview-recipient">{channel === 'email' ? 'jordan@example.com' : '+91 90000 00000'} · Jordan</div>{channel === 'email' ? <div className="office-preview-subject">{emailSubject}</div> : null}<div className="office-chat-window"><div className="office-chat-header"><span>{channel === 'email' ? '✉' : '◉'}</span><div><strong>{channel === 'email' ? 'Email preview' : 'WhatsApp preview'}</strong><small>Personalized draft</small></div></div><div className="office-chat-bubble">{preview}</div></div><div className="office-export-count">{optedIn.length} opted-in recipients</div><button className="office-export-button" disabled={!optedIn.length} onClick={exportCampaign}>Export personalized CSV ↓</button>{notice ? <span className="office-copy-notice" role="status">{notice}</span> : null}<p className="office-campaign-help">Review the exported drafts before sending through your provider.</p></div></div></> : null}

            {active === 'documents' ? <><div className="office-heading-row"><div><div className="office-eyebrow">OPERATIONS</div><h1>Document intake</h1><p>Collect incoming files and make the next review step visible.</p></div></div><div className="office-panel office-intake"><div className="office-panel-head"><div><h2>Intake queue</h2><p>Files remain in this browser session and are not uploaded.</p></div><span className="office-draft-tag">{documents.length} FILE{documents.length === 1 ? '' : 'S'}</span></div><label className="office-dropzone"><input type="file" multiple onChange={(e) => { const selected = [...e.target.files].map((file) => ({ name: file.name, size: file.size, type: file.type || 'Document' })); setDocuments((rows) => [...rows, ...selected]); e.target.value = ''; }}/><span className="office-upload-icon">↥</span><strong>Choose files to add to intake</strong><span>PDF, spreadsheets, images and office documents</span><small>Files are not uploaded or analyzed.</small></label>{documents.length ? <div className="office-doc-list">{documents.map((file, i) => <div className="office-doc-row" key={`${file.name}-${i}`}><span className="office-file-icon">▧</span><span className="office-doc-name"><strong>{file.name}</strong><small>{file.type || 'Document'} · {(file.size / 1024).toFixed(0)} KB</small></span><span className="office-review-status">Needs review</span><button aria-label={`Remove ${file.name}`} onClick={() => setDocuments((rows) => rows.filter((_, index) => index !== i))}>×</button></div>)}</div> : <div className="office-empty-intake"><span>▤</span><strong>Your intake queue is clear</strong><p>Add documents to see them organized here.</p></div>}</div></> : null}
            <footer className="office-main-footer"><span>ZiGBoT Office Tools</span><span>Private drafts · Review before sharing</span></footer>
        </section>
    </div>;
}
