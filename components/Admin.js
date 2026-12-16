'use client';
import { supabase } from '../lib/supabase';
import { useQuery } from '../lib/useQuery';

export default function Admin() {
  const biz = useQuery(() => supabase.from('businesses').select('*').order('created_at', { ascending: false }));
  const pays = useQuery(() => supabase.from('payments').select('*, businesses(name), subscription_plans(name)').order('created_at', { ascending: false }));

  async function setStatus(id, status) {
    const { error } = await supabase.rpc('set_business_status', { p_business: id, p_status: status });
    if (error) alert(error.message); biz.load();
  }
  async function approve(id) {
    const { error } = await supabase.rpc('approve_payment', { p_payment: id });
    if (error) alert(error.message); pays.load(); biz.load();
  }
  async function reject(id) { await supabase.from('payments').update({ status: 'rejected' }).eq('id', id); pays.load(); }
  async function proof(path) {
    const { data, error } = await supabase.storage.from('payment-proofs').createSignedUrl(path, 300);
    if (error) alert(error.message); else window.open(data.signedUrl, '_blank');
  }
  const cnt = (s) => biz.rows.filter(b => b.status === s).length;

  return <>
    <div className="grid">
      <div className="stat"><b>{biz.rows.length}</b>Businesses</div><div className="stat"><b>{cnt('pending')}</b>Pending</div>
      <div className="stat"><b>{cnt('active')}</b>Active</div><div className="stat"><b>{cnt('suspended')}</b>Suspended</div>
      <div className="stat"><b>{pays.rows.filter(p => p.status === 'awaiting_verification').length}</b>Payments to verify</div></div>
    <div className="card"><h3>Clients</h3><table><thead><tr><th>Business</th><th>Email</th><th>Status</th><th>Registered</th><th /></tr></thead>
      <tbody>{biz.rows.map(b => <tr key={b.id}><td>{b.name}</td><td>{b.email}</td><td>{b.status}</td><td>{new Date(b.created_at).toLocaleDateString()}</td>
        <td>{b.status === 'pending' && <><button className="btn green" onClick={() => setStatus(b.id, 'approved')}>Approve</button>{' '}
          <button className="btn red" onClick={() => setStatus(b.id, 'rejected')}>Reject</button></>}
          {['approved', 'active'].includes(b.status) && <button className="btn red" onClick={() => setStatus(b.id, 'suspended')}>Suspend</button>}
          {b.status === 'suspended' && <button className="btn green" onClick={() => setStatus(b.id, 'active')}>Reactivate</button>}</td></tr>)}</tbody></table></div>
    <div className="card"><h3>Payments</h3><table><thead><tr><th>Business</th><th>Plan</th><th>Amount</th><th>Ref</th><th>Status</th><th /></tr></thead>
      <tbody>{pays.rows.map(p => <tr key={p.id}><td>{p.businesses?.name}</td><td>{p.subscription_plans?.name}</td><td>₱{p.amount_php}</td><td>{p.manual_reference}</td><td>{p.status}</td>
        <td>{p.proof_path && <button className="btn gray" onClick={() => proof(p.proof_path)}>Proof</button>}{' '}
          {['awaiting_verification', 'pending'].includes(p.status) && <><button className="btn green" onClick={() => approve(p.id)}>Approve</button>{' '}
            <button className="btn red" onClick={() => reject(p.id)}>Reject</button></>}</td></tr>)}</tbody></table></div>
  </>;
}
