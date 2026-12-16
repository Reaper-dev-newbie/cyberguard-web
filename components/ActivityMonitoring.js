
'use client';

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

export default function ActivityMonitoring({ profile }) {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    async function loadLogs() {
      if (!profile?.business_id) {
        setError('Business account not found.');
        setLoading(false);
        return;
      }

      const { data, error } = await supabase
        .from('activity_logs')
        .select('id, user_id, action, entity, entity_id, created_at')
        .eq('business_id', profile.business_id)
        .order('created_at', { ascending: false })
        .limit(100);

      if (error) {
        setError(error.message);
      } else {
        const userIds = [...new Set((data || [])
          .map(log => log.user_id)
          .filter(Boolean))];

        let users = [];

        if (userIds.length) {
          const result = await supabase
            .from('profiles')
            .select('id, full_name')
            .eq('business_id', profile.business_id)
            .in('id', userIds);

          users = result.data || [];
        }

        const userMap = Object.fromEntries(
          users.map(user => [user.id, user.full_name])
        );

        setLogs((data || []).map(log => ({
          ...log,
          user_name: userMap[log.user_id] || 'Unknown user'
        })));
      }

      setLoading(false);
    }

    loadLogs();
  }, [profile?.business_id]);

  return (
    <div className="card">
      <h2>Activity Monitoring</h2>
      <p>Recent recorded activities within your business.</p>

      {loading && <p>Loading activities...</p>}
      {error && <p className="err">{error}</p>}

      {!loading && !error && logs.length === 0 && (
        <p>No activity records found.</p>
      )}

      {!loading && logs.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Action</th>
                <th>Entity</th>
                <th>Entity ID</th>
                <th>Date and Time</th>
              </tr>
            </thead>
            <tbody>
              {logs.map(log => (
                <tr key={log.id}>
                  <td>{log.user_name}</td>
                  <td>{log.action}</td>
                  <td>{log.entity || '-'}</td>
                  <td>{log.entity_id || '-'}</td>
                  <td>
                    {log.created_at
                      ? new Date(log.created_at).toLocaleString()
                      : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
