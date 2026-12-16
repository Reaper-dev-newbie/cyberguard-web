'use client';
import { useCallback, useEffect, useState } from 'react';
export function useQuery(build) {
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await build();
    if (error) setErr(error.message); else { setErr(''); setRows(data || []); }
  }, []); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  return { rows, err, load };
}
