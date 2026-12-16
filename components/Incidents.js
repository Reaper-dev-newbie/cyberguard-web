'use client';
import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useQuery } from '../lib/useQuery';

const STATUS = ['reported', 'under_investigation', 'containment_in_progress', 'recovery_in_progress', 'resolved', 'closed'];
const TYPES = ['Phishing', 'Ransomware', 'Lost/Stolen Device', 'Unauthorized Access', 'Data Disclosure', 'Malware', 'Other'];
const LEVELS = ['low', 'medium', 'high', 'critical'];
const PHASES = ['triage', 'contain_eradicate', 'recover', 'review'];
const nice = s => s.replaceAll('_', ' ');
const left = due => { const h = Math.floor((new Date(due) - Date.now()) / 36e5); return h < 0 ? 'Deadline passed' : `${h} hours left`; };
const opts = list => list.map(v => <option key={v} value={v}>{nice(v)}</option>);

export default function Incidents({ profile }) {
  const mgr = ['business_owner', 'business_admin'].includes(profile.role);
  const inc = useQuery(() => supabase.from('incidents').select('*').order('created_at', { ascending: false }));
  const acts = useQuery(() => supabase.from('incident_actions').select('*').order('created_at'));
  const assets = useQuery(() => supabase.from('assets').select('id, name'));
  const blank = { incident_type: TYPES[0], description: '', severity: 'medium', occurred_at: '', asset_id: '', may_involve_personal_data: false };
  const [f, setF] = useState(blank);
  const [msg, setMsg] = useState('');
  const set = (k, v) => setF({ ...f, [k]: v });

  async function report(e) {
    e.preventDefault();
    const { error } = await supabase.from('incidents').insert({ ...f, asset_id: f.asset_id || null,
      occurred_at: new Date(f.occurred_at).toISOString(), business_id: profile.business_id, reported_by: profile.id });
    setMsg(error ? error.message : 'Incident reported.'); if (!error) { setF(blank); inc.load(); }
  }
  async function update(id, patch) {
    const { error } = await supabase.from('incidents').update(patch).eq('id', id);
    setMsg(error ? error.message : 'Saved.'); inc.load();
  }
  async function addAction(e, incident_id) {
    e.preventDefault();
    const form = e.target;
    const { error } = await supabase.from('incident_actions').insert({ business_id: profile.business_id, incident_id,
      phase: form.phase.value, note: form.note.value, created_by: profile.id });
    if (error) setMsg(error.message); else { form.reset(); acts.load(); }
  }

  return <>
    <div className="card"><h3>Report an incident</h3>
      <form onSubmit={report}>
        <select value={f.incident_type} onChange={e => set('incident_type', e.target.value)}>{opts(TYPES)}</select>
        <label> When <input type="datetime-local" required value={f.occurred_at} onChange={e => set('occurred_at', e.target.value)} /></label>
        <select value={f.asset_id} onChange={e => set('asset_id', e.target.value)}><option value="">Affected asset (optional)</option>
          {assets.rows.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <textarea required rows={3} style={{ width: '100%' }} placeholder="What happened?" value={f.description} onChange={e => set('description', e.target.value)} />
        <label><input type="checkbox" checked={f.may_involve_personal_data} onChange={e => set('may_involve_personal_data', e.target.checked)} /> May involve personal data</label>{' '}
        <button className="btn">Submit</button></form></div>
    {msg && <p>{msg}</p>}
    {inc.rows.map(x => <div className="card" key={x.id}>
      <b>{x.incident_type}</b> <span className={`tag ${x.severity}`}>{x.severity}</span> · {nice(x.status)} · {new Date(x.occurred_at).toLocaleString()}
      <p>{x.description}</p>
      {x.may_involve_personal_data && !['resolved', 'closed'].includes(x.status) &&
        <p className="err">72-hour check: {left(x.privacy_review_due)}. Decide if the NPC and affected people must be notified.</p>}
      <ul>{acts.rows.filter(a => a.incident_id === x.id).map(a => <li key={a.id}>{nice(a.phase)}: {a.note}</li>)}</ul>
      {x.lessons_learned && <p><b>Lessons learned:</b> {x.lessons_learned}</p>}
      {mgr && <>
        <label>Severity <select value={x.severity} onChange={e => update(x.id, { severity: e.target.value })}>{opts(LEVELS)}</select></label>
        <label> Status <select value={x.status} onChange={e => update(x.id, { status: e.target.value })}>{opts(STATUS)}</select></label>
        {!x.may_involve_personal_data && <button className="btn gray" onClick={() => update(x.id, { may_involve_personal_data: true })}>Flag personal data</button>}
        <form onSubmit={e => addAction(e, x.id)}><select name="phase">{opts(PHASES)}</select>
          <input name="note" required placeholder="Action taken" /><button className="btn">Add action</button></form>
        <textarea placeholder="Cause and lessons learned (saves when you click away)" style={{ width: '100%' }} defaultValue={x.lessons_learned || ''}
          onBlur={e => e.target.value !== (x.lessons_learned || '') && update(x.id, { lessons_learned: e.target.value })} />
      </>}
    </div>)}
  </>;
}
