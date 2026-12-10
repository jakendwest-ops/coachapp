// CoachApp — invite-solo-user Edge Function (2026-08-09; hardened 2026-12-10 to match invite-client)
//
// Creates a brand-new, standalone solo/personal account: sends a real Supabase invite email, then
// (bypassing RLS via the service-role client, which only Edge Functions may safely hold) sets
// profiles.role='solo' and creates the self-referential `clients` row (user_id = own account,
// coach_id = null). Never creates a coach_id-linked row — this account is never "someone's client" at
// any point, unlike the existing invite-client function used for coach->client invites.
//
// Deployed via the Supabase Dashboard (Edge Functions -> invite-solo-user -> Code -> paste this file's
// contents -> Deploy). Not deployable from this repo directly -- no Supabase CLI/config is tracked here.
// The deployed copy is what runs: editing this file changes nothing until the same text is pasted. Keep the two identical.
// SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are injected automatically by Supabase
// into every deployed function's runtime -- nothing to configure manually.
//
// SECURITY: the caller's identity is resolved from their OWN Authorization header (never trusted from
// the request body) and hard-gated to the owner account server-side. The client-side Settings-card
// check (js/app-progress.js) that hides this feature from everyone else is a UI convenience only --
// this check is what actually stops any other authenticated user (coach, client, or solo) from calling
// this URL directly and provisioning arbitrary accounts.

// Pinned to the exact supabase-js the app itself loads (index.html), from npm rather than a floating CDN tag (2026-12-10):
// this code holds the service-role key, so a third-party release must not be able to change what it runs.
import { createClient } from 'npm:@supabase/supabase-js@2.117.2'

const OWNER_EMAIL = 'jakendwest@gmail.com'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// Every refusal is a fixed message: raw database or auth error text goes to the function's own log, never to the browser.
function json(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}
const FAILED = 'Invite failed - try again'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return json({ error: 'Not signed in' }, 401)

    let body: { email?: unknown, name?: unknown }
    try { body = await req.json() } catch { return json({ error: 'email and name are required' }, 400) }
    if (!body || typeof body !== 'object') return json({ error: 'email and name are required' }, 400)
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!email || !name) return json({ error: 'email and name are required' }, 400)

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const anonKey     = Deno.env.get('SUPABASE_ANON_KEY')!

    // Resolve WHO is calling from their own token -- never trust a client-supplied identity claim.
    const callerClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } })
    const { data: { user: caller }, error: callerErr } = await callerClient.auth.getUser()
    if (callerErr || !caller) return json({ error: 'Not signed in' }, 401)

    // Hard server-side gate -- see file header. Not optional, not a stand-in for the UI check.
    if (caller.email?.toLowerCase() !== OWNER_EMAIL) return json({ error: 'Not authorized' }, 403)

    // Privileged client -- service role, bypasses RLS. Only ever constructed after the gate above.
    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

    // Find an existing account with this email on EVERY page of users, following GoTrue's own nextPage. Until 2026-12-10 only
    // the first page was read, so past one page an existing account was missed and the role write below would have converted
    // it. A list too long to finish refuses rather than passes (same rule as invite-client).
    let already: { id: string } | null = null
    let listed = false
    for (let page = 1; page <= 50; page++) {
      const { data: list, error: listErr } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
      if (listErr) { console.error('invite-solo-user: listUsers failed'); return json({ error: FAILED }, 500) }
      const users = list?.users ?? []
      const hit = users.find(u => u.email?.toLowerCase() === email)
      if (hit) { already = { id: hit.id }; listed = true; break }
      if (!list?.nextPage || !users.length) { listed = true; break }
    }
    if (!listed) { console.error('invite-solo-user: user list not finished'); return json({ error: FAILED }, 500) }

    let userId: string
    if (already) {
      // Refuse to silently reassign an existing coach/client account into a solo account -- only a
      // genuine re-run of THIS SAME invite (already role='solo') is safe to proceed past this point.
      const { data: existingProfile, error: existingProfErr } = await admin.from('profiles').select('role').eq('id', already.id).maybeSingle()
      if (existingProfErr) { console.error('invite-solo-user: profile read failed', { userId: already.id }); return json({ error: FAILED }, 500) }
      if (existingProfile?.role && existingProfile.role !== 'solo') {
        return json({ error: 'This email already has an account that is not a solo account - use a different email' }, 409)
      }
      userId = already.id
    } else {
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
        data: { full_name: name },
        redirectTo: 'https://jakendwest-ops.github.io/coachapp/',
      })
      if (error || !data?.user) { console.error('invite-solo-user: inviteUserByEmail failed'); return json({ error: FAILED }, 500) }
      userId = data.user.id
    }

    // Never convert an account a coach's client row links (as invite-client checks after its invite). The list above cannot see an
    // account created between it and the invite: the invite then returns that EXISTING user, and the role write below would make a
    // coach's client 'solo'. Read before any write.
    const { data: linkedRows, error: linkedErr } = await admin.from('clients').select('id, coach_id').eq('user_id', userId)
    if (linkedErr) { console.error('invite-solo-user: client read failed', { userId }); return json({ error: FAILED }, 500) }
    if ((linkedRows ?? []).some(r => r.coach_id != null)) {
      return json({ error: 'This email already has an account that is not a solo account - use a different email' }, 409)
    }

    // handle_new_user (a DB trigger, not tracked in this repo) already created a default profiles row the moment the auth row landed
    // (default role 'coach'). Upsert, as invite-client does: an update alone would report success having changed nothing if that row
    // were missing.
    const { error: profErr } = await admin.from('profiles').upsert({ id: userId, role: 'solo', full_name: name })
    if (profErr) { console.error('invite-solo-user: profile write failed', { userId }); return json({ error: FAILED }, 500) }

    // Self-referential clients row -- user_id points to their OWN account, coach_id stays null forever.
    if (!(linkedRows ?? []).length) {
      const { error: clientErr } = await admin.from('clients').insert({ user_id: userId, coach_id: null, full_name: name, email })
      if (clientErr) { console.error('invite-solo-user: client insert failed', { userId }); return json({ error: FAILED }, 500) }
    }

    return json({ userId }, 200)
  } catch (_err) {
    console.error('invite-solo-user: unexpected error')
    return json({ error: FAILED }, 500)
  }
})
