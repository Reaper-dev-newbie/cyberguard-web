
'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../lib/supabase';

import Risks from '../../components/Risks';
import Incidents from '../../components/Incidents';
import Controls from '../../components/Controls';
import Reports from '../../components/Reports';
import Admin from '../../components/Admin';
import ActivityMonitoring from '../../components/ActivityMonitoring';
import AwarenessCenter from '../../components/AwarenessCenter';

// ==========================================
// OVERVIEW
// Displays statistics belonging to this business.
// ==========================================

function Overview({ profile }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;

    async function loadOverview() {
      if (!profile?.business_id) {
        setError('Business information not found.');
        return;
      }

      const businessId = profile.business_id;

      const [risks, incidents, controls, assets] = await Promise.all([
        supabase
          .from('risks')
          .select('level')
          .eq('business_id', businessId),

        supabase
          .from('incidents')
          .select('status')
          .eq('business_id', businessId),

        supabase
          .from('security_controls')
          .select('status')
          .eq('business_id', businessId),

        supabase
          .from('assets')
          .select('id', { count: 'exact', head: true })
          .eq('business_id', businessId)
      ]);

      const results = [risks, incidents, controls, assets];
      const failed = results.find(result => result.error);

      if (failed) {
        if (mounted) setError(failed.error.message);
        return;
      }

      const count = (data, condition) =>
        (data || []).filter(condition).length;

      const riskData = risks.data || [];
      const incidentData = incidents.data || [];
      const controlData = controls.data || [];

      if (!mounted) return;

      setStats({
        assets: assets.count || 0,

        low: count(riskData, x => x.level === 'low'),
        moderate: count(riskData, x => x.level === 'moderate'),
        high: count(riskData, x => x.level === 'high'),
        critical: count(riskData, x => x.level === 'critical'),

        open: count(
          incidentData,
          x => !['resolved', 'closed'].includes(x.status)
        ),

        resolved: count(
          incidentData,
          x => ['resolved', 'closed'].includes(x.status)
        ),

        completed: count(
          controlData,
          x => x.status === 'completed'
        ),

        pending: count(
          controlData,
          x => x.status !== 'completed'
        )
      });
    }

    loadOverview();

    return () => {
      mounted = false;
    };
  }, [profile?.business_id]);

  if (error) {
    return <p className="err">{error}</p>;
  }

  if (!stats) {
    return <p>Loading overview...</p>;
  }

  const Stat = ({ title, value }) => (
    <div className="stat">
      <b>{value}</b>
      {title}
    </div>
  );

  return (
    <div className="grid">
      <Stat title="Assets" value={stats.assets} />
      <Stat title="Low Risks" value={stats.low} />
      <Stat title="Moderate Risks" value={stats.moderate} />
      <Stat title="High Risks" value={stats.high} />
      <Stat title="Critical Risks" value={stats.critical} />
      <Stat title="Open Incidents" value={stats.open} />
      <Stat title="Resolved Incidents" value={stats.resolved} />
      <Stat title="Pending Controls" value={stats.pending} />
      <Stat title="Completed Controls" value={stats.completed} />
    </div>
  );
}

// ==========================================
// MAIN CUSTOMER DASHBOARD
// No subscription or payment requirement.
// Business approval is the access requirement.
// ==========================================

export default function Dashboard() {
  const router = useRouter();

  const [profile, setProfile] = useState(null);
  const [business, setBusiness] = useState(null);
  const [active, setActive] = useState(false);
  const [tab, setTab] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);
  const [embed, setEmbed] = useState(false);

  useEffect(() => { document.body.classList.toggle('embed', embed); }, [embed]);

  // ==========================================
  // LOAD USER PROFILE AND BUSINESS
  // ==========================================

  async function load() {
    setLoading(true);
    setErr('');
    setActive(false);

    try {
      const {
        data: { session },
        error: sessionError
      } = await supabase.auth.getSession();

      if (sessionError) throw sessionError;

      if (!session) {
        router.replace('/');
        return;
      }

      let {
        data: userProfile,
        error: profileError
      } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', session.user.id)
        .maybeSingle();

      if (profileError) throw profileError;

      // ==========================================
      // FIRST LOGIN AFTER REGISTRATION
      // The registration RPC creates a PENDING
      // business and its business_owner profile.
      // ==========================================

      if (!userProfile) {
        let registration = null;

        try {
          registration = JSON.parse(
            localStorage.getItem('cg_reg') || 'null'
          );
        } catch {
          registration = null;
        }

        if (!registration) {
          setErr(
            'No business registration was found for this account. Please contact the administrator.'
          );
          return;
        }

        const annualRevenue = Number(
          registration.annual_revenue
        );

        if (
          !Number.isFinite(annualRevenue) ||
          annualRevenue < 0 ||
          annualRevenue > 3000000
        ) {
          setErr(
            'Invalid annual revenue. The maximum allowed annual revenue is ₱3,000,000.'
          );
          return;
        }

        // Updated RPC: includes annual revenue.
        const { error: registerError } = await supabase.rpc(
          'register_business',
          {
            p_name: registration.name || registration.biz,
            p_type: registration.type || '',
            p_address: registration.address || '',
            p_email: registration.email,
            p_contact: registration.contact || '',
            p_owner_name: registration.owner_name || registration.owner,
            p_annual_revenue: annualRevenue
          }
        );

        if (registerError) throw registerError;

        // Remove the draft only after successful registration.
        localStorage.removeItem('cg_reg');

        const result = await supabase
          .from('profiles')
          .select('*')
          .eq('id', session.user.id)
          .maybeSingle();

        if (result.error) throw result.error;

        userProfile = result.data;

        if (!userProfile) {
          setErr(
            'Your business was registered, but your profile could not be loaded. Please contact the administrator.'
          );
          return;
        }
      }

      // ==========================================
      // CHECK PROFILE STATUS
      // ==========================================

      if (!userProfile.is_active) {
        await supabase.auth.signOut();
        router.replace('/');
        return;
      }

      // ==========================================
      // SUPER ADMIN
      // Does not require a business subscription.
      // ==========================================

      if (userProfile.role === 'super_admin') {
        setProfile(userProfile);
        setBusiness(null);
        setActive(true);
        setTab('Admin');
        return;
      }

      // ==========================================
      // CHECK BUSINESS CONNECTION
      // ==========================================

      if (!userProfile.business_id) {
        setErr('Your account is not connected to a business.');
        return;
      }

      // ==========================================
      // LOAD BUSINESS RECORD
      // ==========================================

      const {
        data: businessData,
        error: businessError
      } = await supabase
        .from('businesses')
        .select('*')
        .eq('id', userProfile.business_id)
        .maybeSingle();

      if (businessError) throw businessError;

      if (!businessData) {
        setErr('Business record not found.');
        return;
      }

      setProfile(userProfile);
      setBusiness(businessData);

      // ==========================================
      // BUSINESS APPROVAL CHECK
      // No subscription check is required.
      // ==========================================

      if (businessData.status === 'pending') {
        setActive(false);
        setTab('');
        return;
      }

      if (businessData.status === 'rejected') {
        setActive(false);
        setTab('');
        return;
      }

      if (businessData.status === 'suspended') {
        setActive(false);
        setTab('');
        return;
      }

      if (!['approved', 'active'].includes(businessData.status)) {
        setActive(false);
        setTab('');
        setErr('Your business does not currently have dashboard access.');
        return;
      }

      // ==========================================
      // APPROVED BUSINESS: DIRECT DASHBOARD ACCESS
      // ==========================================

      setActive(true);

      const query = new URLSearchParams(window.location.search);
      const wanted = query.get('tab');
      const employee = userProfile.role === 'employee';
      const allowed = !employee || ['Incidents', 'Controls', 'Awareness Center'].includes(wanted);
      setEmbed(query.get('embed') === '1');
      setTab(wanted && allowed ? wanted : employee ? 'Incidents' : 'Overview');

    } catch (error) {
      setErr(
        error.message ||
        'Something went wrong while loading the dashboard.'
      );

    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Login record (once per browser session) and 15-minute idle sign-out
  useEffect(() => {
    if (!active || !profile?.business_id) return;
    if (!sessionStorage.getItem('cg_logged')) {
      sessionStorage.setItem('cg_logged', '1');
      supabase.from('activity_logs').insert({ business_id: profile.business_id, user_id: profile.id, action: 'login' }).then(() => {});
    }
    if (window.self !== window.top) return; // the outer page handles idle sign-out
    let t;
    const reset = () => { clearTimeout(t); t = setTimeout(async () => { await supabase.auth.signOut(); router.replace('/'); }, 15 * 60 * 1000); };
    const ev = ['click', 'keydown', 'mousemove', 'touchstart'];
    ev.forEach(e => window.addEventListener(e, reset));
    reset();
    return () => { clearTimeout(t); ev.forEach(e => window.removeEventListener(e, reset)); };
  }, [active, profile?.id]);

  // ==========================================
  // LOGOUT
  // ==========================================

  async function logout() {
    if (loggingOut) return;

    setLoggingOut(true);
    setErr('');

    const { error } = await supabase.auth.signOut();

    if (error) {
      setErr(`Logout failed: ${error.message}`);
      setLoggingOut(false);
      return;
    }

    router.replace('/');
    router.refresh();
  }

  // ==========================================
  // LOADING SCREEN
  // ==========================================

  if (loading) {
    return (
      <p style={{ padding: 20 }}>
        Loading CyberGuard...
      </p>
    );
  }

  // ==========================================
  // PROFILE ERROR
  // ==========================================

  if (!profile) {
    return (
      <div className="wrap">
        <div className="card err">
          {err || 'Unable to load user profile.'}
        </div>
      </div>
    );
  }

  // ==========================================
  // BUSINESS STATUS SCREEN
  // ==========================================

  if (profile.role !== 'super_admin' && !active) {
    let statusTitle = 'Business Access Unavailable';
    let statusMessage =
      err || 'Your business does not currently have dashboard access.';

    if (business?.status === 'pending') {
      statusTitle = 'Registration Pending Approval';
      statusMessage =
        'Your business registration has been received. Please wait for the Super Admin to review and approve your application. You can access your Customer Dashboard after approval.';
    }

    if (business?.status === 'rejected') {
      statusTitle = 'Registration Rejected';
      statusMessage =
        'Your business registration was rejected. Please contact the CyberGuard administrator for more information.';
    }

    if (business?.status === 'suspended') {
      statusTitle = 'Business Account Suspended';
      statusMessage =
        'Your business account is currently suspended. Please contact the CyberGuard administrator.';
    }

    return (
      <>
        <div className="top">
          <b>CyberGuard</b>

          <button
            className="btn gray"
            onClick={logout}
            disabled={loggingOut}
          >
            {loggingOut ? 'Logging out...' : 'Log out'}
          </button>
        </div>

        <div className="wrap">
          <div className="card">
            <h2>{statusTitle}</h2>
            <p>{statusMessage}</p>

            {business && (
              <p>
                <b>Business:</b> {business.name}
              </p>
            )}

            <p>
              <b>Status:</b>{' '}
              {business?.status || 'Unavailable'}
            </p>
          </div>

          {err && (
            <div className="card err">
              {err}
            </div>
          )}
        </div>
      </>
    );
  }

  // ==========================================
  // USER PERMISSIONS
  // ==========================================

  const isManager = [
    'business_owner',
    'business_admin'
  ].includes(profile.role);

  // ==========================================
  // NAVIGATION TABS
  // No Billing or Subscription tab.
  // ==========================================

  const tabs =
    profile.role === 'super_admin'
      ? ['Admin']

      : isManager
        ? [
            'Overview',
            'Risks',
            'Controls',
            'Incidents',
            'Activity Monitoring',
            'Awareness Center',
            'Reports'
          ]

        : [
            'Incidents',
            'Controls',
            'Awareness Center'
          ];

  // ==========================================
  // DASHBOARD UI
  // ==========================================

  return (
    <>
      {/* TOP HEADER */}

      <div className="top">
        <b>
          CyberGuard
          {business ? ` · ${business.name}` : ''}
        </b>

        <span>
          {profile.role === 'business_owner' && <a href="/frontend/customer-dashboard.html#messages">Messages </a>}
          {profile.full_name} ({profile.role.replace('_', ' ')})

          <button
            className="btn gray"
            onClick={logout}
            disabled={loggingOut}
          >
            {loggingOut ? 'Logging out...' : 'Log out'}
          </button>
        </span>
      </div>

      {/* NAVIGATION */}

      <div className="nav">
        {tabs.map(item => (
          <button
            key={item}
            className={item === tab ? 'on' : ''}
            onClick={() => setTab(item)}
          >
            {item}
          </button>
        ))}
      </div>

      {/* MAIN CONTENT */}

      <div className="wrap">

        {err && (
          <div className="card err">
            {err}
          </div>
        )}

        {/* OVERVIEW */}

        {tab === 'Overview' && isManager && active && (
          <Overview profile={profile} />
        )}

        {/* RISK ASSESSMENT */}

        {tab === 'Risks' && isManager && active && (
          <Risks profile={profile} />
        )}

        {/* SECURITY CONTROLS */}

        {tab === 'Controls' && active && (
          <Controls profile={profile} />
        )}

        {/* INCIDENT MANAGEMENT */}

        {tab === 'Incidents' && active && (
          <Incidents profile={profile} />
        )}

        {/* ACTIVITY MONITORING */}

        {tab === 'Activity Monitoring' &&
          isManager &&
          active && (
            <ActivityMonitoring profile={profile} />
          )}

        {/* AWARENESS CENTER */}

        {tab === 'Reports' && <Reports />}

        {tab === 'Awareness Center' && active && (
          <AwarenessCenter profile={profile} />
        )}

        {/* SUPER ADMIN */}

        {tab === 'Admin' &&
          profile.role === 'super_admin' && (
            <Admin />
          )}

      </div>
    </>
  );
}
