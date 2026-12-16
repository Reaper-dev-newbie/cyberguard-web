'use client';
import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useQuery } from '../lib/useQuery';

export default function Billing({ profile, business, onChange }) {
  const plans = useQuery(() => supabase.from('subscription_plans').select('*').eq('is_active', true).order('price_php'));
  const pays = useQuery(() => supabase.from('payments').select('*, subscription_plans(name)').order('created_at', { ascending: false }));
  const subs = useQuery(() => supabase.from('subscriptions').select('*, subscription_plans(name)').order('expires_at', { ascending: false }));
  const [f, setF] = useState({ plan_id: '', method: 'bank_transfer', ref: '', file: null });
  const [msg, setMsg] = useState('');
  const owner = profile.role === 'business_owner';
  const canPay = owner && business && ['approved', 'active'].includes(business.status);

  async function submit(e) {
    e.preventDefault(); setMsg('');
    const plan = plans.rows.find(p => p.id === f.plan_id);
    let proof_path = null;
    if (f.file) {
      proof_path = `${business.id}/${Date.now()}-${f.file.name.replace(/[^\w.-]/g, '_')}`;
      const up = await supabase.storage.from('payment-proofs').upload(proof_path, f.file);
      if (up.error) return setMsg(up.error.message);
    }
    const { error } = await supabase.from('payments').insert({ business_id: business.id, plan_id: plan.id, method: f.method,
      amount_php: plan.price_php, status: 'awaiting_verification', manual_reference: f.ref, proof_path });
    if (error) return setMsg(error.message);
    setMsg('Payment submitted. Your subscription activates after the admin verifies it.'); pays.load();
  }

  return <>
    {!canPay && owner && <div className="card">You can subscribe once the Super Admin approves your registration.</div>}
    {canPay && <div className="card"><h3>Subscribe / Renew (manual payment)</h3>
      <form onSubmit={submit}>
        <select required value={f.plan_id} onChange={e => setF({ ...f, plan_id: e.target.value })}>
          <option value="">Select plan</option>
          {plans.rows.map(p => <option key={p.id} value={p.id}>{p.name} - ₱{p.price_php} / {p.duration_days} days, {p.max_employees} employees</option>)}</select>
        <select value={f.method} onChange={e => setF({ ...f, method: e.target.value })}>
          <option value="bank_transfer">Bank transfer</option><option value="ewallet">E-wallet</option></select>
        <input required placeholder="Transaction reference" value={f.ref} onChange={e => setF({ ...f, ref: e.target.value })} />
        <input type="file" accept="image/*,.pdf" onChange={e => setF({ ...f, file: e.target.files[0] })} />
        <button className="btn">Submit payment</button></form>
      <small>Online payment (PayMongo) is not connected yet; it needs your PayMongo keys and a server-side webhook.</small>
      {msg && <p>{msg}</p>}</div>}
    <div className="card"><h3>Subscriptions</h3><table><tbody>{subs.rows.map(s =>
      <tr key={s.id}><td>{s.subscription_plans?.name}</td><td>{s.status}</td><td>until {new Date(s.expires_at).toLocaleDateString()}</td></tr>)}</tbody></table></div>
    <div className="card"><h3>Payment history</h3><table><tbody>{pays.rows.map(p =>
      <tr key={p.id}><td>{new Date(p.created_at).toLocaleDateString()}</td><td>{p.subscription_plans?.name}</td><td>₱{p.amount_php}</td><td>{p.method}</td><td>{p.status}</td></tr>)}</tbody></table></div>
  </>;
}
