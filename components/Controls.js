'use client';
import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useQuery } from '../lib/useQuery';

const CATS = ['Password Security', 'Multi-Factor Authentication', 'Data Backup', 'Software Updates', 'Access Control',
  'Device Security', 'Antivirus Protection', 'Data Protection', 'Employee Security Practices'];

export default function Controls({ profile }) {
  const mgr = ['business_owner', 'business_admin'].includes(profile.role);
  const ctl = useQuery(() => supabase.from('security_controls').select('*').order('due_date'));
  const staff = useQuery(() => supabase.from('profiles').select('id, full_name'));
  const [f, setF] = useState({ category: CATS[0], title: '', due_date: '', assigned_to: '' });
  const [msg, setMsg] = useState('');

  async function add(e) {
    e.preventDefault();
    const { error } = await supabase.from('security_controls').insert({ business_id: profile.business_id, category: f.category,
      title: f.title, due_date: f.due_date || null, assigned_to: f.assigned_to || null });
    setMsg(error ? error.message : ''); if (!error) { setF({ ...f, title: '' }); ctl.load(); }
  }
  async function setStatus(id, status) {
    await supabase.from('security_controls').update({ status, completed_at: status === 'completed' ? new Date().toISOString() : null }).eq('id', id);
    ctl.load();
  }
  async function addDefaults() {
    const list = [['Password Security', 'Use unique, strong passwords'], ['Multi-Factor Authentication', 'Turn on MFA for email and banking'], ['Data Backup', 'Keep an offline backup and test it'], ['Software Updates', 'Turn on automatic updates'], ['Access Control', 'Remove access that is no longer needed']];
    const rows = list.filter(([, t]) => !ctl.rows.some(x => x.title === t)).map(([category, title]) => ({ business_id: profile.business_id, category, title }));
    if (rows.length) { const { error } = await supabase.from('security_controls').insert(rows); setMsg(error ? error.message : ''); ctl.load(); }
  }
  const today = new Date().toISOString().slice(0, 10);
  const shown = (x) => x.status !== 'completed' && x.due_date && x.due_date < today ? 'overdue' : x.status;
  const name = (id) => staff.rows.find(s => s.id === id)?.full_name || '-';

  return <>
    {mgr && <div className="card"><h3>Add security control</h3>
      <form onSubmit={add}>
        <select value={f.category} onChange={e => setF({ ...f, category: e.target.value })}>{CATS.map(c => <option key={c}>{c}</option>)}</select>
        <input required placeholder="Task / control" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} />
        <input type="date" value={f.due_date} onChange={e => setF({ ...f, due_date: e.target.value })} />
        <select value={f.assigned_to} onChange={e => setF({ ...f, assigned_to: e.target.value })}>
          <option value="">Assign to…</option>{staff.rows.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select>
        <button className="btn">Add</button></form>{msg && <p className="err">{msg}</p>}</div>}
    <div className="card"><h3>Control checklist</h3>
      {mgr && <button className="btn" onClick={addDefaults}>Add recommended safeguards</button>}
      <table><thead><tr><th>Category</th><th>Task</th><th>Assigned</th><th>Due</th><th>Status</th></tr></thead>
        <tbody>{ctl.rows.map(x => <tr key={x.id}><td>{x.category}</td><td>{x.title}</td><td>{name(x.assigned_to)}</td><td>{x.due_date || '-'}</td>
          <td>{mgr || x.assigned_to === profile.id
            ? <select value={x.status} onChange={e => setStatus(x.id, e.target.value)}>{['not_started', 'in_progress', 'completed'].map(s => <option key={s}>{s}</option>)}</select> : x.status}
            {shown(x) === 'overdue' && <span className="tag critical" style={{ marginLeft: 6 }}>overdue</span>}</td></tr>)}</tbody></table></div>
  </>;
}
