'use client';
import { supabase } from '../lib/supabase';
import { useQuery } from '../lib/useQuery';

export default function Reports() {
  const risks = useQuery(() => supabase.from('risks').select('*, assets(name)').order('score', { ascending: false }));
  const inc = useQuery(() => supabase.from('incidents').select('*').not('status', 'in', '(resolved,closed)'));
  const staff = useQuery(() => supabase.from('profiles').select('id, full_name'));
  const done = useQuery(() => supabase.from('training_progress').select('user_id').eq('completed', true));
  const mods = useQuery(() => supabase.from('training_modules').select('id'));
  return <div className="card">
    <button className="btn noprint" onClick={() => window.print()}>Print / Save as PDF</button>
    <h2>Security report · {new Date().toLocaleDateString()}</h2>
    <h3>Risks</h3><ul>{risks.rows.map(r => <li key={r.id}>{r.assets?.name}: {r.threat} ({r.level}, {r.score})</li>)}</ul>
    <h3>Open incidents</h3><ul>{inc.rows.map(i => <li key={i.id}>{i.incident_type} ({i.severity})</li>)}</ul>
    <h3>Training status</h3><ul>{staff.rows.map(s => <li key={s.id}>{s.full_name}: {done.rows.filter(d => d.user_id === s.id).length} of {mods.rows.length} lessons</li>)}</ul>
  </div>;
}
