export const settingsUiHelpers = `
  const CHANNEL_HINTS = {
    ntfy: 'No account needed. A private topic is auto-generated for you — subscribe to it in the ntfy app or open the link below.',
    pushover: 'Open pushover.net to copy your User Key, and pushover.net/apps/build to create an App Token.',
    telegram: 'Step 1: Create a bot with @BotFather and paste Bot Token. Step 2: Message your bot /start, then click Detect Chat ID.',
    discord: 'Channel Settings -> Integrations -> Webhooks -> New Webhook. Set channel notifications to All Messages for mobile push.',
    slack: 'Create an Incoming Webhook in your Slack app and paste the URL below.',
    bark: 'Copy the Device Token shown on the home screen of the Bark iOS app.'
  };

  const OPENAI_HOST_PRESETS = [
    { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
    { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
    { label: 'Ollama (Local)', baseUrl: 'http://localhost:11434/v1', model: 'llama3.2' }
  ];

  const PUSHOVER_SOUNDS = [
    'pushover', 'bike', 'bugle', 'cashregister', 'classical', 'cosmic',
    'falling', 'gamelan', 'incoming', 'intermission', 'magic', 'mechanical',
    'pianobar', 'siren', 'spacealarm', 'tugboat', 'alien', 'climb',
    'persistent', 'echo', 'updown', 'vibrate', 'none'
  ];

  const generateNtfyTopic = () => {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = new Uint8Array(10);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    let suffix = '';
    for (let i = 0; i < bytes.length; i++) suffix += alphabet[bytes[i] % alphabet.length];
    return 'email-triage-' + suffix;
  };

  const getBrowserTimezoneOffset = () => -new Date().getTimezoneOffset();

  const formatUtcOffset = (minutes) => {
    const num = Number(minutes) || 0;
    const sign = num >= 0 ? '+' : '-';
    const abs = Math.abs(num);
    const hrs = String(Math.floor(abs / 60)).padStart(2, '0');
    const mins = String(abs % 60).padStart(2, '0');
    return 'UTC' + sign + hrs + ':' + mins;
  };

  const fallbackCopyText = (text) => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  };

  const copyWithFeedback = async (btn, text) => {
    const value = String(text || '').trim();
    if (!value || value.startsWith('(')) return;
    let ok = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try { await navigator.clipboard.writeText(value); ok = true; } catch { ok = fallbackCopyText(value); }
    } else {
      ok = fallbackCopyText(value);
    }
    if (!ok || !btn) return;
    const prev = btn.dataset.origLabel || btn.textContent;
    btn.dataset.origLabel = prev;
    btn.textContent = 'Copied ✓';
    btn.classList.add('copied');
    setTimeout(() => {
      btn.textContent = prev;
      btn.classList.remove('copied');
    }, 1800);
  };

  const withButtonLoading = async (btn, busyLabel, fn) => {
    if (!btn) return fn();
    const prevText = btn.textContent;
    const prevDisabled = btn.disabled;
    btn.disabled = true;
    btn.textContent = busyLabel;
    try {
      return await fn();
    } finally {
      btn.disabled = prevDisabled;
      btn.textContent = prevText;
    }
  };
`;
