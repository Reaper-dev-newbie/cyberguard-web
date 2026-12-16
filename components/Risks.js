'use client';
import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useQuery } from '../lib/useQuery';

const THREATS = ['Phishing', 'Ransomware', 'Weak or Reused Passwords', 'Unpatched Software', 'Lost or Stolen Devices',
  'Insider Misuse', 'Third-Party Attacks', 'Accidental Data Disclosure'];
const REC = {
  'Phishing': 'Email filtering, phishing training, enable MFA',
  'Ransomware': 'Offline/3-2-1 backups, patching, endpoint protection, tested restore',
  'Weak or Reused Passwords': 'Password manager, minimum length policy, MFA',
  'Unpatched Software': 'Enable automatic updates, monthly patch review',
  'Lost or Stolen Devices': 'Full-disk encryption, remote wipe, screen lock',
  'Insider Misuse': 'Least-privilege access, access reviews, activity review',
  'Third-Party Attacks': 'Vendor security review, limit vendor access, contracts',
  'Accidental Data Disclosure': 'Data classification, sharing rules, privacy training' };

export default function Risks({ profile }) {
  const mgr = ['business_owner', 'business_admin'].includes(profile.role);
  const assets = useQuery(() => supabase.from('assets').select('*').order('created_at', { ascending: false }));
  const risks = useQuery(() => supabase.from('risks').select('*, assets(name)').order('score', { ascending: false }));
  const [a, setA] = useState({ name: '', category: 'Hardware', importance: 3 });
  const [r, setR] = useState({ asset_id: '', threat: THREATS[0], likelihood: 3, impact: 3, target_date: '', responsible_id: '' });
  const staff = useQuery(() => supabase.from('profiles').select('id, full_name'));
  const [msg, setMsg] = useState('');

  async function addAsset(e) {
    e.preventDefault();
    const { error } = await supabase.from('assets').insert({ ...a, importance: +a.importance, business_id: profile.business_id, owner_id: profile.id });
    setMsg(error ? error.message : ''); if (!error) { setA({ ...a, name: '' }); assets.load(); }
  }
  async function addRisk(e) {
    e.preventDefault();
    const score = r.likelihood * r.impact;
    const { error } = await supabase.from('risks').insert({ asset_id: r.asset_id, threat: r.threat, likelihood: +r.likelihood, impact: +r.impact,
      business_id: profile.business_id, responsible_id: r.responsible_id || profile.id, target_date: r.target_date || null, recommended_controls: score >= 10 ? REC[r.threat] : null });
    setMsg(error ? error.message : ''); if (!error) risks.load();
  }
  async function del(id) { await supabase.from('risks').delete().eq('id', id); risks.load(); }
  async function rerate(id, k, v) { const { error } = await supabase.from('risks').update({ [k]: +v }).eq('id', id); setMsg(error ? error.message : ''); risks.load(); }
  async function delAsset(id) { const { error } = await supabase.from('assets').delete().eq('id', id); setMsg(error ? error.message : ''); assets.load(); risks.load(); }
  const num = (k, st, fn) => <select value={st[k]} onChange={e => fn({ ...st, [k]: e.target.value })}>{[1, 2, 3, 4, 5].map(n => <option key={n}>{n}</option>)}</select>;

  return <>
    {mgr && <div className="card"><h3>Register asset</h3>
      <form onSubmit={addAsset}>
        <input required placeholder="Asset name" value={a.name} onChange={e => setA({ ...a, name: e.target.value })} />
        <select value={a.category} onChange={e => setA({ ...a, category: e.target.value })}>
          {['Hardware', 'Software', 'Data', 'Network', 'Cloud Service', 'People'].map(c => <option key={c}>{c}</option>)}</select>
        Importance {num('importance', a, setA)} <button className="btn">Add asset</button></form>
      {assets.rows.map(x => <span key={x.id}>{x.name} <button title="Deletes the asset and its risks" onClick={() => delAsset(x.id)}>×</button> </span>)}</div>}
    {mgr && <div className="card"><h3>Assess a risk (Risk = Likelihood × Impact)</h3>
      <form onSubmit={addRisk}>
        <select required value={r.asset_id} onChange={e => setR({ ...r, asset_id: e.target.value })}>
          <option value="">Select asset</option>{assets.rows.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <select value={r.threat} onChange={e => setR({ ...r, threat: e.target.value })}>{THREATS.map(t => <option key={t}>{t}</option>)}</select>
        Likelihood {num('likelihood', r, setR)} Impact {num('impact', r, setR)} <b>Score {r.likelihood * r.impact}</b>{' '}
        <label> Target <input type="date" value={r.target_date} onChange={e => setR({ ...r, target_date: e.target.value })} /></label>
        <select value={r.responsible_id} onChange={e => setR({ ...r, responsible_id: e.target.value })}><option value="">Responsible (me)</option>{staff.rows.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select>
        <button className="btn">Save risk</button></form></div>}
    {msg && <p className="err">{msg}</p>}
    <div className="card"><h3>Risk register</h3>
      <table><thead><tr><th>Asset</th><th>Threat</th><th>L×I</th><th>Level</th><th>Recommended controls</th>{mgr && <th />}</tr></thead>
        <tbody>{risks.rows.map(x => <tr key={x.id}><td>{x.assets?.name}</td><td>{x.threat}</td><td>{mgr ? ['likelihood', 'impact'].map(k => <select key={k} title={k} value={x[k]} onChange={e => rerate(x.id, k, e.target.value)}>{[1, 2, 3, 4, 5].map(n => <option key={n}>{n}</option>)}</select>) : `${x.likelihood}×${x.impact}`} = {x.score}</td>
          <td><span className={`tag ${x.level}`}>{x.level}</span></td><td>{x.recommended_controls || '-'}</td>
          {mgr && <td><button className="btn red" onClick={() => del(x.id)}>Delete</button></td>}</tr>)}</tbody></table></div>
  </>;
}
