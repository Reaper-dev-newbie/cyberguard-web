# Connect HomeBrew Cafe to CyberGuard

Flow: cafe server -> (signed webhook) -> CyberGuard bridge -> Activity Monitoring.
The cafe calls out over HTTPS, so no inbound port is opened on the cafe's PC.
Records only. The bridge does not create incidents automatically (see paper, Scope and limitations).

## 1. CyberGuard: create the bridge key (owner logs in first)
Log in as the business owner on customer-dashboard, open the browser console (F12), and run:

    await sb.rpc('create_integration_key', { p_name: 'HomeBrew Cafe' })

Copy the returned `cg_...` value. It is shown only once.

## 2. Deploy the bridge (Supabase CLI)
    supabase login
    supabase link --project-ref lafxrcgeytctibhvtwkv
    supabase secrets set CYBERGUARD_KEY=cg_PASTE_KEY_HERE
    supabase functions deploy cafe-bridge --no-verify-jwt

`--no-verify-jwt` is needed because the cafe sends no Supabase login. The HMAC signature is the check.

The bridge URL is:
    https://lafxrcgeytctibhvtwkv.supabase.co/functions/v1/cafe-bridge

## 3. Cafe: register the webhook (cafe owner, admin key)
    $body = @{ url = 'https://lafxrcgeytctibhvtwkv.supabase.co/functions/v1/cafe-bridge';
               events = @('order.paid','order.cancelled','order.status_changed','menu.updated','business.updated') } | ConvertTo-Json
    $hook = Invoke-RestMethod -Method Post http://CAFE-ADDRESS/api/v1/webhooks `
      -Headers @{ 'X-API-Key' = 'ADMIN_KEY' } -ContentType 'application/json' -Body $body
    $hook.secret

Send the `secret` back through the password manager. It is shown once.

## 4. CyberGuard: set the signing secret
    supabase secrets set CAFE_WEBHOOK_SECRET=PASTE_SECRET_HERE
    supabase functions deploy cafe-bridge --no-verify-jwt

## 5. Test
- Cafe owner: `POST /api/v1/webhooks/<id>/test` (sends `webhook.test`).
- Check the delivery in `GET /api/v1/webhooks/<id>/deliveries`. Status should be 200.
- CyberGuard: Activity Monitoring should show a `webhook.test` row from the cafe.

## Limits to know
- The business must be approved in CyberGuard. Otherwise the key is refused.
- Keys allow 60 calls per minute. A busy cafe may need a higher limit.
- Webhooks are at-least-once, so one event may appear twice. Deduplicate later by entity id if needed.
- Customer name and phone are not sent to CyberGuard.
- Change the kit's default keys (`dev-admin-key`, `dev-pos-key`) before going live, as the kit's own README says.
