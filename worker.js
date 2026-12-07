/* Embolization Inc — site worker
   Serves the static site, plus one server-side route: POST /api/contact.
   Mirrors the Boulder Package Testing setup: the form posts here, and this
   sends the enquiry through Resend (https://resend.com).

   Needs one secret in Cloudflare (Workers & Pages → embolization-inc-site →
   Settings → Variables and Secrets):  RESEND_API_KEY
   and embolizationinc.com verified as a sending domain in Resend.

   Recipients are listed once, below. */

const FROM = 'Embolization Inc Website <website@embolizationinc.com>';
const TO = [
  'inquire@embolizationinc.com',
  'madeline.jones@boulderiq.com',
  'jdeluca@embolizationinc.com',
  'jim.kasic@embolizationinc.com',
];

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

const escapeHtml = (v) =>
  String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

const clean = (v, max = 5000) => String(v ?? '').trim().slice(0, max);

async function handleContact(request, env) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }

  // Bot trap: the hidden _honey field is only ever filled by bots.
  // Answer as if it worked so they don't retry.
  if (clean(body._honey)) return json({ success: true });

  const first = clean(body.first_name, 100);
  const last = clean(body.last_name, 100);
  const email = clean(body.email, 254);
  const institution = clean(body.institution, 200);
  const interest = clean(body.interest, 100);
  const message = clean(body.message);

  if (!first || !last || !email) return json({ error: 'Missing required fields' }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Invalid email' }, 400);

  // Full submission goes to the Worker's logs (Cloudflare → embolization-inc-site →
  // Observability / Logs) so it can be recovered even if the email is lost.
  console.log('[contact] received:', JSON.stringify(
    { first_name: first, last_name: last, email, institution, interest, message }, null, 2));

  if (!env.RESEND_API_KEY) {
    console.error('[contact] RESEND_API_KEY is not set');
    return json({ error: 'Email not configured' }, 500);
  }

  const fields = [
    ['Name', `${first} ${last}`],
    ['Email', email],
    ['Institution / practice', institution || '(not provided)'],
    ['Interested in', interest || '(not provided)'],
    ['Message', message || '(not provided)'],
  ];

  const html = `<h2>New Website Request — Embolization Inc</h2>
<table cellpadding="6" cellspacing="0">
${fields
  .map(
    ([k, v]) =>
      `<tr><td valign="top"><strong>${escapeHtml(k)}</strong></td><td>${escapeHtml(v).replace(/\n/g, '<br>')}</td></tr>`
  )
  .join('\n')}
</table>`;
  const text = fields.map(([k, v]) => `${k}: ${v}`).join('\n');

  const subjectWho = institution || `${first} ${last}`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: FROM,
      to: TO,
      reply_to: email,
      subject: `New Website Request from ${subjectWho}${interest ? ` — ${interest}` : ''}`,
      html,
      text,
    }),
  });

  if (!res.ok) {
    console.error('[contact] send failed:', res.status, await res.text());
    return json({ error: 'Email delivery failed' }, 502);
  }

  return json({ success: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/contact') return handleContact(request, env);
    return env.ASSETS.fetch(request);
  },
};
