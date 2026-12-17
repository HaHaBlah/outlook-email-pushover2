export const settingsStyles = `
  body {
    font-family: system-ui, -apple-system, sans-serif;
    max-width: 820px;
    margin: 0 auto;
    padding: 20px;
    line-height: 1.5;
    color: #1f2937;
    background: #ffffff;
  }
  h1, h2 { margin-top: 0; }
  h1 { font-size: 1.5rem; }
  h2 { font-size: 1.125rem; margin-bottom: 10px; }
  label { display: block; margin-top: 10px; font-weight: 600; font-size: 0.9rem; }
  input, select, textarea {
    width: 100%;
    padding: 8px;
    margin-top: 4px;
    box-sizing: border-box;
    border: 1px solid #d1d5db;
    border-radius: 4px;
    font-size: 0.9rem;
  }
  input[type="checkbox"] { width: auto; margin-right: 6px; }
  textarea { height: 220px; font-family: monospace; font-size: 12px; }
  textarea.compact { height: 70px; }
  button {
    padding: 8px 14px;
    background: #0070f3;
    color: #fff;
    border: none;
    border-radius: 4px;
    cursor: pointer;
    margin-top: 10px;
    margin-right: 6px;
    font-size: 0.875rem;
  }
  button:hover { background: #005bb5; }
  button.secondary { background: #4b5563; }
  button.secondary:hover { background: #374151; }
  button.danger { background: #dc2626; }
  button.danger:hover { background: #b91c1c; }
  .section { border: 1px solid #e5e7eb; padding: 16px; margin-top: 16px; border-radius: 6px; }
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
  .inline-check { display: flex; align-items: center; margin-top: 10px; font-weight: 500; }
  .hint { font-size: 0.8rem; color: #6b7280; margin-top: 4px; }
  .notification-target {
    border: 1px solid #e5e7eb;
    padding: 12px;
    margin: 10px 0;
    background: #f9fafb;
    border-radius: 6px;
  }
  .notification-target-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .test-result { padding: 8px 10px; margin: 6px 0; border-radius: 4px; font-size: 0.875rem; white-space: pre-wrap; }
  .test-result.pass { background: #d4edda; color: #155724; }
  .test-result.fail { background: #f8d7da; color: #721c24; }
  .hidden { display: none; }
  .token-display {
    background: #f3f4f6;
    padding: 8px 10px;
    border-radius: 4px;
    font-family: monospace;
    font-size: 0.85rem;
    word-break: break-all;
  }
  .chip-group { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 6px; }
  .chip-group label { display: inline-flex; align-items: center; margin-top: 0; font-weight: 400; }
`;
