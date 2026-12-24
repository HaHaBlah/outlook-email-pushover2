export const settingsStyles = `
  :root {
    --bg: #f3f5f9;
    --surface: #ffffff;
    --surface-alt: #f8fafc;
    --border: #d9e0ea;
    --text: #111827;
    --muted: #5b6472;
    --primary: #0070f3;
    --primary-hover: #005bb5;
    --secondary: #475569;
    --secondary-hover: #334155;
    --danger: #dc2626;
    --danger-hover: #b91c1c;
    --ok-bg: #dcfce7;
    --ok-text: #166534;
    --warn-bg: #fef3c7;
    --warn-text: #92400e;
    --err-bg: #fee2e2;
    --err-text: #991b1b;
    --info-bg: #eff6ff;
    --info-text: #1e40af;
    --input-bg: #ffffff;
    --code-bg: #f1f5f9;
    --shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0b1020;
      --surface: #131b2e;
      --surface-alt: #0f172a;
      --border: #253048;
      --text: #f3f6fb;
      --muted: #9aa7bd;
      --primary: #3b82f6;
      --primary-hover: #2563eb;
      --secondary: #475569;
      --secondary-hover: #64748b;
      --danger: #ef4444;
      --danger-hover: #dc2626;
      --ok-bg: #0f2f1f;
      --ok-text: #86efac;
      --warn-bg: #3b2606;
      --warn-text: #fcd34d;
      --err-bg: #3f1519;
      --err-text: #fca5a5;
      --info-bg: #172554;
      --info-text: #bfdbfe;
      --input-bg: #0f172a;
      --code-bg: #0f172a;
      --shadow: 0 2px 12px rgba(0, 0, 0, 0.35);
    }
  }
  * { box-sizing: border-box; }
  body {
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    max-width: 880px;
    margin: 0 auto;
    padding: 16px 16px 96px;
    line-height: 1.5;
    color: var(--text);
    background: var(--bg);
  }
  h1, h2, h3 { margin-top: 0; }
  h1 { font-size: 1.45rem; letter-spacing: -0.02em; margin-bottom: 0; }
  h2 { font-size: 1.1rem; margin-bottom: 10px; }
  h3 { font-size: 0.98rem; margin: 14px 0 6px; }
  p { margin: 6px 0; }
  a { color: var(--primary); }
  label { display: block; margin-top: 10px; font-weight: 600; font-size: 0.87rem; }
  input, select, textarea {
    width: 100%;
    padding: 8px 10px;
    margin-top: 4px;
    border: 1px solid var(--border);
    border-radius: 6px;
    font-size: 0.9rem;
    background: var(--input-bg);
    color: var(--text);
  }
  input:focus, select:focus, textarea:focus { outline: 2px solid var(--primary); outline-offset: 1px; }
  input[type="checkbox"] { width: auto; margin: 0 8px 0 0; }
  textarea { height: 200px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  textarea.compact { height: 68px; font-family: inherit; font-size: 0.88rem; }
  button {
    padding: 8px 13px;
    background: var(--primary);
    color: #fff;
    border: none;
    border-radius: 6px;
    cursor: pointer;
    margin-top: 10px;
    margin-right: 6px;
    font-size: 0.86rem;
    font-weight: 600;
    transition: background 0.15s ease, opacity 0.15s ease;
  }
  button:hover:not(:disabled) { background: var(--primary-hover); }
  button:disabled { opacity: 0.6; cursor: wait; }
  button.secondary { background: var(--secondary); }
  button.secondary:hover:not(:disabled) { background: var(--secondary-hover); }
  button.danger { background: var(--danger); }
  button.danger:hover:not(:disabled) { background: var(--danger-hover); }
  button.pill {
    background: var(--surface-alt);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 6px 12px;
    font-size: 0.83rem;
    margin-top: 6px;
  }
  button.pill:hover:not(:disabled) { border-color: var(--primary); color: var(--primary); background: var(--info-bg); }
  button.small { padding: 5px 10px; font-size: 0.8rem; margin-top: 6px; }
  button.copied { background: var(--ok-text); color: #ffffff; }
  .topbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    margin-bottom: 12px;
  }
  .topbar-brand { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .topbar-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
  .topbar-actions button { margin-top: 0; margin-right: 0; }
  .badge {
    display: inline-flex;
    align-items: center;
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 0.78rem;
    font-weight: 600;
    background: var(--info-bg);
    color: var(--info-text);
  }
  .badge.ok { background: var(--ok-bg); color: var(--ok-text); }
  .badge.warn { background: var(--warn-bg); color: var(--warn-text); }
  .section {
    background: var(--surface);
    border: 1px solid var(--border);
    padding: 16px;
    margin-top: 14px;
    border-radius: 10px;
    box-shadow: var(--shadow);
  }
  .welcome-banner {
    background: var(--info-bg);
    border: 1px solid var(--primary);
    color: var(--text);
    padding: 16px;
    margin-top: 12px;
    border-radius: 10px;
  }
  .welcome-banner h2 { color: var(--info-text); margin-bottom: 6px; }
  .welcome-banner .hint { color: var(--text); opacity: 0.85; }
  .quick-start .step {
    border: 1px solid var(--border);
    background: var(--surface-alt);
    border-radius: 8px;
    padding: 12px;
    margin-top: 10px;
  }
  .quick-start .step.done { border-color: var(--ok-text); }
  .step-head { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 0.94rem; }
  .step-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: 999px;
    background: var(--primary);
    color: #fff;
    font-size: 0.78rem;
    flex-shrink: 0;
  }
  .step.done .step-num { background: var(--ok-text); }
  .channel-pills, .preset-pills, .tab-bar { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; align-items: center; }
  .tab-btn.active { background: var(--primary); color: #fff; border-color: var(--primary); }
  .tab-panel { margin-top: 10px; font-size: 0.88rem; color: var(--muted); }
  .tab-panel ol { margin: 6px 0; padding-left: 18px; }
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
  .inline-check { display: flex; align-items: center; margin-top: 10px; font-weight: 500; cursor: pointer; }
  .inline-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
  .inline-row input { flex: 1 1 140px; margin-top: 0; }
  .inline-row button { margin-top: 0; }
  .hint { font-size: 0.81rem; color: var(--muted); margin-top: 4px; }
  .notification-target, .profile-category {
    border: 1px solid var(--border);
    padding: 12px;
    margin: 10px 0;
    background: var(--surface-alt);
    border-radius: 8px;
  }
  .notification-target-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .notification-target-header button { margin-top: 0; }
  details.section-details { padding: 0; overflow: hidden; }
  details.section-details > summary {
    padding: 14px 16px;
    cursor: pointer;
    font-weight: 700;
    font-size: 1.02rem;
    list-style: none;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  details.section-details > summary::-webkit-details-marker { display: none; }
  details.section-details > summary::after { content: "Show"; font-size: 0.8rem; color: var(--primary); font-weight: 600; }
  details.section-details[open] > summary::after { content: "Hide"; }
  details.section-details .details-body { padding: 0 16px 16px; border-top: 1px solid var(--border); }
  details.sub-details {
    margin-top: 10px;
    border: 1px dashed var(--border);
    border-radius: 6px;
    padding: 6px 10px;
  }
  details.sub-details > summary { cursor: pointer; font-size: 0.84rem; font-weight: 600; color: var(--muted); }
  .test-result { padding: 9px 11px; margin: 8px 0 0; border-radius: 6px; font-size: 0.86rem; white-space: pre-wrap; word-break: break-word; }
  .test-result.pass { background: var(--ok-bg); color: var(--ok-text); }
  .test-result.fail { background: var(--err-bg); color: var(--err-text); }
  .hidden { display: none !important; }
  .token-display {
    background: var(--code-bg);
    border: 1px solid var(--border);
    padding: 8px 10px;
    border-radius: 6px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.83rem;
    word-break: break-all;
    margin-top: 4px;
  }
  .chip-group { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 6px; }
  .chip-group label { display: inline-flex; align-items: center; margin-top: 0; font-weight: 400; }
  .btn-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 10px; }
  .btn-bar button { margin-top: 0; margin-right: 0; }
  .sticky-save-bar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    background: var(--surface);
    border-top: 1px solid var(--border);
    box-shadow: 0 -4px 16px rgba(15, 23, 42, 0.08);
    padding: 10px 16px;
    z-index: 50;
  }
  .sticky-save-inner {
    max-width: 880px;
    margin: 0 auto;
    padding: 0 16px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .sticky-save-inner button { margin-top: 0; margin-right: 0; }
  .save-status { font-size: 0.87rem; color: var(--muted); }
  .save-status.dirty { color: var(--warn-text); font-weight: 600; }
  .save-status.ok { color: var(--ok-text); font-weight: 600; }
  .save-status.err { color: var(--err-text); font-weight: 600; }
  .empty-state {
    border: 1px dashed var(--border);
    border-radius: 8px;
    padding: 14px;
    text-align: center;
    color: var(--muted);
    font-size: 0.9rem;
    margin: 10px 0;
  }
  @media (max-width: 600px) {
    body { padding: 12px 12px 104px; }
    .section { padding: 13px; }
    .sticky-save-inner { padding: 0; flex-direction: column; align-items: stretch; }
    .sticky-save-inner button { width: 100%; }
  }
`;
