/**
 * What a person sees when they open an invitation link in a browser. The invitation itself (after #) never reaches
 * the service: only the page's own script reads it, to copy the whole link for pasting into the app.
 */
export const INSTALL_URL = 'https://github.com/mohamedfashraf/clinic-system/releases/latest'

export const isInvitePath = (path: string): boolean => /^\/j\/[0-9a-f]{32}\/?$/.test(path)

export function invitePage(): Response {
  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<title>Clinic Manager</title>
<style>
  :root { color-scheme: dark; --bg: #111113; --card: #1b1b1f; --line: #2c2c31; --text: #ececee; --dim: #9a9aa2; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--text);
    font: 15px/1.6 "Segoe UI", Tahoma, system-ui, sans-serif; padding: 16px; }
  .card { width: 100%; max-width: 460px; background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 24px; }
  h1 { font-size: 19px; margin: 0 0 4px; }
  p { margin: 0 0 16px; color: var(--dim); }
  ol { margin: 0 0 20px; padding-inline-start: 22px; }
  li { margin-bottom: 6px; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  a.btn, button { flex: 1; min-width: 150px; text-align: center; font: inherit; font-weight: 600; padding: 9px 14px; border-radius: 6px;
    cursor: pointer; text-decoration: none; border: 1px solid var(--line); }
  button { background: #ececee; color: #111113; border-color: #ececee; }
  a.btn { background: transparent; color: var(--text); }
  .en { direction: ltr; text-align: left; border-top: 1px solid var(--line); margin-top: 22px; padding-top: 18px; }
  .ok { color: #7bd88f; min-height: 1.6em; margin: 10px 0 0; font-size: 14px; }
</style>
</head>
<body>
<main class="card">
  <section>
    <h1>دعوة للانضمام إلى العيادة</h1>
    <p>هذا الرابط يُفتح داخل برنامج إدارة العيادة (Clinic Manager) وليس في المتصفح.</p>
    <ol>
      <li>ثبّت البرنامج على هذا الجهاز (إن لم يكن مثبتاً).</li>
      <li>في الشاشة الأولى اختر «الانضمام إلى عيادتي».</li>
      <li>الصق الدعوة واكتب كلمة المرور التي أعطاك إياها المسؤول.</li>
    </ol>
    <div class="row">
      <button type="button" data-copy>نسخ الدعوة</button>
      <a class="btn" href="${INSTALL_URL}" rel="noreferrer">تحميل البرنامج</a>
    </div>
    <p class="ok" data-ok hidden>تم النسخ. الصقها الآن في البرنامج.</p>
  </section>
  <section class="en" lang="en" dir="ltr">
    <h1>You are invited to a clinic</h1>
    <p>This link opens in the Clinic Manager app, not in the browser.</p>
    <ol>
      <li>Install the app on this PC (if it isn't already).</li>
      <li>On the first screen, choose "Join my clinic".</li>
      <li>Paste the invitation and type the password the admin gave you.</li>
    </ol>
    <div class="row">
      <button type="button" data-copy>Copy invitation</button>
      <a class="btn" href="${INSTALL_URL}" rel="noreferrer">Download the app</a>
    </div>
    <p class="ok" data-ok hidden>Copied. Now paste it in the app.</p>
  </section>
</main>
<script>
  const link = location.href
  for (const b of document.querySelectorAll('[data-copy]')) b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(link) } catch {
      const t = document.createElement('textarea'); t.value = link; document.body.append(t); t.select(); document.execCommand('copy'); t.remove()
    }
    for (const o of document.querySelectorAll('[data-ok]')) o.hidden = false
  })
</script>
</body>
</html>`
  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  })
}
