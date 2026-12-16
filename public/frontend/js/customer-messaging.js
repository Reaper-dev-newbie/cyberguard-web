
/* =========================================================
   CYBERGUARD CUSTOMER MESSAGING
   Business Owner <-> Super Admin

   FEATURES:
   - Supabase messaging
   - Send and receive messages
   - Realtime message updates
   - Unread message counter
   - Mark incoming messages as read
   - Compact chat design
========================================================= */

(() => {
  'use strict';

  document.addEventListener('DOMContentLoaded', async () => {

    const $ = (selector, root = document) =>
      root.querySelector(selector);

    const thread = $('#cgCustomerThread');
    const status = $('#cgCustomerMessageStatus');
    const form = $('#cgCustomerMessageForm');
    const input = $('#cgCustomerMessageInput');
    const refresh = $('#cgCustomerRefresh');
    const badge = $('#sidebarMessageCount');

    if (!thread || !form || !input || !window.sb) return;

    let user = null;
    let profile = null;
    let business = null;
    let channel = null;
    let loading = false;

    /* =====================================================
       COMPACT CHAT DESIGN
    ===================================================== */

    const style = document.createElement('style');

    style.textContent = `
      .cg-customer-messaging-layout {
        display: grid;
        grid-template-columns: minmax(210px, 250px) minmax(0, 1fr);
        gap: 16px;
        align-items: stretch;
      }

      .cg-customer-contact,
      .cg-customer-chat-panel {
        min-width: 0;
        border-radius: 12px;
        overflow: hidden;
      }

      .cg-customer-contact {
        padding: 16px;
      }

      .cg-customer-chat-panel {
        display: flex;
        flex-direction: column;
        min-height: 450px;
        max-height: 620px;
      }

      .cg-customer-contact-heading {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 14px;
      }

      .cg-customer-contact-heading h3 {
        font-size: 14px;
        margin: 0;
      }

      .cg-customer-contact-card {
        display: flex;
        align-items: center;
        gap: 9px;
        flex-wrap: wrap;
      }

      .cg-customer-contact-avatar,
      .cg-customer-chat-avatar {
        width: 36px;
        height: 36px;
        min-width: 36px;
        border-radius: 50%;
        display: grid;
        place-items: center;
        font-size: 12px;
        font-weight: 700;
      }

      .cg-customer-contact-info {
        min-width: 0;
        flex: 1;
      }

      .cg-customer-contact-info strong {
        display: block;
        font-size: 12px;
      }

      .cg-customer-contact-info small {
        font-size: 10px;
      }

      .cg-customer-contact-status {
        font-size: 10px;
      }

      .cg-customer-contact-description {
        margin-top: 18px;
        font-size: 12px;
      }

      .cg-customer-contact-description p {
        font-size: 11px;
        line-height: 1.5;
      }

      .cg-customer-security-note {
        display: flex;
        gap: 8px;
        margin-top: 16px;
        font-size: 11px;
      }

      .cg-customer-security-note small {
        display: block;
        font-size: 10px;
        line-height: 1.4;
      }

      /* CHAT HEADER */

      .cg-customer-chat-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 11px 15px !important;
        flex-shrink: 0;
      }

      .cg-customer-chat-person {
        display: flex;
        align-items: center;
        gap: 9px;
        min-width: 0;
      }

      .cg-customer-chat-person h3 {
        font-size: 13px;
        margin: 0 0 3px;
      }

      .cg-customer-chat-person p {
        font-size: 10px;
        margin: 0;
      }

      .cg-customer-refresh {
        padding: 6px 10px;
        font-size: 11px;
        cursor: pointer;
        white-space: nowrap;
      }

      /* PRIVATE CONVERSATION LABEL */

      .cg-customer-chat-label {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 9px;
        margin: 7px 14px !important;
        font-size: 9px !important;
        flex-shrink: 0;
      }

      .cg-customer-chat-label span {
        height: 1px;
        flex: 1;
      }

      /* MESSAGE THREAD */

      .cg-customer-thread {
        flex: 1;
        min-height: 220px;
        max-height: 390px;
        overflow-y: auto;
        padding: 12px 16px !important;
        scroll-behavior: smooth;
      }

      /* INDIVIDUAL MESSAGE */

      .cg-chat-message {
        display: flex;
        width: 100%;
        margin: 5px 0 !important;
      }

      .cg-chat-message.mine {
        justify-content: flex-end;
      }

      .cg-chat-message.theirs {
        justify-content: flex-start;
      }

      /* SMALLER MESSAGE BUBBLE */

      .cg-chat-bubble {
        display: inline-block;
        width: fit-content;
        max-width: min(65%, 420px);
        padding: 8px 11px !important;
        border-radius: 10px;
        background: rgba(71,85,105,.18);
        font-size: 12px !important;
        line-height: 1.45;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
      }

      .cg-chat-message.mine .cg-chat-bubble {
        background: rgba(14,116,144,.16);
      }

      .cg-chat-bubble small {
        display: block;
        margin-top: 4px !important;
        font-size: 9px !important;
        line-height: 1.3;
        color: #94a3b8;
      }

      .cg-chat-empty,
      .cg-chat-error {
        padding: 12px !important;
        font-size: 12px;
        color: #94a3b8;
        text-align: center;
      }

      .cg-chat-error {
        color: #fda4af;
      }

      /* MESSAGE COMPOSER */

      .cg-customer-compose {
        display: flex;
        align-items: flex-end;
        gap: 9px;
        padding: 11px 14px 5px !important;
        flex-shrink: 0;
      }

      .cg-customer-compose textarea {
        flex: 1;
        width: 100%;
        min-width: 0;
        min-height: 55px !important;
        max-height: 100px;
        resize: vertical;
        padding: 9px 11px !important;
        border-radius: 9px;
        font-family: inherit;
        font-size: 12px !important;
        line-height: 1.4;
      }

      .cg-customer-send {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        padding: 9px 13px !important;
        border-radius: 8px;
        font-size: 11px !important;
        white-space: nowrap;
        cursor: pointer;
        flex-shrink: 0;
      }

      .cg-customer-send:disabled {
        opacity: .55;
        cursor: not-allowed;
      }

      .cg-customer-compose-footer {
        display: flex;
        justify-content: space-between;
        gap: 8px;
        padding: 4px 14px 10px !important;
        font-size: 9px !important;
        flex-shrink: 0;
      }

      /* SCROLLBAR */

      .cg-customer-thread::-webkit-scrollbar {
        width: 5px;
      }

      .cg-customer-thread::-webkit-scrollbar-thumb {
        background: rgba(120,140,170,.35);
        border-radius: 10px;
      }

      /* TABLET AND MOBILE */

      @media (max-width: 900px) {
        .cg-customer-messaging-layout {
          grid-template-columns: 1fr;
        }

        .cg-customer-contact {
          padding: 12px;
        }

        .cg-customer-contact-description,
        .cg-customer-security-note {
          display: none;
        }

        .cg-customer-chat-panel {
          min-height: 420px;
          max-height: 600px;
        }
      }

      @media (max-width: 600px) {
        .cg-customer-chat-panel {
          min-height: 400px;
          max-height: 560px;
        }

        .cg-customer-thread {
          padding: 10px !important;
        }

        .cg-chat-bubble {
          max-width: 82%;
          padding: 7px 9px !important;
          font-size: 11px !important;
        }

        .cg-customer-compose {
          gap: 6px;
          padding: 8px 9px 4px !important;
        }

        .cg-customer-compose textarea {
          min-height: 48px !important;
          font-size: 11px !important;
        }

        .cg-customer-send {
          padding: 9px 10px !important;
          font-size: 10px !important;
        }

        .cg-customer-compose-footer {
          font-size: 8px !important;
          padding: 4px 9px 9px !important;
        }

        .cg-customer-chat-header {
          padding: 9px 10px !important;
        }

        .cg-customer-chat-person h3 {
          font-size: 11px;
        }
      }
    `;

    document.head.appendChild(style);

    /* =====================================================
       HELPERS
    ===================================================== */

    const esc = value =>
      String(value ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      })[c]);

    const dateText = value =>
      value
        ? new Date(value).toLocaleString('en-PH', {
            dateStyle: 'medium',
            timeStyle: 'short'
          })
        : '';

    const setStatus = value => {
      if (status) status.textContent = value;
    };

    /* =====================================================
       RENDER MESSAGES
    ===================================================== */

    function render(items) {

      if (!items.length) {
        thread.innerHTML = `
          <div class="cg-chat-empty">
            Wala pang mensahe. Maaari kang magpadala
            ng mensahe sa Super Admin.
          </div>
        `;
        return;
      }

      thread.innerHTML = items.map(m => {

        const mine = m.sender_id === user.id;

        return `
          <article class="cg-chat-message ${mine ? 'mine' : 'theirs'}">
            <div class="cg-chat-bubble">
              <div>${esc(m.message)}</div>
              <small>
                ${mine ? 'You' : 'Super Admin'}
                · ${esc(dateText(m.created_at))}
              </small>
            </div>
          </article>
        `;

      }).join('');

      thread.scrollTop = thread.scrollHeight;
    }

    /* =====================================================
       GET OR CREATE CONVERSATION
    ===================================================== */

    async function getOrCreateConversation() {

      const { data, error } = await window.sb
        .from('conversations')
        .select('id,business_id,customer_user_id')
        .eq('business_id', business.id)
        .eq('customer_user_id', user.id)
        .maybeSingle();

      if (error) throw error;

      if (data) return data;

      const now = new Date().toISOString();

      const inserted = await window.sb
        .from('conversations')
        .insert({
          business_id: business.id,
          customer_user_id: user.id,
          created_at: now,
          updated_at: now
        })
        .select('id,business_id,customer_user_id')
        .single();

      if (inserted.error) throw inserted.error;

      return inserted.data;
    }

    /* =====================================================
       GET ACTIVE SUPER ADMIN
    ===================================================== */

    async function getActiveSuperAdmin() {

      const { data, error } = await window.sb.rpc(
        'cg_get_active_super_admin'
      );

      if (error) {
        console.error('Super Admin RPC error:', error);

        throw new Error(
          `Hindi makuha ang Super Admin account: ${error.message}`
        );
      }

      const admin = Array.isArray(data) ? data[0] : data;

      if (!admin || !admin.id) {
        throw new Error(
          'Walang active Super Admin account na nahanap.'
        );
      }

      return admin;
    }

    /* =====================================================
       MARK INCOMING MESSAGES AS READ
    ===================================================== */

    async function markIncomingRead() {

      const { error } = await window.sb
        .from('messages')
        .update({ is_read: true })
        .eq('business_id', business.id)
        .eq('recipient_id', user.id)
        .eq('is_read', false);

      if (error) {
        console.warn(
          'Could not mark messages read:',
          error.message
        );
      }
    }

    /* =====================================================
       LOAD MESSAGES
    ===================================================== */

    async function loadMessages() {

      if (loading || !user || !business) return;

      loading = true;

      setStatus('Loading conversation...');

      try {

        const { data, error } = await window.sb
          .from('messages')
          .select(`
            id,
            business_id,
            sender_id,
            recipient_id,
            message,
            is_read,
            created_at
          `)
          .eq('business_id', business.id)
          .or(
            `sender_id.eq.${user.id},recipient_id.eq.${user.id}`
          )
          .order('created_at', { ascending: true })
          .limit(300);

        if (error) throw error;

        const items = data || [];

        render(items);

        let unread = items.filter(m =>
          m.recipient_id === user.id && !m.is_read
        ).length;

        const messagesPageOpen =
          $('#page-messages')?.classList.contains('active');

        if (messagesPageOpen) {
          await markIncomingRead();
          unread = 0;
        }

        if (badge) {
          badge.textContent = String(unread);
          badge.hidden = unread === 0;
        }

        setStatus(
          `${items.length} message${items.length === 1 ? '' : 's'} · ${business.name || 'Your business'}`
        );

      } catch (error) {

        console.error('Customer messages load error:', error);

        thread.innerHTML = `
          <p class="cg-chat-error">
            Hindi ma-load ang messages: ${esc(error.message)}
          </p>
        `;

        setStatus('Message connection error');

      } finally {
        loading = false;
      }
    }

    /* =====================================================
       SEND MESSAGE
    ===================================================== */

    async function sendMessage(event) {

      event.preventDefault();

      const message = input.value.trim();

      if (!message) return;

      const submit = form.querySelector('[type="submit"]');

      if (submit) submit.disabled = true;

      setStatus('Sending message...');

      try {

        const admin = await getActiveSuperAdmin();

        await getOrCreateConversation();

        const { error } = await window.sb
          .from('messages')
          .insert({
            business_id: business.id,
            sender_id: user.id,
            recipient_id: admin.id,
            message: message,
            is_read: false,
            created_at: new Date().toISOString()
          });

        if (error) throw error;

        input.value = '';

        setStatus('Message sent successfully.');

        await loadMessages();

      } catch (error) {

        console.error('Customer message send error:', error);

        setStatus('Message sending failed.');

        alert(
          `Hindi naipadala ang mensahe: ${error.message}`
        );

      } finally {

        if (submit) submit.disabled = false;

      }
    }

    /* =====================================================
       INITIALIZE CUSTOMER ACCOUNT
    ===================================================== */

    try {

      const { data: auth, error: authError } =
        await window.sb.auth.getUser();

      if (authError) throw authError;

      user = auth?.user;

      if (!user) return;

      const { data: p, error: pError } = await window.sb
        .from('profiles')
        .select('id,business_id,role,is_active,full_name')
        .eq('id', user.id)
        .maybeSingle();

      if (pError) throw pError;

      if (
        !p ||
        p.role !== 'business_owner' ||
        !p.is_active ||
        !p.business_id
      ) {
        return;
      }

      profile = p;

      const { data: b, error: bError } = await window.sb
        .from('businesses')
        .select('id,name')
        .eq('id', profile.business_id)
        .maybeSingle();

      if (bError) throw bError;

      if (!b) {
        throw new Error(
          'Hindi makita ang business record ng account.'
        );
      }

      business = b;

      /* Form submission */
      form.addEventListener('submit', sendMessage);

      /* Refresh button */
      refresh?.addEventListener('click', loadMessages);

      /* Reload messages when opening Messages */
      document
        .querySelectorAll('[data-page="messages"]')
        .forEach(link => {

          link.addEventListener('click', () => {
            Promise.resolve().then(loadMessages);
          });

        });

      await loadMessages();

      /* Realtime updates */
      channel = window.sb
        .channel(`cg-customer-messages-${user.id}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'messages',
            filter: `business_id=eq.${business.id}`
          },
          () => {
            loadMessages();
          }
        )
        .subscribe();

    } catch (error) {

      console.error(
        'Customer messaging initialization error:',
        error
      );

      setStatus(
        `Messaging setup error: ${error.message}`
      );

      thread.innerHTML = `
        <p class="cg-chat-error">
          ${esc(error.message)}
        </p>
      `;

    }

    /* =====================================================
       CLEANUP REALTIME CHANNEL
    ===================================================== */

    window.addEventListener('beforeunload', () => {

      if (channel) {
        window.sb.removeChannel(channel);
      }

    });

  });

})();
