/* =========================================================
   CYBERGUARD SUPER ADMIN MESSAGING + NOTIFICATIONS
   Loaded after superadmin.js. Intercepts the existing Messages
   and Notifications sidebar links and renders inside #moduleView.
========================================================= */
(() => {
  'use strict';
  document.addEventListener('DOMContentLoaded', () => {
    const $ = (s, root = document) => root.querySelector(s);
    const sidebar = $('#sidebar');
    const moduleView = $('#moduleView');
    if (!sidebar || !moduleView || !window.sb) return;

    let user = null;
    let profile = null;
    let selected = null;
    let realtime = null;
    let active = '';
    let ownerProfiles = [];
    let conversations = [];
    let businessRecords = [];

    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
    const dateText = value => value ? new Date(value).toLocaleString('en-PH', {
      dateStyle: 'medium', timeStyle: 'short'
    }) : '—';
    const css = `<style>
      .cg-comm-grid{display:grid;grid-template-columns:minmax(220px,300px) minmax(0,1fr);gap:16px}
      .cg-comm-list,.cg-comm-thread{background:rgba(15,23,42,.35);border:1px solid rgba(148,163,184,.15);border-radius:12px;overflow:auto}
      .cg-comm-list{max-height:620px}.cg-comm-person{display:block;width:100%;text-align:left;padding:14px;border:0;border-bottom:1px solid rgba(148,163,184,.12);background:transparent;color:inherit;cursor:pointer}
      .cg-comm-person.active{background:rgba(56,189,248,.12)}.cg-comm-person small{display:block;color:#94a3b8;margin-top:5px}
      .cg-comm-chat{padding:16px}.cg-comm-thread{height:430px;padding:14px;margin:14px 0}.cg-chat-message{display:flex;margin:9px 0}.cg-chat-message.mine{justify-content:flex-end}
      .cg-chat-bubble{max-width:min(78%,620px);padding:11px 14px;border-radius:12px;background:rgba(71,85,105,.38);overflow-wrap:anywhere;white-space:pre-wrap}.cg-chat-message.mine .cg-chat-bubble{background:rgba(14,116,144,.35)}
      .cg-chat-bubble small{display:block;margin-top:7px;color:#a5b4c6;font-size:11px}.cg-comm-compose{display:flex;gap:10px}.cg-comm-compose textarea{flex:1;min-height:75px;padding:12px;border-radius:9px;resize:vertical}
      .cg-comm-notice{padding:14px;border-bottom:1px solid rgba(148,163,184,.15)}.cg-comm-notice.unread{background:rgba(56,189,248,.08)}.cg-comm-notice p{white-space:pre-wrap}
      .cg-comm-muted{color:#94a3b8}.cg-comm-error{color:#fda4af}.cg-comm-head{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
      @media(max-width:760px){.cg-comm-grid{grid-template-columns:1fr}.cg-comm-list{max-height:230px}.cg-comm-thread{height:350px}.cg-comm-compose{flex-direction:column}}
    </style>`;

    function heading(title, description, refreshAction = 'cg-comm-refresh') {
      return `<div class="page-heading"><div><p class="eyebrow">SUPER ADMIN WORKSPACE</p><h1>${title}</h1><p class="subheading">${description}</p></div>
        <div class="heading-actions"><button class="btn btn-outline" type="button" data-cg-action="${refreshAction}">↻ Refresh</button>
        <button class="btn btn-outline" type="button" data-cg-action="cg-comm-dashboard">← Dashboard</button></div></div>`;
    }
    function showShell(title, description, body) {
      active = title.toLowerCase();
      moduleView.hidden = false;
      document.querySelectorAll('.main-content > .page-heading,.main-content > .stats-grid,.main-content > .content-grid,.main-content > .alerts-panel,.main-content > .clients-panel,.main-content > .registration-panel').forEach(el => el.hidden = true);
      const crumb = $('.breadcrumb');
      if (crumb) crumb.innerHTML = `Workspace <span>/</span> <b>${esc(title)}</b>`;
      sidebar.querySelectorAll('.nav-link').forEach(a => a.classList.toggle('active', a.hash === `#${active}`));
      moduleView.innerHTML = css + heading(esc(title), esc(description)) + body;
      sidebar.classList.remove('sidebar-open');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    function restoreDashboard() {
      moduleView.hidden = true; moduleView.innerHTML = '';
      document.querySelectorAll('.main-content > .page-heading,.main-content > .stats-grid,.main-content > .content-grid,.main-content > .alerts-panel,.main-content > .clients-panel,.main-content > .registration-panel').forEach(el => el.hidden = false);
      const crumb = $('.breadcrumb'); if (crumb) crumb.innerHTML = 'Workspace <span>/</span> <b>Dashboard</b>';
      sidebar.querySelectorAll('.nav-link').forEach(a => a.classList.toggle('active', a.hash === '#dashboard'));
      active = 'dashboard';
    }
    async function loadOwnersAndConversations() {
      const [owners, convs, businesses] = await Promise.all([
        window.sb.from('profiles').select('id,business_id,full_name,role,is_active').eq('role','business_owner').eq('is_active',true),
        window.sb.from('conversations').select('id,business_id,customer_user_id,created_at,updated_at').order('updated_at',{ascending:false}),
        window.sb.from('businesses').select('id,name,email')
      ]);
      if (owners.error) throw owners.error;
      if (convs.error) throw convs.error;
      if (businesses.error) throw businesses.error;
      ownerProfiles = owners.data || [];
      businessRecords = businesses.data || [];
      const bmap = Object.fromEntries(businessRecords.map(b => [b.id,b]));
      const omap = Object.fromEntries(ownerProfiles.map(p => [p.id,{...p,business:bmap[p.business_id]}]));
      ownerProfiles = ownerProfiles.map(p => omap[p.id]);
      conversations = (convs.data || []).map(c => ({...c, owner:omap[c.customer_user_id], business:bmap[c.business_id]}));
    }
    async function loadUnread() {
      const [messageResult, notificationResult] = await Promise.all([
        window.sb.from('messages').select('id',{count:'exact',head:true}).eq('recipient_id',user.id).eq('is_read',false),
        window.sb.from('notifications').select('id',{count:'exact',head:true}).eq('user_id',user.id).eq('is_read',false)
      ]);
      if (messageResult.error) throw messageResult.error;
      if (notificationResult.error) throw notificationResult.error;
      const messageBadge = $('#cgSuperUnreadCount');
      if (messageBadge) { messageBadge.textContent = String(messageResult.count || 0); messageBadge.hidden = !messageResult.count; }
      let notificationBadge = $('#cgSuperNotificationCount');
      const notificationNav = $('#cgSuperNotificationsNav');
      if (!notificationBadge && notificationNav) {
        notificationBadge = document.createElement('span');
        notificationBadge.id = 'cgSuperNotificationCount';
        notificationBadge.className = 'pending-nav-count';
        notificationNav.appendChild(notificationBadge);
      }
      if (notificationBadge) { notificationBadge.textContent = String(notificationResult.count || 0); notificationBadge.hidden = !notificationResult.count; }
      const topIndicator = $('.notification-button i');
      if (topIndicator) topIndicator.style.display = (notificationResult.count || 0) > 0 ? 'block' : 'none';
    }
    function conversationList() {
      if (!ownerProfiles.length) return '<div class="cg-comm-notice cg-comm-muted">Walang active Business Owner account.</div>';
      return ownerProfiles.map(owner => {
        const conversation = conversations.find(c => c.customer_user_id === owner.id && c.business_id === owner.business_id);
        const isSelected = selected?.customer_user_id === owner.id;
        return `<button type="button" class="cg-comm-person ${isSelected ? 'active' : ''}" data-cg-owner="${esc(owner.id)}">
          <strong>${esc(owner.full_name || 'Business Owner')}</strong><small>${esc(owner.business?.name || 'Business')} · ${esc(owner.business?.email || '')}${conversation ? '' : ' · Start new message'}</small></button>`;
      }).join('');
    }
    async function ensureAdminConversation(ownerId) {
      const owner = ownerProfiles.find(p => p.id === ownerId);
      if (!owner?.business_id) throw new Error('Walang business na naka-link sa Business Owner na ito.');
      let conversation = conversations.find(c => c.customer_user_id === owner.id && c.business_id === owner.business_id);
      if (conversation) return conversation;
      const now = new Date().toISOString();
      const {data,error} = await window.sb.from('conversations').insert({business_id:owner.business_id,customer_user_id:owner.id,created_at:now,updated_at:now})
        .select('id,business_id,customer_user_id,created_at,updated_at').single();
      if (error) throw error;
      conversation = {...data,owner,business:owner.business};
      conversations.unshift(conversation);
      return conversation;
    }
    async function renderMessages() {
      await loadOwnersAndConversations();
      if (!selected && conversations.length) selected = conversations[0];
      showShell('Messages','Two-way private conversations with registered Business Owners.', `<article class="panel" style="padding:18px"><div class="cg-comm-grid"><div><h3>Business Owners</h3><div class="cg-comm-list" id="cgCommList">${conversationList()}</div></div>
        <div class="cg-comm-chat"><div class="cg-comm-head"><div><h3 id="cgCommOwner">${selected ? esc(selected.owner?.full_name || 'Business Owner') : 'Select a conversation'}</h3><p class="cg-comm-muted" id="cgCommBusiness">${selected ? esc(selected.business?.name || '') : 'Pumili ng Business Owner sa listahan.'}</p></div></div>
        <div class="cg-comm-thread" id="cgCommThread"><p class="cg-comm-muted">${selected ? 'Loading messages...' : 'Wala pang napiling conversation.'}</p></div>
        <form class="cg-comm-compose" id="cgCommForm"><textarea id="cgCommInput" maxlength="5000" required placeholder="Isulat ang reply..." ${selected ? '' : 'disabled'}></textarea><button class="btn btn-primary" type="submit" ${selected ? '' : 'disabled'}>Send</button></form></div></div></article>`);
      await loadSelectedMessages();
      await loadUnread();
    }
    async function loadSelectedMessages() {
      const box = $('#cgCommThread'); if (!box) return;
      if (!selected) { box.innerHTML = '<p class="cg-comm-muted">Pumili ng conversation.</p>'; return; }
      const {data,error} = await window.sb.from('messages').select('id,business_id,sender_id,recipient_id,message,is_read,created_at')
        .eq('business_id',selected.business_id).or(`sender_id.eq.${selected.customer_user_id},recipient_id.eq.${selected.customer_user_id}`).order('created_at',{ascending:true}).limit(400);
      if (error) { box.innerHTML = `<p class="cg-comm-error">${esc(error.message)}</p>`; return; }
      const items = data || [];
      box.innerHTML = items.length ? items.map(m => `<div class="cg-chat-message ${m.sender_id === user.id ? 'mine' : 'theirs'}"><div class="cg-chat-bubble">${esc(m.message)}<small>${m.sender_id === user.id ? 'You · Super Admin' : 'Business Owner'} · ${esc(dateText(m.created_at))}</small></div></div>`).join('') : '<p class="cg-comm-muted">Wala pang mensahe sa conversation na ito.</p>';
      box.scrollTop = box.scrollHeight;
      const {error:readError} = await window.sb.from('messages').update({is_read:true}).eq('business_id',selected.business_id).eq('recipient_id',user.id).eq('is_read',false);
      if (readError) console.warn('Unable to mark message read:',readError.message);
      await loadUnread();
    }
    async function sendAdminMessage(event) {
      event.preventDefault(); if (!selected) return;
      const input = $('#cgCommInput'); const text = input?.value.trim(); if (!text) return;
      const button = event.currentTarget.querySelector('[type="submit"]'); if (button) button.disabled = true;
      try {
        const {error} = await window.sb.from('messages').insert({business_id:selected.business_id,sender_id:user.id,recipient_id:selected.customer_user_id,message:text,is_read:false,created_at:new Date().toISOString()});
        if (error) throw error;
        input.value = ''; await loadSelectedMessages();
      } catch (error) { alert(`Hindi naipadala ang reply: ${error.message}`); }
      finally { if (button) button.disabled = false; }
    }
    async function renderNotifications() {
      showShell('Notifications','Platform notices and message alerts sent to the Super Admin account.', '<article class="panel" style="padding:18px"><div class="cg-comm-notices" id="cgCommNotices">Loading notifications...</div></article>');
      const box = $('#cgCommNotices');
      const {data,error} = await window.sb.from('notifications').select('id,business_id,title,body,is_read,created_at').eq('user_id',user.id).order('created_at',{ascending:false}).limit(100);
      if (error) { box.innerHTML = `<p class="cg-comm-error">Hindi ma-load: ${esc(error.message)}</p>`; return; }
      const items = data || [];
      box.innerHTML = items.length ? items.map(n => `<article class="cg-comm-notice ${n.is_read ? '' : 'unread'}"><div class="cg-comm-head"><strong>${esc(n.title)}</strong><small>${esc(dateText(n.created_at))}</small></div><p>${esc(n.body || '')}</p>${n.is_read ? '<small>Read</small>' : `<button class="table-action" type="button" data-cg-read-notice="${esc(n.id)}">Mark as read</button>`}</article>`).join('') : '<div class="cg-comm-notice cg-comm-muted">Wala pang notifications para sa Super Admin.</div>';
    }
    async function markNotice(id) {
      const {error} = await window.sb.from('notifications').update({is_read:true}).eq('id',id).eq('user_id',user.id);
      if (error) alert(`Hindi na-update ang notification: ${error.message}`); else await renderNotifications();
    }
    async function navigate(id) {
      if (id === 'messages') { selected = null; await renderMessages(); }
      else if (id === 'notifications') await renderNotifications();
    }

    sidebar.addEventListener('click', event => {
      const link = event.target.closest('a[href="#messages"],a[href="#notifications"]');
      if (!link) return;
      event.preventDefault(); event.stopImmediatePropagation();
      navigate(link.hash.slice(1)).catch(e => alert(`Hindi mabuksan: ${e.message}`));
    }, true);

    document.addEventListener('click', event => {
      const ownerButton = event.target.closest('[data-cg-owner]');
      if (ownerButton) {
        ensureAdminConversation(ownerButton.dataset.cgOwner)
          .then(conversation => { selected = conversation; return renderMessages(); })
          .catch(e => alert(`Hindi mabuksan ang conversation: ${e.message}`));
        return;
      }
      const readButton = event.target.closest('[data-cg-read-notice]');
      if (readButton) { markNotice(readButton.dataset.cgReadNotice); return; }
      const actionButton = event.target.closest('[data-cg-action]');
      if (!actionButton) return;
      const action = actionButton.dataset.cgAction;
      if (action === 'cg-comm-dashboard') { restoreDashboard(); return; }
      if (action === 'cg-comm-refresh') {
        if (active === 'messages') renderMessages().catch(e => alert(e.message));
        else if (active === 'notifications') renderNotifications().catch(e => alert(e.message));
      }
    });
    moduleView.addEventListener('submit', event => {
      if (event.target.id === 'cgCommForm') sendAdminMessage(event);
    });
    $('.notification-button')?.addEventListener('click', event => {
      event.preventDefault(); event.stopImmediatePropagation();
      navigate('notifications').catch(e => alert(e.message));
    }, true);

    (async () => {
      try {
        const {data:auth,error:authError} = await window.sb.auth.getUser();
        if (authError) throw authError;
        user = auth?.user; if (!user) return;
        const {data:p,error:pError} = await window.sb.from('profiles').select('id,role,is_active,full_name').eq('id',user.id).maybeSingle();
        if (pError) throw pError;
        profile = p;
        if (!profile || profile.role !== 'super_admin' || !profile.is_active) return;
        await loadUnread();
        realtime = window.sb.channel(`cg-superadmin-messages-${user.id}`)
          .on('postgres_changes',{event:'*',schema:'public',table:'messages',filter:`recipient_id=eq.${user.id}`},async () => { await loadUnread(); if (active === 'messages') await loadSelectedMessages(); })
          .on('postgres_changes',{event:'*',schema:'public',table:'notifications',filter:`user_id=eq.${user.id}`},async () => { await loadUnread(); if (active === 'notifications') await renderNotifications(); })
          .subscribe();
      } catch (error) { console.error('Super Admin messaging setup:',error); }
    })();
    window.addEventListener('beforeunload', () => { if (realtime) window.sb.removeChannel(realtime); });
  });
})();
