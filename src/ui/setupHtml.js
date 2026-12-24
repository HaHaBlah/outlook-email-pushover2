function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

const setupStyles = `
  :root {
    --bg: #f3f5f9;
    --surface: #ffffff;
    --border: #d9e0ea;
    --text: #111827;
    --muted: #5b6472;
    --primary: #0070f3;
    --primary-hover: #005bb5;
    --danger-bg: #fee2e2;
    --danger-text: #991b1b;
    --info-bg: #eff6ff;
    --info-text: #1e40af;
    --input-bg: #ffffff;
    --shadow: 0 12px 32px rgba(15, 23, 42, 0.08);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0b1020;
      --surface: #131b2e;
      --border: #253048;
      --text: #f3f6fb;
      --muted: #9aa7bd;
      --primary: #3b82f6;
      --primary-hover: #2563eb;
      --danger-bg: #3f1519;
      --danger-text: #fca5a5;
      --info-bg: #172554;
      --info-text: #bfdbfe;
      --input-bg: #0f172a;
      --shadow: 0 14px 36px rgba(0, 0, 0, 0.45);
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    background: var(--bg);
    color: var(--text);
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    line-height: 1.5;
  }
  .card {
    width: 100%;
    max-width: 440px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 28px;
    box-shadow: var(--shadow);
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--info-bg);
    color: var(--info-text);
    font-size: 0.78rem;
    font-weight: 600;
    margin-bottom: 14px;
  }
  h1 { margin: 0 0 8px; font-size: 1.45rem; letter-spacing: -0.02em; }
  p { margin: 0 0 18px; color: var(--muted); font-size: 0.95rem; }
  label { display: block; font-size: 0.88rem; font-weight: 600; margin-bottom: 6px; }
  input {
    width: 100%;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    font-size: 0.95rem;
    background: var(--input-bg);
    color: var(--text);
  }
  input:focus { outline: 2px solid var(--primary); outline-offset: 1px; }
  button {
    width: 100%;
    margin-top: 14px;
    padding: 11px 16px;
    border: none;
    border-radius: 8px;
    background: var(--primary);
    color: #ffffff;
    font-size: 0.95rem;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.15s ease, opacity 0.15s ease;
  }
  button:hover:not(:disabled) { background: var(--primary-hover); }
  button:disabled { opacity: 0.65; cursor: wait; }
  details {
    margin-top: 14px;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px 12px;
  }
  summary {
    cursor: pointer;
    font-size: 0.88rem;
    font-weight: 600;
    color: var(--muted);
    user-select: none;
  }
  .opt-body { margin-top: 10px; }
  .hint { font-size: 0.8rem; color: var(--muted); margin-top: 6px; }
  .error {
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--danger-bg);
    color: var(--danger-text);
    font-size: 0.88rem;
  }
  .hidden { display: none; }
  .steps {
    margin: 0 0 18px;
    padding-left: 18px;
    color: var(--muted);
    font-size: 0.88rem;
  }
  .steps li { margin-bottom: 4px; }
`;

export function renderSetupHtml({ mode = "login", errorMessage = "", fromSettings = false } = {}) {
  const isSetup = mode === "setup";
  const initialError = errorMessage
    ? `<div id="errorBox" class="error" role="alert">${escapeHtml(errorMessage)}</div>`
    : `<div id="errorBox" class="error hidden" role="alert"></div>`;

  if (isSetup) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>First-Run Setup — Email Triage</title>
  <style>${setupStyles}</style>
</head>
<body>
  <main class="card">
    <div class="badge">Ready to configure</div>
    <h1>Your Email Triage Worker is Live!</h1>
    <p>Create your workspace in one click. We will generate private admin and webhook tokens automatically and sign you in.</p>
    <ol class="steps">
      <li>Pick a push channel (ntfy, Telegram, Discord, Pushover, Slack...)</li>
      <li>Run a quick test alert to verify delivery</li>
      <li>Connect email forwarding or Cloudflare Email Routing</li>
    </ol>
    <form id="setupForm">
      <button type="submit" id="submitBtn">Create Workspace &amp; Open Settings</button>
      <details>
        <summary>Optional: set a custom admin password</summary>
        <div class="opt-body">
          <label for="customToken">Custom Admin Token (min 8 characters)</label>
          <input type="password" id="customToken" minlength="8" autocomplete="new-password" placeholder="Leave blank to auto-generate">
          <div class="hint">Stored securely in your workspace store. You will see it once after setup to bookmark or back up.</div>
        </div>
      </details>
      ${initialError}
    </form>
  </main>
  <script>
    const form = document.getElementById('setupForm');
    const submitBtn = document.getElementById('submitBtn');
    const errorBox = document.getElementById('errorBox');
    const customToken = document.getElementById('customToken');
    const showError = (msg) => { errorBox.textContent = msg; errorBox.classList.remove('hidden'); };
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.classList.add('hidden');
      const chosen = customToken.value.trim();
      if (chosen && chosen.length < 8) {
        showError('Custom admin token must be at least 8 characters.');
        customToken.focus();
        return;
      }
      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating workspace...';
      try {
        const res = await fetch('/setup/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify(chosen ? { adminToken: chosen } : {})
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showError(data.error || 'Setup failed (' + res.status + ').');
          submitBtn.disabled = false;
          submitBtn.textContent = 'Create Workspace & Open Settings';
          return;
        }
        try {
          if (data.adminToken) sessionStorage.setItem('et_welcome_token', data.adminToken);
        } catch {}
        window.location.assign(data.redirectUrl || '/settings?welcome=1');
      } catch {
        showError('Network error while creating workspace. Please try again.');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Create Workspace & Open Settings';
      }
    });
  </script>
</body>
</html>`;
  }

  const subtitle = fromSettings
    ? "Enter your ADMIN_TOKEN to unlock settings and diagnostics."
    : "Sign in with your ADMIN_TOKEN to manage push targets, rules, and tests.";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Sign In — Email Triage</title>
  <style>${setupStyles}</style>
</head>
<body>
  <main class="card">
    <div class="badge">Protected workspace</div>
    <h1>Email Triage Settings</h1>
    <p>${escapeHtml(subtitle)}</p>
    <form id="loginForm">
      <label for="tokenInput">Admin Token</label>
      <input type="password" id="tokenInput" autocomplete="current-password" autofocus required placeholder="Paste your ADMIN_TOKEN">
      <button type="submit" id="submitBtn">Sign In</button>
      <div class="hint">Your session is stored in an HttpOnly cookie so you stay signed in across reloads.</div>
      ${initialError}
    </form>
  </main>
  <script>
    const form = document.getElementById('loginForm');
    const tokenInput = document.getElementById('tokenInput');
    const submitBtn = document.getElementById('submitBtn');
    const errorBox = document.getElementById('errorBox');
    const showError = (msg) => { errorBox.textContent = msg; errorBox.classList.remove('hidden'); };
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.classList.add('hidden');
      const token = tokenInput.value.trim();
      if (!token) {
        showError('Please enter your admin token.');
        tokenInput.focus();
        return;
      }
      submitBtn.disabled = true;
      submitBtn.textContent = 'Signing in...';
      try {
        const res = await fetch('/setup/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({ token })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showError(data.error || 'Invalid admin token.');
          submitBtn.disabled = false;
          submitBtn.textContent = 'Sign In';
          tokenInput.select();
          return;
        }
        window.location.assign(data.redirectUrl || '/settings');
      } catch {
        showError('Network error while signing in. Please try again.');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Sign In';
      }
    });
  </script>
</body>
</html>`;
}
