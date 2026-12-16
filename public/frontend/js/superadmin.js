
(() => {
  'use strict';

  // =========================================================
  // 1. HELPERS
  // =========================================================

  const $ = (selector, root = document) => root?.querySelector(selector);
  const $$ = (selector, root = document) => [...(root?.querySelectorAll(selector) || [])];

  const esc = value => window.CG?.escape
    ? window.CG.escape(value)
    : String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      })[char]);

  const fmtDate = value => value
    ? new Date(value).toLocaleString('en-PH')
    : '—';

  const fmtMoney = value => value == null || value === ''
    ? '—'
    : `₱${Number(value).toLocaleString('en-PH', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      })}`;

  const statusClass = value =>
    String(value || '').toLowerCase().replace(/[^a-z0-9_-]/g, '-');

  const isOpenIncident = status =>
    !['resolved', 'closed'].includes(String(status || '').toLowerCase());

  const statePill = value =>
    `<span class="state ${statusClass(value)}">${esc(value || '—')}</span>`;

  const severityPill = value =>
    `<span class="severity ${statusClass(value)}">${esc(value || '—')}</span>`;

  const moduleView = $('#moduleView');
  const sidebar = $('#sidebar');
  const breadcrumb = $('.breadcrumb');

  // Isama ang bagong registrations panel para ma-hide kapag lumipat ng module.
  const dashboardParts = $$('.main-content > .page-heading, .main-content > .stats-grid, .main-content > .content-grid, .main-content > .alerts-panel, .main-content > .clients-panel, .main-content > .registration-panel');

  let currentUser = null;
  let currentProfile = null;
  let currentModule = 'dashboard';
  let cache = {};

  const MAX_ANNUAL_REVENUE = 3000000;

  // =========================================================
  // 2. MODULES
  // =========================================================

  const modules = {
    dashboard: [
      'Super Admin Dashboard',
      'Platform-wide overview of businesses, clients, and recorded security activity.'
    ],

    registrations: [
      'New Business Registrations',
      'Review pending business applications and verify their annual revenue eligibility.'
    ],

    clients: [
      'Client Management',
      'Review registered businesses, owners, employees, and account status.'
    ],

    security: [
      'Security Overview',
      'Review risk, incident, and security-control records across client businesses.'
    ],

    threats: [
      'Threat Monitoring',
      'Review security incidents recorded in CyberGuard. Automated threat detection is not configured in the current schema.'
    ],

    intrusion: [
      'Intrusion Detection',
      'No network intrusion-detection integration is configured.'
    ],

    malware: [
      'Malware Detection',
      'No endpoint antivirus integration is configured.'
    ],

    risks: [
      'Risk Monitoring',
      'Review risk assessments, scores, severity, and treatment plans across businesses.'
    ],

    incidents: [
      'Incident Monitoring',
      'Review reported incidents, severity, investigation, containment, and recovery status.'
    ],

    controls: [
      'Security Controls',
      'Review each business security control and its implementation status.'
    ],

    activity: [
      'Activity Logs',
      'Review in-app activity recorded by CyberGuard.'
    ],

    reports: [
      'Reports & Analytics',
      'Review current risk, incident, control, and activity records.'
    ],

    subscriptions: [
      'Subscription Plans',
      'Review subscription plans and their configured limits.'
    ],

    payments: [
      'Payment Management',
      'Review payment records and approve eligible manual payments.'
    ],

    audit: [
      'Audit Logs',
      'Review platform-level administrative actions.'
    ],

    settings: [
      'System Settings',
      'Review the current authentication and integration status.'
    ]
  };

  // Sinusuportahan din ang ilang posibleng lumang sidebar href.
  const moduleAliases = {
    'new-registrations': 'registrations',
    'business-registrations': 'registrations',
    'new-business-registrations': 'registrations',
    'registration': 'registrations',

    'client-management': 'clients',
    'security-overview': 'security',
    'threat-monitoring': 'threats',
    'intrusion-detection': 'intrusion',
    'malware-detection': 'malware',
    'risk-monitoring': 'risks',
    'incident-monitoring': 'incidents',
    'security-controls': 'controls',
    'activity-logs': 'activity',
    'reports-analytics': 'reports',
    'subscription-plans': 'subscriptions',
    'payment-management': 'payments',
    'audit-logs': 'audit',
    'system-settings': 'settings'
  };

  function normalizeModule(value) {
    const id = String(value || '')
      .replace(/^#/, '')
      .trim()
      .toLowerCase();

    return moduleAliases[id] || id;
  }

  function setLiveState(text) {
    const status = $('.system-status small');
    if (status) status.textContent = text;

    const tag = $('.preview-tag');
    if (tag) tag.textContent = 'SUPABASE · LIVE DATA';

    const foot = $('.footer span:last-child');
    if (foot) {
      foot.innerHTML = `Super Admin Portal <i></i> ${esc(text)}`;
    }
  }

  function setTableRows(id, html) {
    const el = document.getElementById(id);
    if (!el) return;

    el.innerHTML = html ||
      '<tr><td colspan="8">No records found.</td></tr>';
  }

  function setFooterText(panelSelector, text) {
    const el = $(`${panelSelector} .table-footer span`);
    if (el) el.textContent = text;
  }

  function updateText(selector, value) {
    const el = $(selector);
    if (el) el.textContent = value;
  }

  // =========================================================
  // 3. SUPABASE DATA
  // =========================================================

  async function getRows(
    table,
    columns = '*',
    limit = 500,
    order = 'created_at'
  ) {
    let request = window.sb
      .from(table)
      .select(columns)
      .limit(limit);

    if (order) {
      request = request.order(order, { ascending: false });
    }

    const { data, error } = await request;

    if (error) throw error;

    return data || [];
  }

  async function getCounts() {
    const specs = [
      ['businesses', q => q],
      ['profiles', q => q.not('business_id', 'is', null)],
      ['incidents', q => q],
      ['risks', q => q]
    ];

    const results = await Promise.all(
      specs.map(async ([table, apply]) => {
        let q = window.sb
          .from(table)
          .select('*', { count: 'exact', head: true });

        q = apply(q);

        const { count, error } = await q;

        if (error) throw error;

        return count || 0;
      })
    );

    return {
      businesses: results[0],
      clients: results[1],
      incidents: results[2],
      risks: results[3]
    };
  }

  async function loadBaseData() {
    const [
      businesses,
      profiles,
      incidents,
      risks
    ] = await Promise.all([

      // annual_revenue: kailangan ang column na ito sa Supabase.
      getRows(
        'businesses',
        'id,name,business_type,email,contact_number,address,annual_revenue,status,created_at,approved_at',
        1000
      ),

      getRows(
        'profiles',
        'id,business_id,full_name,role,is_active',
        2000,
        'created_at'
      ),

      getRows(
        'incidents',
        'id,business_id,reported_by,incident_type,description,occurred_at,severity,status,created_at',
        1000
      ),

      getRows(
        'risks',
        'id,business_id,asset_id,threat,likelihood,impact,score,level,treatment,created_at',
        1000
      )
    ]);

    cache = {
      ...cache,
      businesses,
      profiles,
      incidents,
      risks
    };

    return cache;
  }

  function businessMap() {
    return Object.fromEntries(
      (cache.businesses || []).map(b => [b.id, b])
    );
  }

  function profileMap() {
    return Object.fromEntries(
      (cache.profiles || []).map(p => [p.id, p])
    );
  }

  function ownerFor(businessId) {
    return (cache.profiles || []).find(p =>
      p.business_id === businessId &&
      p.role === 'business_owner'
    );
  }

  function employeesFor(businessId) {
    return (cache.profiles || []).filter(p =>
      p.business_id === businessId &&
      p.role !== 'business_owner'
    );
  }

  function pendingBusinesses() {
    return (cache.businesses || []).filter(b =>
      String(b.status).toLowerCase() === 'pending'
    );
  }

  // =========================================================
  // 4. PENDING REGISTRATION DISPLAY
  // =========================================================

  function renderPendingRegistrations() {
    const pending = pendingBusinesses();

    updateText('#pendingBusinessCount', pending.length);
    updateText('#pendingNavCount', pending.length);
    updateText('#pendingBusinessTotal', `${pending.length} pending applications`);

    const rows = pending.map(b => {
      const owner = ownerFor(b.id);

      const revenue = Number(b.annual_revenue);
      const eligible =
        Number.isFinite(revenue) &&
        revenue >= 0 &&
        revenue <= MAX_ANNUAL_REVENUE;

      return `
        <tr>
          <td>
            <b>${esc(b.name)}</b>
            <small>${esc(b.id.slice(0, 8).toUpperCase())}</small>
          </td>

          <td>${esc(owner?.full_name || 'Owner not found')}</td>

          <td>${esc(b.email || '—')}</td>

          <td>${esc(b.business_type || '—')}</td>

          <td>
            <b>${fmtMoney(b.annual_revenue)}</b>
            <small>${eligible ? 'Within revenue limit' : 'Revenue needs verification'}</small>
          </td>

          <td>${esc(fmtDate(b.created_at))}</td>

          <td>${statePill(b.status)}</td>

          <td>
            <div class="table-actions">
              <button
                class="table-action"
                type="button"
                data-action="business-status"
                data-id="${esc(b.id)}"
                data-next="approved"
                ${eligible ? '' : 'disabled'}
                title="${eligible ? 'Approve registration' : 'Revenue exceeds the eligibility limit'}"
              >
                Approve
              </button>

              <button
                class="table-action"
                type="button"
                data-action="business-status"
                data-id="${esc(b.id)}"
                data-next="rejected"
              >
                Reject
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    setTableRows('pendingBusinessRows', rows);

    const footer = $('#pendingBusinessFooter');
    if (footer) {
      footer.textContent = pending.length
        ? `Showing ${pending.length} pending business applications.`
        : 'There are currently no pending business applications.';
    }
  }

  // =========================================================
  // 5. DASHBOARD
  // =========================================================

  function renderDashboard() {
    const businesses = cache.businesses || [];
    const profiles = cache.profiles || [];
    const incidents = cache.incidents || [];
    const risks = cache.risks || [];

    const counts = [
      businesses.length,
      profiles.filter(p => p.role === 'business_owner').length,
      '—',
      incidents.filter(i => isOpenIncident(i.status)).length
    ];

    $$('.stats-grid > .stat-card .stat-value')
      .forEach((el, i) => {
        if (counts[i] !== undefined) {
          el.textContent = counts[i];
        }
      });

    const statFoots = $$('.stats-grid > .stat-card .stat-foot');

    if (statFoots[0]) {
      statFoots[0].textContent = 'Registered business accounts';
    }

    if (statFoots[1]) {
      statFoots[1].textContent = 'Business owner profiles';
    }

    if (statFoots[2]) {
      statFoots[2].textContent =
        'No threat-event integration configured';
    }

    if (statFoots[3]) {
      statFoots[3].textContent =
        `${incidents.filter(i =>
          ['high', 'critical'].includes(String(i.severity).toLowerCase())
        ).length} high / critical severity`;
    }

    // Security score
    const score = $('.security-score .score-ring strong');
    if (score) score.textContent = '—';

    const scoreNote = $('.security-score .muted');
    if (scoreNote) {
      scoreNote.textContent = 'No overall score configured';
    }

    const levels = ['low', 'moderate', 'high', 'critical'];
    const labels = ['Low', 'Medium', 'High', 'Critical'];

    const levelCounts = levels.map(level =>
      risks.filter(r =>
        String(r.level).toLowerCase() === level
      ).length
    );

    $$('.security-breakdown .breakdown-row')
      .forEach((row, i) => {
        const b = $('b', row);
        if (b) b.textContent = levelCounts[i] ?? 0;

        const span = $('span', row);
        if (span && labels[i]) {
          span.lastChild.textContent = labels[i];
        }

        const bar = $('.bar i', row);
        if (bar) {
          bar.style.width =
            `${risks.length ? (levelCounts[i] / risks.length) * 100 : 0}%`;
        }
      });

    const bmap = businessMap();
    const pmap = profileMap();

    // Recent incidents
    const recentIncidents = [...incidents]
      .sort((a, b) =>
        new Date(b.created_at) - new Date(a.created_at)
      )
      .slice(0, 8);

    setTableRows(
      'alertRows',
      recentIncidents.map(i => {
        const biz = bmap[i.business_id];
        const reporter = pmap[i.reported_by];

        return `
          <tr>
            <td>
              <b>${esc(String(i.id).slice(0, 8).toUpperCase())}</b>
              <small>${esc(i.incident_type)}</small>
            </td>

            <td>${esc(biz?.name || 'Unknown business')}</td>
            <td>${esc(reporter?.full_name || '—')}</td>
            <td>Incident</td>
            <td>${severityPill(i.severity)}</td>
            <td>${esc(fmtDate(i.occurred_at || i.created_at))}</td>
            <td>${statePill(i.status)}</td>
          </tr>
        `;
      }).join('')
    );

    setFooterText(
      '.alerts-panel',
      `Showing ${recentIncidents.length} incident records`
    );

    // Recent businesses
    const recentBusinesses = [...businesses]
      .sort((a, b) =>
        new Date(b.created_at) - new Date(a.created_at)
      )
      .slice(0, 8);

    setTableRows(
      'clientRows',
      recentBusinesses.map(b => {
        const owner = ownerFor(b.id);
        const employeeCount = employeesFor(b.id).length;

        const riskCount = risks.filter(r =>
          r.business_id === b.id &&
          ['high', 'critical'].includes(
            String(r.level).toLowerCase()
          )
        ).length;

        const security = riskCount
          ? 'Needs attention'
          : 'No critical risks recorded';

        return `
          <tr>
            <td>
              <b>${esc(b.name)}</b>
              <small>${esc(b.business_type || 'Business')} · ${esc(b.id.slice(0, 8))}</small>
            </td>

            <td>
              ${esc(owner?.full_name || 'Owner not found')}
              <small>${esc(b.email || '')}</small>
            </td>

            <td>${employeeCount}</td>
            <td>${statePill(security)}</td>
            <td>${statePill(b.status)}</td>

            <td>
              <button
                class="table-action"
                type="button"
                data-action="business-details"
                data-id="${esc(b.id)}"
              >
                View details
              </button>
            </td>
          </tr>
        `;
      }).join('')
    );

    setFooterText(
      '.clients-panel',
      `Showing ${recentBusinesses.length} of ${businesses.length} businesses`
    );

    renderPendingRegistrations();
  }

  // =========================================================
  // 6. NAVIGATION
  // =========================================================

  function updateActiveNavigation(id) {
    $$('.nav-link').forEach(link => {
      const linkId = normalizeModule(
        link.dataset.module ||
        link.dataset.page ||
        link.getAttribute('href')
      );

      link.classList.toggle('active', linkId === id);
    });
  }

  function showDashboard() {
    currentModule = 'dashboard';

    if (moduleView) {
      moduleView.hidden = true;
      moduleView.innerHTML = '';
    }

    dashboardParts.forEach(el => {
      el.hidden = false;
    });

    if (breadcrumb) {
      breadcrumb.innerHTML =
        'Workspace <span>/</span> <b>Dashboard</b>';
    }

    updateActiveNavigation('dashboard');

    sidebar?.classList.remove('sidebar-open');

    window.scrollTo({
      top: 0,
      behavior: 'smooth'
    });
  }

  function renderTable(headers, rows, actions = false) {
    if (!rows.length) {
      return `
        <div class="empty-state">
          No records found in Supabase for this module.
        </div>
      `;
    }

    return `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              ${headers.map(h => `<th>${esc(h)}</th>`).join('')}
              ${actions ? '<th>Action</th>' : ''}
            </tr>
          </thead>

          <tbody>
            ${rows.map(row => `
              <tr>
                ${row.cells.map(cell => `<td>${cell}</td>`).join('')}
                ${actions ? `<td>${row.action || '—'}</td>` : ''}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  const actionButton = (label, action, id, extra = '') => `
    <button
      class="table-action"
      type="button"
      data-action="${action}"
      data-id="${esc(id)}"
      ${extra}
    >
      ${esc(label)}
    </button>
  `;

  // =========================================================
  // 7. MODULE DATA
  // =========================================================

  async function moduleData(id) {
    const bmap = businessMap();
    const pmap = profileMap();

    switch (id) {

      case 'registrations': {
        const rows = pendingBusinesses().map(b => {
          const owner = ownerFor(b.id);
          const revenue = Number(b.annual_revenue);
          const eligible =
            Number.isFinite(revenue) &&
            revenue >= 0 &&
            revenue <= MAX_ANNUAL_REVENUE;

          return {
            cells: [
              `<b>${esc(b.name)}</b><small>${esc(b.id.slice(0, 8))}</small>`,
              esc(owner?.full_name || '—'),
              esc(b.email || '—'),
              esc(b.business_type || '—'),
              `<b>${fmtMoney(b.annual_revenue)}</b>`,
              esc(fmtDate(b.created_at)),
              statePill(b.status)
            ],

            action: `
              <div class="table-actions">
                ${actionButton(
                  'Approve',
                  'business-status',
                  b.id,
                  `data-next="approved" ${eligible ? '' : 'disabled'}`
                )}

                ${actionButton(
                  'Reject',
                  'business-status',
                  b.id,
                  'data-next="rejected"'
                )}
              </div>
            `
          };
        });

        return {
          headers: [
            'Business',
            'Owner',
            'Email',
            'Business Type',
            'Annual Revenue',
            'Registration Date',
            'Status'
          ],
          rows,
          note: `Pending applications: ${rows.length}. Maximum allowed annual revenue: ${fmtMoney(MAX_ANNUAL_REVENUE)}.`
        };
      }

      case 'clients':
        return {
          headers: [
            'Business',
            'Owner / Client',
            'Email',
            'Employees',
            'Status'
          ],

          rows: (cache.businesses || []).map(b => {
            const owner = ownerFor(b.id);

            const next = b.status === 'pending'
              ? 'approved'
              : b.status === 'active'
                ? 'suspended'
                : 'active';

            const label = b.status === 'pending'
              ? 'Approve'
              : b.status === 'active'
                ? 'Suspend'
                : 'Activate';

            return {
              cells: [
                `<b>${esc(b.name)}</b><small>${esc(b.business_type || '')}</small>`,
                esc(owner?.full_name || '—'),
                esc(b.email),
                employeesFor(b.id).length,
                statePill(b.status)
              ],

              action: actionButton(
                label,
                'business-status',
                b.id,
                `data-next="${next}" data-status="${esc(b.status)}"`
              )
            };
          }),

          note: 'Business accounts and owner profiles from Supabase.'
        };

      case 'security':
        return {
          headers: [
            'Business',
            'Risk records',
            'High / Critical risks',
            'Open incidents'
          ],

          rows: (cache.businesses || []).map(b => {
            const rs = cache.risks.filter(r =>
              r.business_id === b.id
            );

            const ins = cache.incidents.filter(i =>
              i.business_id === b.id &&
              isOpenIncident(i.status)
            );

            return {
              cells: [
                esc(b.name),
                rs.length,
                rs.filter(r =>
                  ['high', 'critical'].includes(
                    String(r.level).toLowerCase()
                  )
                ).length,
                ins.length
              ]
            };
          }),

          note: 'Security posture is summarized from recorded risks and incidents only.'
        };

      case 'risks': {
        const rows = await getRows(
          'risks',
          'id,business_id,threat,likelihood,impact,score,level,treatment,target_date,created_at',
          1000
        );

        return {
          headers: [
            'Business',
            'Risk',
            'Likelihood',
            'Impact',
            'Score',
            'Level',
            'Treatment'
          ],

          rows: rows.map(r => ({
            cells: [
              esc(bmap[r.business_id]?.name || '—'),
              esc(r.threat),
              r.likelihood,
              r.impact,
              r.score,
              severityPill(r.level),
              esc(r.treatment || 'Not specified')
            ]
          })),

          note: 'Risk scores are calculated by the existing database schema.'
        };
      }

      case 'incidents': {
        const rows = await getRows(
          'incidents',
          'id,business_id,reported_by,incident_type,description,occurred_at,severity,status,assigned_to,created_at',
          1000
        );

        return {
          headers: [
            'Business',
            'Incident',
            'Reported by',
            'Severity',
            'Status',
            'Occurred'
          ],

          rows: rows.map(r => ({
            cells: [
              esc(bmap[r.business_id]?.name || '—'),
              esc(r.incident_type),
              esc(pmap[r.reported_by]?.full_name || '—'),
              severityPill(r.severity),
              statePill(r.status),
              esc(fmtDate(r.occurred_at))
            ]
          })),

          note: 'Incident records submitted through CyberGuard.'
        };
      }

      case 'controls': {
        const rows = await getRows(
          'security_controls',
          'id,business_id,category,title,status,assigned_to,due_date,updated_at',
          1000
        );

        return {
          headers: [
            'Business',
            'Control',
            'Category',
            'Assigned to',
            'Status',
            'Due date'
          ],

          rows: rows.map(r => ({
            cells: [
              esc(bmap[r.business_id]?.name || '—'),
              esc(r.title),
              esc(r.category),
              esc(pmap[r.assigned_to]?.full_name || '—'),
              statePill(r.status),
              esc(r.due_date || '—')
            ]
          })),

          note: 'Control checklist status from all client businesses.'
        };
      }

      case 'activity': {
        const rows = await getRows(
          'activity_logs',
          'id,business_id,user_id,action,entity,entity_id,created_at',
          1000
        );

        return {
          headers: [
            'Business',
            'User',
            'Action',
            'Entity',
            'Date & time'
          ],

          rows: rows.map(r => ({
            cells: [
              esc(bmap[r.business_id]?.name || '—'),
              esc(pmap[r.user_id]?.full_name || '—'),
              esc(r.action),
              esc(r.entity || '—'),
              esc(fmtDate(r.created_at))
            ]
          })),

          note: 'In-app activity only; this is not network traffic monitoring.'
        };
      }

      case 'audit': {
        const rows = await getRows(
          'audit_logs',
          'id,business_id,actor_id,action,entity,entity_id,details,created_at',
          1000
        );

        return {
          headers: [
            'Actor',
            'Business',
            'Action',
            'Entity',
            'Date & time'
          ],

          rows: rows.map(r => ({
            cells: [
              esc(
                pmap[r.actor_id]?.full_name ||
                (r.actor_id === currentUser.id
                  ? currentProfile.full_name
                  : 'System')
              ),
              esc(bmap[r.business_id]?.name || 'Platform'),
              esc(r.action),
              esc(r.entity || '—'),
              esc(fmtDate(r.created_at))
            ]
          })),

          note: 'Platform audit records.'
        };
      }

      case 'payments': {
        const rows = await getRows(
          'payments',
          'id,business_id,plan_id,method,amount_php,status,manual_reference,proof_path,created_at',
          1000
        );

        return {
          headers: [
            'Business',
            'Payment method',
            'Amount',
            'Reference',
            'Status',
            'Submitted'
          ],

          rows: rows.map(r => ({
            cells: [
              esc(bmap[r.business_id]?.name || '—'),
              esc(r.method),
              fmtMoney(r.amount_php),
              esc(r.manual_reference || '—'),
              statePill(r.status),
              esc(fmtDate(r.created_at))
            ],

            action: [
              'pending',
              'awaiting_verification'
            ].includes(r.status)
              ? actionButton(
                  'Approve payment',
                  'approve-payment',
                  r.id
                )
              : '—'
          })),

          note: 'Approving a payment calls the existing approve_payment RPC.'
        };
      }

      case 'subscriptions': {
        const [plans, subs] = await Promise.all([
          getRows(
            'subscription_plans',
            'id,name,price_php,duration_days,max_employees,is_active',
            200
          ),

          getRows(
            'subscriptions',
            'id,business_id,plan_id,status,starts_at,expires_at',
            1000
          )
        ]);

        const pmap2 = Object.fromEntries(
          plans.map(p => [p.id, p])
        );

        return {
          headers: [
            'Business',
            'Plan',
            'Price',
            'Employees limit',
            'Status',
            'Expires'
          ],

          rows: subs.map(s => {
            const p = pmap2[s.plan_id] || {};

            return {
              cells: [
                esc(bmap[s.business_id]?.name || '—'),
                esc(p.name || '—'),
                p.price_php == null
                  ? '—'
                  : fmtMoney(p.price_php),
                p.max_employees ?? '—',
                statePill(s.status),
                esc(fmtDate(s.expires_at))
              ]
            };
          }),

          note: `Configured plans: ${plans.length}. Subscription history is retained as separate records.`
        };
      }

      case 'reports':
        return {
          headers: [
            'Report',
            'Records available',
            'Source'
          ],

          rows: [
            {
              cells: [
                'Risk report',
                cache.risks.length,
                'risks'
              ]
            },
            {
              cells: [
                'Incident report',
                cache.incidents.length,
                'incidents'
              ]
            },
            {
              cells: [
                'Business report',
                cache.businesses.length,
                'businesses'
              ]
            },
            {
              cells: [
                'Activity report',
                (await getRows('activity_logs', 'id', 1000)).length,
                'activity_logs'
              ]
            }
          ],

          note: 'These are current record counts. Exportable PDF/CSV generation is not included.'
        };

      case 'threats':
      case 'intrusion':
      case 'malware':
        return {
          headers: [
            'Integration',
            'Current status',
            'Available data'
          ],

          rows: [{
            cells: [
              id === 'malware'
                ? 'Endpoint antivirus / scanner'
                : id === 'intrusion'
                  ? 'Network IDS / IPS'
                  : 'Threat detection source',

              statePill('Not connected'),

              'No integration table or connected event source in the current schema'
            ]
          }],

          note: 'No fake detections are shown. Connect an authorized security event provider before displaying live findings.'
        };

      case 'settings':
        return {
          headers: [
            'Setting',
            'Current status'
          ],

          rows: [
            {
              cells: [
                'Supabase connection',
                statePill('Connected')
              ]
            },
            {
              cells: [
                'Annual business revenue limit',
                fmtMoney(MAX_ANNUAL_REVENUE)
              ]
            },
            {
              cells: [
                'Business registration approval',
                statePill('Super Admin approval required')
              ]
            },
            {
              cells: [
                'Threat detection integration',
                statePill('Not connected')
              ]
            }
          ],

          note: 'System configuration overview.'
        };

      default:
        return {
          headers: [
            'Module',
            'Status'
          ],

          rows: [{
            cells: [
              esc(modules[id]?.[0] || id),
              'Connected to Supabase'
            ]
          }],

          note: 'This module is a configuration/status view.'
        };
    }
  }

  // =========================================================
  // 8. RENDER MODULE
  // =========================================================

  async function renderModule(id) {
    id = normalizeModule(id);

    if (!modules[id] || id === 'dashboard') {
      showDashboard();
      return;
    }

    if (!moduleView) {
      console.error('Missing #moduleView in superadmin.html');
      return;
    }

    currentModule = id;

    const [title, description] = modules[id];

    moduleView.hidden = false;

    moduleView.innerHTML = `
      <div class="page-heading">
        <div>
          <p class="eyebrow">SUPER ADMIN WORKSPACE</p>
          <h1>${esc(title)}</h1>
          <p class="subheading">${esc(description)}</p>
        </div>

        <div class="heading-actions">
          <span class="preview-tag">LOADING SUPABASE…</span>

          <button
            class="btn btn-outline"
            type="button"
            data-action="back-dashboard"
          >
            ← Dashboard
          </button>
        </div>
      </div>

      <article class="panel module-panel">
        <div class="panel-heading">
          <div>
            <h2>${esc(title)} Records</h2>
            <p class="panel-subtitle">Loading records from Supabase…</p>
          </div>

          <button
            class="btn btn-outline"
            type="button"
            data-action="refresh"
          >
            ↻ Refresh
          </button>
        </div>

        <div class="empty-state">Loading…</div>
      </article>
    `;

    dashboardParts.forEach(el => {
      el.hidden = true;
    });

    if (breadcrumb) {
      breadcrumb.innerHTML =
        `Workspace <span>/</span> <b>${esc(title)}</b>`;
    }

    updateActiveNavigation(id);

    sidebar?.classList.remove('sidebar-open');

    window.scrollTo({
      top: 0,
      behavior: 'smooth'
    });

    try {
      const data = await moduleData(id);

      // Iwasang i-render ang lumang response kapag lumipat na ng module.
      if (currentModule !== id) return;

      const panel = $('.module-panel', moduleView);

      if (!panel) return;

      const subtitle = $('.panel-subtitle', panel);

      if (subtitle) {
        subtitle.textContent = data.note;
      }

      $('.empty-state', panel)?.remove();

      panel.insertAdjacentHTML(
        'beforeend',
        renderTable(data.headers, data.rows, true)
      );

    } catch (error) {
      console.error(error);

      const panel = $('.module-panel', moduleView);

      if (panel) {
        panel.insertAdjacentHTML(
          'beforeend',
          `<div class="empty-state">Unable to load this module: ${esc(error.message)}</div>`
        );
      }
    }
  }

  // =========================================================
  // 9. BUSINESS APPROVE / REJECT / STATUS
  // =========================================================

  async function handleBusinessStatus(button) {
    const businessId = button.dataset.id;

    const business = (cache.businesses || []).find(
      b => b.id === businessId
    );

    if (!business) {
      alert('Business record not found. Please refresh.');
      return;
    }

    let next = button.dataset.next;

    // Compatibility sa dating client-management buttons.
    if (!next) {
      const oldStatus = button.dataset.status || business.status;

      next = oldStatus === 'pending'
        ? 'approved'
        : oldStatus === 'active'
          ? 'suspended'
          : 'active';
    }

    if (!['approved', 'rejected', 'active', 'suspended'].includes(next)) {
      alert('Invalid business status.');
      return;
    }

    // Check eligibility bago approval.
    if (next === 'approved') {
      const revenue = Number(business.annual_revenue);

      if (
        !Number.isFinite(revenue) ||
        revenue < 0 ||
        revenue > MAX_ANNUAL_REVENUE
      ) {
        alert(
          `Cannot approve this business.\n\n` +
          `The declared annual revenue must not exceed ${fmtMoney(MAX_ANNUAL_REVENUE)}.`
        );
        return;
      }
    }

    let promptText = 'Update business status?';

    if (next === 'approved') {
      promptText =
        `Approve ${business.name}?\n\n` +
        `Annual Revenue: ${fmtMoney(business.annual_revenue)}\n` +
        `Maximum Allowed: ${fmtMoney(MAX_ANNUAL_REVENUE)}`;
    } else if (next === 'rejected') {
      promptText =
        `Reject the registration of ${business.name}?`;
    } else if (next === 'suspended') {
      promptText =
        `Suspend ${business.name}?`;
    } else if (next === 'active') {
      promptText =
        `Activate ${business.name}?`;
    }

    if (!confirm(promptText)) return;

    button.disabled = true;

    try {
      const { error } = await window.sb.rpc(
        'set_business_status',
        {
          p_business: businessId,
          p_status: next
        }
      );

      if (error) throw error;

      await loadBaseData();

      renderDashboard();

      alert(
        next === 'approved'
          ? 'Business registration approved successfully.'
          : next === 'rejected'
            ? 'Business registration rejected.'
            : `Business status updated to ${next}.`
      );

      // Balikan ang kasalukuyang module pagkatapos mag-update.
      if (currentModule !== 'dashboard') {
        await renderModule(currentModule);
      }

    } catch (error) {
      console.error(error);

      alert(
        `Business status update failed:\n${error.message}`
      );

    } finally {
      button.disabled = false;
    }
  }

  // =========================================================
  // 10. PAYMENT APPROVAL
  // =========================================================

  async function handlePaymentApproval(button) {
    if (
      !confirm(
        'Approve this payment and activate/renew the subscription?'
      )
    ) return;

    button.disabled = true;

    try {
      const { error } = await window.sb.rpc(
        'approve_payment',
        {
          p_payment: button.dataset.id
        }
      );

      if (error) throw error;

      await loadBaseData();

      renderDashboard();

      await renderModule('payments');

      alert(
        'Payment approved and subscription record created.'
      );

    } catch (error) {
      console.error(error);

      alert(
        `Payment approval failed: ${error.message}`
      );

    } finally {
      button.disabled = false;
    }
  }

  // =========================================================
  // 11. BUSINESS DETAILS
  // =========================================================

  function showBusinessDetails(businessId) {
    const business = (cache.businesses || []).find(
      b => b.id === businessId
    );

    if (!business) return;

    const owner = ownerFor(businessId);

    alert(
      `BUSINESS DETAILS\n\n` +
      `Business: ${business.name}\n` +
      `Owner: ${owner?.full_name || '—'}\n` +
      `Email: ${business.email || '—'}\n` +
      `Business Type: ${business.business_type || '—'}\n` +
      `Annual Revenue: ${fmtMoney(business.annual_revenue)}\n` +
      `Revenue Limit: ${fmtMoney(MAX_ANNUAL_REVENUE)}\n` +
      `Status: ${business.status}\n` +
      `Date Registered: ${fmtDate(business.created_at)}`
    );
  }

  // =========================================================
  // 12. EVENT DELEGATION
  // =========================================================

  async function handleActionClick(event) {
    const button = event.target.closest('[data-action]');

    if (!button) return;

    const action = button.dataset.action;

    if (action === 'back-dashboard') {
      showDashboard();
      return;
    }

    if (action === 'refresh') {
      button.disabled = true;

      try {
        await loadBaseData();

        renderDashboard();

        const moduleToReload = currentModule;

        if (moduleToReload !== 'dashboard') {
          await renderModule(moduleToReload);
        }

      } catch (error) {
        alert(`Refresh failed: ${error.message}`);
      } finally {
        button.disabled = false;
      }

      return;
    }

    if (action === 'business-status') {
      await handleBusinessStatus(button);
      return;
    }

    if (action === 'approve-payment') {
      await handlePaymentApproval(button);
    }
  }

  moduleView?.addEventListener('click', handleActionClick);

  // Dashboard registrations table.
  $('#pendingBusinessRows')?.addEventListener(
    'click',
    handleActionClick
  );

  // Dashboard client table.
  $('#clientRows')?.addEventListener('click', event => {
    const button = event.target.closest(
      '[data-action="business-details"]'
    );

    if (!button) return;

    showBusinessDetails(button.dataset.id);
  });

  // =========================================================
  // 13. SIDEBAR NAVIGATION - FIXED
  // =========================================================

  function handleNavigation(event) {
    const link = event.target.closest(
      'a, button[data-module], button[data-page]'
    );

    if (!link) return;

    const rawId =
      link.dataset.module ||
      link.dataset.page ||
      link.getAttribute('href');

    const id = normalizeModule(rawId);

    if (!modules[id]) return;

    event.preventDefault();

    if (id === 'dashboard') {
      showDashboard();
    } else {
      renderModule(id);
    }
  }

  // Delegated event listener: gumagana kahit nested ang icon/text sa link.
  sidebar?.addEventListener('click', handleNavigation);

  // Brand link.
  $('.brand')?.addEventListener('click', event => {
    const href = $('.brand')?.getAttribute('href');
    const id = normalizeModule(href);

    if (id === 'dashboard' || href === '#' || !href) {
      event.preventDefault();
      showDashboard();
    }
  });

  // Iba pang dashboard shortcut links.
  $$('.text-link, .table-footer a').forEach(link => {
    link.addEventListener('click', event => {
      const id = normalizeModule(
        link.dataset.module ||
        link.dataset.page ||
        link.getAttribute('href')
      );

      if (!modules[id]) return;

      event.preventDefault();

      if (id === 'dashboard') {
        showDashboard();
      } else {
        renderModule(id);
      }
    });
  });

  // Mobile sidebar toggle.
  $('#menuToggle')?.addEventListener('click', () => {
    sidebar?.classList.toggle('sidebar-open');
  });

  // =========================================================
  // 14. GLOBAL SEARCH
  // =========================================================

  $('#globalSearch')?.addEventListener('input', event => {
    const query = event.target.value.toLowerCase().trim();

    [
      '#clientRows tr',
      '#alertRows tr',
      '#pendingBusinessRows tr',
      '#moduleView tbody tr'
    ].forEach(selector => {
      $$(selector).forEach(row => {
        row.hidden = !row.textContent
          .toLowerCase()
          .includes(query);
      });
    });
  });

  // =========================================================
  // 15. NOTIFICATIONS
  // =========================================================

  $('.notification-button')?.addEventListener('click', () => {
    const pending = pendingBusinesses().length;

    alert(
      `CYBERGUARD NOTIFICATIONS\n\n` +
      `Pending Business Registrations: ${pending}\n\n` +
      `Platform-wide notification feed is not configured yet.`
    );
  });

  // =========================================================
  // 16. AUTHENTICATION AND SUPER ADMIN ACCESS
  // =========================================================

  async function start() {
    if (!window.sb) {
      alert(
        window.CG_CONFIG_ERROR ||
        'Supabase is not configured.'
      );

      location.replace('login.html');
      return;
    }

    const {
      data: { session },
      error: sessionError
    } = await window.sb.auth.getSession();

    if (sessionError || !session) {
      location.replace('login.html');
      return;
    }

    currentUser = session.user;

    try {
      currentProfile = await window.CG.getProfile(
        currentUser.id
      );

      if (
        !currentProfile ||
        currentProfile.role !== 'super_admin' ||
        !currentProfile.is_active
      ) {
        alert(
          'This page is restricted to active Super Admin accounts.'
        );

        location.replace('/dashboard');
        return;
      }

      const name = currentProfile.full_name || 'Super Admin';

      $$('.top-admin b, .admin-mini b').forEach(el => {
        el.textContent = name;
      });

      await loadBaseData();

      renderDashboard();

      setLiveState('Supabase connected');

    } catch (error) {
      console.error(error);

      alert(
        `Could not load Super Admin data:\n${error.message}\n\n` +
        `Check your Supabase configuration, database columns, and RLS policies.`
      );

      setLiveState('Connection error');
    }
  }

  // Logout/session listener.
  window.sb?.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || !session) {
      location.replace('business.html');
    }
  });

  // =========================================================
  // 17. START APPLICATION
  // =========================================================

  start();

})();
