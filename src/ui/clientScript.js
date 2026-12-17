export const settingsClientScript = `
  let providerCatalog = [];
  let notifierSchemas = [];

  const el = (id) => document.getElementById(id);
  const getToken = () => el('adminToken').value.trim();

  const apiCall = async (path, options = {}) => {
    const url = new URL(path, window.location.origin);
    const token = getToken();
    if (token) url.searchParams.set('token', token);
    const res = await fetch(url.toString(), {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        ...(options.headers || {})
      }
    });
    const text = await res.text();
    let json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { json = { error: text }; }
    return { ok: res.ok, status: res.status, data: json };
  };

  const showResult = (containerId, message, pass) => {
    const div = el(containerId);
    const item = document.createElement('div');
    item.className = 'test-result ' + (pass ? 'pass' : 'fail');
    item.textContent = message;
    div.prepend(item);
  };

  const updateProviderFields = () => {
    const selected = providerCatalog.find((p) => p.id === el('aiProvider').value);
    el('gatewayWrap').classList.toggle('hidden', !selected?.supportsGateway);
    el('baseUrlWrap').classList.toggle('hidden', !selected?.supportsBaseUrl);
    el('apiKeyWrap').classList.toggle('hidden', !selected?.requiresApiKey);
  };

  const renderProviderOptions = (current) => {
    const select = el('aiProvider');
    select.innerHTML = '';
    providerCatalog.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.label;
      select.appendChild(opt);
    });
    if (current) select.value = current;
    updateProviderFields();
  };

  const populateSettings = (s) => {
    el('settingsArea').classList.remove('hidden');
    const token = getToken();
    el('adminUrl').textContent = window.location.origin + '/settings?token=' + token;
    const ingestToken = s._meta?.ingestToken || '';
    el('ingestUrl').textContent = ingestToken ? (window.location.origin + '/inbound/email?token=' + ingestToken) : '(KV not configured)';

    renderProviderOptions(s.aiProvider || 'cloudflare');
    el('aiModels').value = s.aiModels || '';
    el('aiGatewayId').value = s.aiGatewayId || '';
    el('aiBaseUrl').value = s.aiBaseUrl || '';
    el('aiApiKey').value = s.aiApiKey || '';
    el('aiTemperature').value = s.aiTemperature ?? 0.1;
    el('sensitivity').value = s.sensitivity || 'balanced';
    el('maxBodyLength').value = s.maxBodyLength || 2000;

    el('urgencyPrompt').value = s.urgencyPrompt || '';
    el('includeReason').checked = s.includeReason !== false;
    el('includeAccountType').checked = s.includeAccountType !== false;
    el('notifyOnError').checked = s.notifyOnError !== false;
    el('defaultPriority').value = s.defaultPriority ?? 1;
    el('defaultSound').value = s.defaultSound || 'siren';

    const rules = s.rules || {};
    el('alwaysUrgentSenders').value = (rules.alwaysUrgentSenders || []).join(', ');
    el('neverUrgentSenders').value = (rules.neverUrgentSenders || []).join(', ');
    el('urgentKeywords').value = (rules.urgentKeywords || []).join(', ');
    el('ignoreKeywords').value = (rules.ignoreKeywords || []).join(', ');
    const qh = rules.quietHours || {};
    el('quietEnabled').checked = Boolean(qh.enabled);
    el('quietStart').value = qh.start || '22:00';
    el('quietEnd').value = qh.end || '07:00';
    el('quietOffset').value = qh.timezoneOffsetMinutes ?? 0;
    el('quietAllowRules').checked = qh.allowPriorityRules !== false;

    const container = el('targetsContainer');
    container.innerHTML = '';
    (s.notificationTargets || []).forEach((t) => container.appendChild(createTargetCard(t)));
  };

  const loadAll = async () => {
    if (!getToken()) { alert('Please enter an admin token'); return; }
    const [provRes, notRes, setRes] = await Promise.all([apiCall('/providers'), apiCall('/notifiers'), apiCall('/settings')]);
    if (!setRes.ok) { alert('Error loading settings: ' + (setRes.data.error || setRes.status)); return; }
    providerCatalog = provRes.data.providers || [];
    notifierSchemas = notRes.data.notifiers || [];
    populateSettings(setRes.data);
  };

  el('showSettings').onclick = loadAll;
  el('aiProvider').onchange = updateProviderFields;
  el('useDefaultModels').onclick = () => {
    const p = providerCatalog.find((item) => item.id === el('aiProvider').value);
    if (p?.defaultModels) el('aiModels').value = p.defaultModels.join(',');
    if (p?.defaultBaseUrl && !el('aiBaseUrl').value) el('aiBaseUrl').value = p.defaultBaseUrl;
  };
  el('copyAdminUrl').onclick = () => navigator.clipboard?.writeText(el('adminUrl').textContent);
  el('copyIngestUrl').onclick = () => navigator.clipboard?.writeText(el('ingestUrl').textContent);
  el('rotateIngest').onclick = async () => {
    const res = await apiCall('/settings/rotate-token', { method: 'POST', body: JSON.stringify({ key: 'INGEST_TOKEN' }) });
    if (res.ok) { el('ingestUrl').textContent = window.location.origin + '/inbound/email?token=' + res.data.token; }
  };
  el('addTarget').onclick = () => el('targetsContainer').appendChild(createTargetCard({ enabled: true }));

  el('updatePrompt').onclick = async () => {
    const res = await apiCall('/settings', { method: 'POST', body: JSON.stringify({ urgencyPrompt: el('urgencyPrompt').value }) });
    showResult('testResults', res.ok ? 'Prompt updated successfully' : 'Error: ' + (res.data.error || res.status), res.ok);
  };

  el('saveSettings').onclick = async () => {
    const targets = Array.from(document.querySelectorAll('.notification-target')).map(readTargetCard);
    const payload = {
      urgencyPrompt: el('urgencyPrompt').value,
      aiProvider: el('aiProvider').value,
      aiModels: el('aiModels').value,
      aiGatewayId: el('aiGatewayId').value,
      aiBaseUrl: el('aiBaseUrl').value,
      aiApiKey: el('aiApiKey').value,
      aiTemperature: Number(el('aiTemperature').value),
      sensitivity: el('sensitivity').value,
      maxBodyLength: Number(el('maxBodyLength').value),
      includeReason: el('includeReason').checked,
      includeAccountType: el('includeAccountType').checked,
      notifyOnError: el('notifyOnError').checked,
      defaultPriority: Number(el('defaultPriority').value),
      defaultSound: el('defaultSound').value,
      rules: {
        alwaysUrgentSenders: el('alwaysUrgentSenders').value,
        neverUrgentSenders: el('neverUrgentSenders').value,
        urgentKeywords: el('urgentKeywords').value,
        ignoreKeywords: el('ignoreKeywords').value,
        quietHours: {
          enabled: el('quietEnabled').checked,
          start: el('quietStart').value,
          end: el('quietEnd').value,
          timezoneOffsetMinutes: Number(el('quietOffset').value) || 0,
          allowPriorityRules: el('quietAllowRules').checked
        }
      },
      notificationTargets: targets
    };
    const res = await apiCall('/settings', { method: 'POST', body: JSON.stringify(payload) });
    showResult('testResults', res.ok ? 'All settings saved successfully' : 'Error: ' + (res.data.error || res.status), res.ok);
  };

  el('exportSettings').onclick = () => {
    window.open(window.location.origin + '/settings/export?token=' + encodeURIComponent(getToken()), '_blank');
  };
  el('resetSettings').onclick = async () => {
    const res = await apiCall('/settings/reset', { method: 'POST', body: JSON.stringify({ keepTargets: true }) });
    if (res.ok) { populateSettings(res.data.settings); showResult('testResults', 'Reset rules & prompt to defaults (targets kept)', true); }
  };

  const presets = {
    urgent: { sender: 'ceo@company.com', subject: 'Re: Contract approval needed by 5pm', body: 'Hi, please review and sign the attached contract before 5pm today.' },
    newsletter: { sender: 'newsletter@shop.com', subject: '50% off weekend sale!', body: 'Click here to unsubscribe from promotional emails.' },
    outage: { sender: 'alerts@monitoring.io', subject: 'CRITICAL: Production API down', body: 'Health checks failing for primary cluster.' }
  };
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.onclick = () => {
      const p = presets[btn.dataset.preset];
      el('testSender').value = p.sender;
      el('testSubject').value = p.subject;
      el('testBody').value = p.body;
    };
  });

  const formatVerdict = (label, res) => {
    const d = res.data;
    if (!res.ok) return label + ' failed: ' + (d.error || d.message || res.status);
    return label + ': ' + (d.is_urgent ? 'URGENT' : 'Not urgent') + ' [' + d.account_type + '] via ' + (d._meta?.model || 'unknown') + ' (' + (d._meta?.durationMs ?? 0) + 'ms)\\nReason: ' + d.reason + '\\nSummary: ' + d.summary;
  };

  el('testAI').onclick = async () => {
    const body = { sender: el('testSender').value, subject: el('testSubject').value, body: el('testBody').value };
    const res = await apiCall('/test/ai', { method: 'POST', body: JSON.stringify(body) });
    showResult('testResults', formatVerdict('AI Dry Run', res), res.ok);
  };
  el('testInbound').onclick = async () => {
    const body = { sender: el('testSender').value, subject: el('testSubject').value, body: el('testBody').value };
    const res = await apiCall('/test/inbound', { method: 'POST', body: JSON.stringify(body) });
    showResult('testResults', formatVerdict('Full Inbound', res), res.ok);
  };

  const initialToken = new URLSearchParams(window.location.search).get('token');
  if (initialToken) { el('adminToken').value = initialToken; loadAll(); }
`;
