'use client';

import { useEffect, useMemo, useState } from 'react';

const starterItems = [{ id: 1, name: 'Consulting services', qty: 8, rate: 1250 }, { id: 2, name: 'Implementation & onboarding', qty: 1, rate: 6800 }];
const money = (n) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(n) || 0);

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
            setContacts(JSON.parse(localStorage.getItem('zigbot-office-contacts') || '[]'));
        } catch { /* Ignore invalid local drafts. */ }
    }, []);

    const saveDraft = () => {
        localStorage.setItem('zigbot-office-tools', JSON.stringify({ items, tax, client, campaign }));
        setSaved(true);
        setTimeout(() => setSaved(false), 2200);
    };
    const addItem = () => setItems((rows) => [...rows, { id: Date.now(), name: 'New line item', qty: 1, rate: 0 }]);
    const changeItem = (id, key, value) => setItems((rows) => rows.map((row) => row.id === id ? { ...row, [key]: value } : row));
    const setTool = (tool) => { setActive(tool); setNotice(''); };
    const nav = [['overview', 'Overview', '▦'], ['quote', 'BOQ & quotations', '▤'], ['contacts', 'Contacts', '♙'], ['campaign', 'Message studio', '✉'], ['documents', 'Document intake', '↥']];
    const saveContacts = (next) => { setContacts(next); localStorage.setItem('zigbot-office-contacts', JSON.stringify(next)); };
    const preview = campaign.replaceAll('{{name}}', recipient.trim() || 'there');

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
                    <button className="office-tool-card" onClick={() => setTool('campaign')}><span className="office-card-icon campaign-icon">✉</span><span className="office-card-meta">CUSTOMER SUCCESS</span><strong>Message studio</strong><p>Prepare a clear, personalized customer message for review.</p><span className="office-card-link">Open tool <b>→</b></span></button>
                    <button className="office-tool-card" onClick={() => setTool('documents')}><span className="office-card-icon document-icon">↥</span><span className="office-card-meta">OPERATIONS</span><strong>Document intake</strong><p>Organize incoming files and track the next review step.</p><span className="office-card-link">Open tool <b>→</b></span></button>
                </div><div className="office-footnote"><span>◈</span> Made for careful work. Review every draft before sharing it with a client.</div>
            </> : null}

            {active === 'quote' ? <><div className="office-heading-row"><div><div className="office-eyebrow">FINANCE & SALES</div><h1>Quote builder</h1><p>Build a transparent estimate with clear line items and tax.</p></div><button className="office-primary" onClick={saveDraft}>{saved ? '✓ Saved' : 'Save draft'}</button></div>
                <div className="office-quote-grid"><div className="office-panel"><div className="office-panel-head"><div><h2>Quote details</h2><p>Set the client and describe the work.</p></div><span className="office-draft-tag">DRAFT</span></div><label className="office-field-label">CLIENT / ORGANIZATION<input value={client} onChange={(e) => setClient(e.target.value)} placeholder="Company or client name"/></label><div className="office-line-head"><span>LINE ITEMS</span><button onClick={addItem}>＋ Add item</button></div>{items.map((row) => <div className="office-line-item" key={row.id}><input aria-label="Item description" value={row.name} onChange={(e) => changeItem(row.id, 'name', e.target.value)}/><label>QTY<input type="number" min="0" value={row.qty} onChange={(e) => changeItem(row.id, 'qty', e.target.value)}/></label><label>RATE<input type="number" min="0" value={row.rate} onChange={(e) => changeItem(row.id, 'rate', e.target.value)}/></label><button aria-label="Remove line item" onClick={() => setItems((rows) => rows.filter((item) => item.id !== row.id))}>×</button></div>)}<label className="office-field-label office-tax">TAX RATE (%)<input type="number" min="0" max="100" value={tax} onChange={(e) => setTax(e.target.value)}/></label></div>
                <div className="office-panel office-summary"><div className="office-summary-top"><span className="office-summary-icon">▤</span><span>ESTIMATE SUMMARY</span></div><div className="office-summary-client">Prepared for <strong>{client || 'Your client'}</strong></div><div className="office-total-row"><span>Subtotal</span><strong>{money(totals.subtotal)}</strong></div><div className="office-total-row"><span>Tax ({tax || 0}%)</span><strong>{money(totals.taxAmount)}</strong></div><div className="office-total-final"><span>Total estimate</span><strong>{money(totals.total)}</strong></div><p>Amounts are calculated from the line items above. Review your tax rate and terms before sharing.</p><button onClick={() => window.print()}>Print / Save as PDF <span>↗</span></button><button className="office-summary-save" onClick={saveDraft}>{saved ? 'Saved to this browser ✓' : 'Save this draft'}</button></div></div>
            </> : null}

            {active === 'contacts' ? <><div className="office-heading-row"><div><div className="office-eyebrow">CUSTOMER RELATIONSHIPS</div><h1>Contact book</h1><p>Keep a lightweight customer and supplier directory.</p></div><span className="office-count">{contacts.length} CONTACTS</span></div><div className="office-contacts-grid"><div className="office-panel"><div className="office-panel-head"><div><h2>Add a contact</h2><p>Contact details are saved only in this browser.</p></div></div><form onSubmit={(e) => { e.preventDefault(); saveContacts([...contacts, { ...contactForm, id: Date.now() }]); setContactForm({ name: '', company: '', email: '', phone: '' }); }}><label className="office-field-label">NAME<input required value={contactForm.name} onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })} placeholder="Contact name"/></label><label className="office-field-label">COMPANY<input value={contactForm.company} onChange={(e) => setContactForm({ ...contactForm, company: e.target.value })} placeholder="Organization"/></label><label className="office-field-label">EMAIL<input type="email" value={contactForm.email} onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })} placeholder="name@company.com"/></label><label className="office-field-label">PHONE<input type="tel" value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })} placeholder="Phone number"/></label><button className="office-primary">Add contact</button></form></div><div className="office-panel"><div className="office-panel-head"><div><h2>Directory</h2><p>Customers, prospects and suppliers.</p></div></div>{contacts.length ? contacts.map((contact) => <div className="office-contact-row" key={contact.id}><span className="office-contact-avatar">{contact.name.slice(0, 1).toUpperCase()}</span><span className="office-doc-name"><strong>{contact.name}</strong><small>{contact.company || contact.email || contact.phone || 'No additional details'}</small></span><button className="office-contact-delete" onClick={() => saveContacts(contacts.filter((row) => row.id !== contact.id))} aria-label={`Remove ${contact.name}`}>×</button></div>) : <div className="office-empty-intake"><span>♙</span><strong>No contacts added yet</strong><p>Add a customer or supplier to start your directory.</p></div>}</div></div></> : null}

            {active === 'campaign' ? <><div className="office-heading-row"><div><div className="office-eyebrow">CUSTOMER SUCCESS</div><h1>Message studio</h1><p>Compose a professional update and preview its personalization.</p></div><button className="office-primary" onClick={saveDraft}>{saved ? '✓ Saved' : 'Save draft'}</button></div><div className="office-message-grid"><div className="office-panel"><div className="office-panel-head"><div><h2>Message draft</h2><p>Use {'{{name}}'} where a recipient’s name should appear.</p></div><span className="office-draft-tag">PRIVATE DRAFT</span></div><label className="office-field-label">RECIPIENT PREVIEW<input value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="e.g. Jordan"/></label><label className="office-field-label office-message-label">MESSAGE<textarea rows="9" value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="Write a clear, helpful message…"/></label><div className="office-message-hint">Personalization is preview-only. This tool does not send messages.</div></div><div className="office-panel office-preview"><span className="office-preview-label">LIVE PREVIEW</span><div className="office-chat-window"><div className="office-chat-header"><span>◉</span><div><strong>Customer message</strong><small>Draft preview</small></div></div><div className="office-chat-bubble">{preview}</div><div className="office-preview-footer">Preview only · No message will be sent</div></div><button onClick={async () => { await navigator.clipboard.writeText(preview); setNotice('Message copied to clipboard.'); }}>{notice ? 'Copied ✓' : 'Copy message'}</button>{notice ? <span className="office-copy-notice">{notice}</span> : null}</div></div></> : null}

            {active === 'documents' ? <><div className="office-heading-row"><div><div className="office-eyebrow">OPERATIONS</div><h1>Document intake</h1><p>Collect incoming files and make the next review step visible.</p></div></div><div className="office-panel office-intake"><div className="office-panel-head"><div><h2>Intake queue</h2><p>Files remain in this browser session and are not uploaded.</p></div><span className="office-draft-tag">{documents.length} FILE{documents.length === 1 ? '' : 'S'}</span></div><label className="office-dropzone"><input type="file" multiple onChange={(e) => { const selected = [...e.target.files].map((file) => ({ name: file.name, size: file.size, type: file.type || 'Document' })); setDocuments((rows) => [...rows, ...selected]); e.target.value = ''; }}/><span className="office-upload-icon">↥</span><strong>Choose files to add to intake</strong><span>PDF, spreadsheets, images and office documents</span><small>Files are not uploaded or analyzed.</small></label>{documents.length ? <div className="office-doc-list">{documents.map((file, i) => <div className="office-doc-row" key={`${file.name}-${i}`}><span className="office-file-icon">▧</span><span className="office-doc-name"><strong>{file.name}</strong><small>{file.type || 'Document'} · {(file.size / 1024).toFixed(0)} KB</small></span><span className="office-review-status">Needs review</span><button aria-label={`Remove ${file.name}`} onClick={() => setDocuments((rows) => rows.filter((_, index) => index !== i))}>×</button></div>)}</div> : <div className="office-empty-intake"><span>▤</span><strong>Your intake queue is clear</strong><p>Add documents to see them organized here.</p></div>}</div></> : null}
            <footer className="office-main-footer"><span>ZiGBoT Office Tools</span><span>Private drafts · Review before sharing</span></footer>
        </section>
    </div>;
}
