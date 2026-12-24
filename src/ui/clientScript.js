export const settingsClientScript = `
  let providerCatalog = [];
  let notifierSchemas = [];
  let metaState = {};
  let isDirty = false;
  let hasVerified = false;
  let isPopulating = false;
  let lastProviderId = 'cloudflare';

  const el = (id) => document.getElementById(id);
  const getToken = () => el('adminToken').value.trim();

  const apiCall = async (path, options = {}) => {
    const url = new URL(path, window.location.origin);
    const token = getToken();
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      ...(options.headers || {})
    };
    if (token) headers['X-Admin-Token'] = token;
    const res = await fetch(url.toString(), { ...options, headers });
    const text = await res.text();
    let json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { json = { error: text }; }
    return { ok: res.ok, status: res.status, data: json };
  };

  const setSaveStatus = (msg, kind = '') => {
    const toast = el('saveToast');
    toast.textContent = msg;
    toast.className = 'save-status' + (kind ? ' ' + kind : '');
    const badge = el('dirtyBadge');
    if (kind === 'dirty') { badge.textContent = 'Unsaved changes'; badge.className = 'badge warn'; }
    else if (kind === 'err') { badge.textContent = 'Error'; badge.className = 'badge warn'; }
    else { badge.textContent = 'Saved'; badge.className = 'badge ok'; }
  };

  const markDirty = () => {
    if (isPopulating) return;
    isDirty = true;
    setSaveStatus('You have unsaved changes', 'dirty');
    updateQuickStart();
  };

  const markTested = () => {
    hasVerified = true;
    updateQuickStart();
  };

  const showResult = (containerId, message, pass) => {
    const div = el(containerId);
    const item = document.createElement('div');
    item.className = 'test-result ' + (pass ? 'pass' : 'fail');
    item.textContent = message;
    div.prepend(item);
  };

  const updateOffsetBadge = () => {
    el('quietOffsetLabel').textContent = formatUtcOffset(el('quietOffset').value);
  };

  const updateQuickStart = () => {
    const cardCount = el('targetsContainer').querySelectorAll('.notification-target').length;
    const hasTarget = cardCount > 0 || Boolean(metaState.hasEnvPushover);
    el('targetsEmpty').classList.toggle('hidden', cardCount > 0);
    el('qsStep1').classList.toggle('done', hasTarget);
    el('qsNum1').textContent = hasTarget ? '✓' : '1';
    el('qsStep2').classList.toggle('done', hasVerified);
    el('qsNum2').textContent = hasVerified ? '✓' : '2';
    const note = el('envPushoverNote');
    if (cardCount === 0 && metaState.hasEnvPushover) {
      note.textContent = 'Pushover env fallback is active. You can add more channels below or jump straight to Step 2.';
    } else {
      note.textContent = 'Pick a channel to get urgent email alerts on your phone:';
    }
  };

  const populateSoundDatalist = () => {
    const list = el('soundList');
    if (!list || list.children.length > 0) return;
    PUSHOVER_SOUNDS.forEach((s) => {
      const opt = document.createElement('option');
      opt.value = s;
      list.appendChild(opt);
    });
  };

  const renderOpenAIPresets = () => {
    const wrap = el('openaiPresets');
    if (!wrap || wrap.children.length > 0) return;
    OPENAI_HOST_PRESETS.forEach((preset) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill';
      btn.textContent = preset.label;
      btn.onclick = () => {
        el('aiBaseUrl').value = preset.baseUrl;
        el('aiModels').value = preset.model;
        markDirty();
      };
      wrap.appendChild(btn);
    });
  };

  const updateProviderFields = (autoSwitchDefaults = false) => {
    const nextId = el('aiProvider').value;
    const selected = providerCatalog.find((p) => p.id === nextId);
    el('gatewayWrap').classList.toggle('hidden', !selected?.supportsGateway);
    el('baseUrlWrap').classList.toggle('hidden', !selected?.supportsBaseUrl);
    el('apiKeyWrap').classList.toggle('hidden', !selected?.requiresApiKey);
    el('openaiPresetsWrap').classList.toggle('hidden', nextId !== 'openai');
    if (autoSwitchDefaults && selected) {
      const currentModels = el('aiModels').value.trim();
      const prevProvider = providerCatalog.find((p) => p.id === lastProviderId);
      const isKnownPreset = OPENAI_HOST_PRESETS.some((p) => p.model === currentModels);
      const isDefaultModel = !currentModels || isKnownPreset || currentModels === (prevProvider?.defaultModels || []).join(',') || providerCatalog.some((p) => (p.defaultModels || []).join(',') === currentModels);
      if (isDefaultModel && selected.defaultModels) el('aiModels').value = selected.defaultModels.join(',');
      if (selected.supportsBaseUrl && !el('aiBaseUrl').value.trim() && selected.defaultBaseUrl) {
        el('aiBaseUrl').value = selected.defaultBaseUrl;
      }
      lastProviderId = nextId;
    }
  };

  const renderProviderOptions = (current) => {
    const select = el('aiProvider');
    select.innerHTML = '';
    providerCatalog.filter((p) => p.kind !== 'decision').forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.label;
      select.appendChild(opt);
    });
    const chosen = current || 'cloudflare';
    select.value = chosen;
    lastProviderId = chosen;
    updateProviderFields(false);
  };

  const updateUrlDisplays = () => {
    const token = getToken();
    const adminText = token
      ? (window.location.origin + '/settings?token=' + encodeURIComponent(token))
      : (window.location.origin + '/settings');
    el('adminUrl').textContent = adminText;
    el('adminUrlNote').classList.toggle('hidden', Boolean(token));
    const ingestToken = metaState.ingestToken || '';
    const ingestFallback = metaState.ingestToken === null ? '(Hidden for current role)' : '(KV not configured)';
    const ingestText = ingestToken ? (window.location.origin + '/inbound/email?token=' + encodeURIComponent(ingestToken)) : ingestFallback;
    const msgText = ingestToken ? (window.location.origin + '/inbound/message?token=' + encodeURIComponent(ingestToken)) : ingestFallback;
    el('ingestUrl').textContent = ingestText;
    el('quickIngestUrl').textContent = ingestText;
    el('ingestMessageUrl').textContent = msgText;
    const pinnedHint = el('envPinnedHint');
    if (metaState.envPinnedIngest) {
      pinnedHint.textContent = 'INGEST_TOKEN is pinned via environment/secret; Rotate Ingest Token only updates the store.';
      pinnedHint.classList.remove('hidden');
    } else {
      pinnedHint.classList.add('hidden');
    }
  };

  const populateSettings = (s) => {
    isPopulating = true;
    el('settingsArea').classList.remove('hidden');
    el('saveBar').classList.remove('hidden');
    if (s._meta && 'ingestToken' in s._meta) {
      metaState = { ...metaState, ...s._meta };
    }
    updateUrlDisplays();
    renderProviderOptions(s.aiProvider || 'cloudflare');
    el('aiModels').value = s.aiModels || '';
    el('aiGatewayId').value = s.aiGatewayId || '';
    el('aiBaseUrl').value = s.aiBaseUrl || '';
    el('aiApiKey').value = s.aiApiKey || '';
    el('aiTemperature').value = s.aiTemperature ?? 0.1;
    el('sensitivity').value = s.sensitivity || 'balanced';
    el('maxBodyLength').value = s.maxBodyLength || 2000;
    el('urgencyPrompt').value = s.urgencyPrompt || '';
    renderPromptProfile(s.promptProfile, s.preferPromptProfile);
    el('summarize').checked = s.summarize !== false;
    el('includeReason').checked = s.includeReason !== false;
    el('includeAccountType').checked = s.includeAccountType !== false;
    el('notifyOnError').checked = s.notifyOnError !== false;
    el('defaultPriority').value = s.defaultPriority ?? 1;
    el('defaultSound').value = s.defaultSound || 'siren';
    const rules = s.rules || {};
    el('alwaysUrgentSenders').value = (rules.alwaysUrgentSenders || []).join(', ');
    el('neverUrgentSenders').value = (rules.neverUrgentSenders || []).join(', ');
    el('alwaysUrgentConversations').value = (rules.alwaysUrgentConversations || []).join(', ');
    el('ignoreConversations').value = (rules.ignoreConversations || []).join(', ');
    el('urgentKeywords').value = (rules.urgentKeywords || []).join(', ');
    el('ignoreKeywords').value = (rules.ignoreKeywords || []).join(', ');
    const qh = rules.quietHours || {};
    el('quietEnabled').checked = Boolean(qh.enabled);
    el('quietStart').value = qh.start || '22:00';
    el('quietEnd').value = qh.end || '07:00';
    el('quietOffset').value = qh.timezoneOffsetMinutes ?? 0;
    el('quietAllowRules').checked = qh.allowPriorityRules !== false;
    updateOffsetBadge();
    const container = el('targetsContainer');
    container.innerHTML = '';
    (s.notificationTargets || []).forEach((t) => container.appendChild(createTargetCard(t)));
    isPopulating = false;
    isDirty = false;
    setSaveStatus('All changes saved');
    updateQuickStart();
  };

  const buildSettingsPayload = () => ({
    urgencyPrompt: el('urgencyPrompt').value,
    aiProvider: el('aiProvider').value,
    aiModels: el('aiModels').value,
    aiGatewayId: el('aiGatewayId').value,
    aiBaseUrl: el('aiBaseUrl').value,
    aiApiKey: el('aiApiKey').value,
    aiTemperature: Number(el('aiTemperature').value),
    sensitivity: el('sensitivity').value,
    maxBodyLength: Number(el('maxBodyLength').value),
    summarize: el('summarize').checked,
    includeReason: el('includeReason').checked,
    includeAccountType: el('includeAccountType').checked,
    notifyOnError: el('notifyOnError').checked,
    defaultPriority: Number(el('defaultPriority').value),
    defaultSound: el('defaultSound').value,
    preferPromptProfile: el('preferPromptProfile').checked,
    promptProfile: readPromptProfile(),
    rules: {
      alwaysUrgentSenders: el('alwaysUrgentSenders').value,
      neverUrgentSenders: el('neverUrgentSenders').value,
      alwaysUrgentConversations: el('alwaysUrgentConversations').value,
      ignoreConversations: el('ignoreConversations').value,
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
    notificationTargets: Array.from(el('targetsContainer').querySelectorAll('.notification-target')).map(readTargetCard)
  });

  const saveAllSettings = async (btn) => withButtonLoading(btn, 'Saving...', async () => {
    const res = await apiCall('/settings', { method: 'POST', body: JSON.stringify(buildSettingsPayload()) });
    if (res.ok) {
      isDirty = false;
      setSaveStatus('All changes saved ✓', 'ok');
      showResult('testResults', 'All settings saved successfully', true);
    } else {
      setSaveStatus('Save failed: ' + (res.data.error || res.status), 'err');
      showResult('testResults', 'Error: ' + (res.data.error || res.status), false);
    }
    return res.ok;
  });

  const loadAll = async (silentOn401 = false) => {
    populateSoundDatalist();
    renderOpenAIPresets();
    const [provRes, notRes, setRes] = await Promise.all([apiCall('/providers'), apiCall('/notifiers'), apiCall('/settings')]);
    if (!setRes.ok) {
      if (silentOn401 && setRes.status === 401) { el('authDrawer').classList.remove('hidden'); return false; }
      alert('Error loading settings: ' + (setRes.data.error || setRes.status));
      return false;
    }
    providerCatalog = provRes.data.providers || [];
    notifierSchemas = notRes.data.notifiers || [];
    populateSettings(setRes.data);
    return true;
  };

  const addQuickTarget = (type) => {
    const card = createTargetCard({ type, enabled: true });
    el('targetsContainer').appendChild(card);
    updateQuickStart();
    markDirty();
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.querySelector('[data-field-key], .targetName')?.focus();
  };

  const initWelcomeBanner = () => {
    const params = new URLSearchParams(window.location.search);
    if (!params.get('welcome')) return;
    let welcomeTok = '';
    try {
      welcomeTok = sessionStorage.getItem('et_welcome_token') || '';
      sessionStorage.removeItem('et_welcome_token');
    } catch {}
    if (!welcomeTok) return;
    el('welcomeAdminToken').textContent = welcomeTok;
    el('welcomeAdminUrl').textContent = window.location.origin + '/settings?token=' + encodeURIComponent(welcomeTok);
    el('welcomeBanner').classList.remove('hidden');
  };

  bindPipelineTests();
  el('toggleAuthDrawer').onclick = () => el('authDrawer').classList.toggle('hidden');
  el('showSettings').onclick = () => loadAll(false);
  el('signOutBtn').onclick = async () => {
    await apiCall('/setup/logout', { method: 'POST' });
    try { sessionStorage.removeItem('et_welcome_token'); } catch {}
    window.location.assign('/');
  };
  el('dismissWelcome').onclick = () => {
    try { sessionStorage.removeItem('et_welcome_token'); } catch {}
    el('welcomeBanner').classList.add('hidden');
    const u = new URL(window.location.href);
    u.searchParams.delete('welcome');
    window.history.replaceState({}, '', u.pathname + u.search);
  };
  el('copyWelcomeUrl').onclick = () => copyWithFeedback(el('copyWelcomeUrl'), el('welcomeAdminUrl').textContent);
  el('copyWelcomeToken').onclick = () => copyWithFeedback(el('copyWelcomeToken'), el('welcomeAdminToken').textContent);
  el('copyAdminUrl').onclick = () => copyWithFeedback(el('copyAdminUrl'), el('adminUrl').textContent);
  el('copyIngestUrl').onclick = () => copyWithFeedback(el('copyIngestUrl'), el('ingestUrl').textContent);
  el('quickCopyIngest').onclick = () => copyWithFeedback(el('quickCopyIngest'), el('quickIngestUrl').textContent);
  el('copyIngestMessageUrl').onclick = () => copyWithFeedback(el('copyIngestMessageUrl'), el('ingestMessageUrl').textContent);

  document.querySelectorAll('[data-quick-channel]').forEach((btn) => { btn.onclick = () => addQuickTarget(btn.dataset.quickChannel); });
  el('quickMoreChannels').onclick = () => addQuickTarget(notifierSchemas[0]?.type || 'ntfy');
  document.querySelectorAll('[data-guide-tab]').forEach((btn) => {
    btn.onclick = () => {
      const tab = btn.dataset.guideTab;
      document.querySelectorAll('[data-guide-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      el('guideTabWebhook').classList.toggle('hidden', tab !== 'webhook');
      el('guideTabRouting').classList.toggle('hidden', tab !== 'routing');
    };
  });

  el('aiProvider').onchange = () => { updateProviderFields(true); markDirty(); };
  el('useDefaultModels').onclick = () => {
    const p = providerCatalog.find((item) => item.id === el('aiProvider').value);
    if (p?.defaultModels) el('aiModels').value = p.defaultModels.join(',');
    if (p?.defaultBaseUrl && !el('aiBaseUrl').value) el('aiBaseUrl').value = p.defaultBaseUrl;
    markDirty();
  };
  el('quietEnabled').onchange = () => {
    if (el('quietEnabled').checked && Number(el('quietOffset').value || 0) === 0 && getBrowserTimezoneOffset() !== 0) {
      el('quietOffset').value = getBrowserTimezoneOffset();
      updateOffsetBadge();
    }
    markDirty();
  };
  el('quietOffset').oninput = () => { updateOffsetBadge(); markDirty(); };
  el('useBrowserTz').onclick = () => { el('quietOffset').value = getBrowserTimezoneOffset(); updateOffsetBadge(); markDirty(); };
  el('rotateIngest').onclick = () => withButtonLoading(el('rotateIngest'), 'Rotating...', async () => {
    const res = await apiCall('/settings/rotate-token', { method: 'POST', body: JSON.stringify({ key: 'INGEST_TOKEN' }) });
    if (res.ok) {
      metaState.ingestToken = res.data.token;
      metaState.envPinnedIngest = Boolean(res.data.envPinned);
      updateUrlDisplays();
      showResult('testResults', res.data.envPinned ? 'Store token rotated, but INGEST_TOKEN is env-pinned.' : 'Ingest token rotated.', !res.data.envPinned);
    } else {
      showResult('testResults', 'Rotate failed: ' + (res.data.error || res.status), false);
    }
  });
  el('addTarget').onclick = () => addQuickTarget(notifierSchemas[0]?.type || 'ntfy');
  el('loadDefaultProfile').onclick = () => { renderPromptProfile({ categories: defaultProfileCategories }, true); markDirty(); };
  el('addCategory').onclick = () => { el('profileCategoriesContainer').appendChild(createCategoryRow({ enabled: true, priority: 2, notify: 'if_urgent' })); markDirty(); };
  el('updatePrompt').onclick = () => withButtonLoading(el('updatePrompt'), 'Updating...', async () => {
    const res = await apiCall('/settings', { method: 'POST', body: JSON.stringify({ urgencyPrompt: el('urgencyPrompt').value }) });
    showResult('testResults', res.ok ? 'Prompt updated successfully' : 'Error: ' + (res.data.error || res.status), res.ok);
  });
  el('saveSettings').onclick = () => saveAllSettings(el('saveSettings'));
  el('stickySaveBtn').onclick = () => saveAllSettings(el('stickySaveBtn'));
  el('exportSettings').onclick = () => withButtonLoading(el('exportSettings'), 'Exporting...', async () => {
    const token = getToken();
    const headers = token ? { 'X-Admin-Token': token } : {};
    const res = await fetch('/settings/export', { headers });
    if (!res.ok) {
      showResult('testResults', 'Export failed (' + res.status + ').', false);
      return;
    }
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = 'email-triage-settings.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
  });
  el('importSettings').onclick = () => el('importFileInput').click();
  el('importFileInput').onchange = () => {
    const file = el('importFileInput').files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const res = await apiCall('/settings/import', { method: 'POST', body: JSON.stringify(parsed) });
        if (res.ok) { populateSettings(res.data.settings); showResult('testResults', 'Settings imported successfully.', true); }
        else showResult('testResults', 'Import failed: ' + (res.data.error || res.status), false);
      } catch { showResult('testResults', 'Import failed: Invalid JSON file.', false); }
      el('importFileInput').value = '';
    };
    reader.readAsText(file);
  };
  el('resetSettings').onclick = () => withButtonLoading(el('resetSettings'), 'Resetting...', async () => {
    const res = await apiCall('/settings/reset', { method: 'POST', body: JSON.stringify({ keepTargets: true }) });
    if (res.ok) { populateSettings(res.data.settings); showResult('testResults', 'Reset rules & prompt to defaults (targets kept)', true); }
  });

  const onAreaMutation = (e) => {
    if (e.target.closest('section, details') && !e.target.id?.startsWith('test') && !e.target.id?.startsWith('msg')) markDirty();
  };
  el('settingsArea').addEventListener('input', onAreaMutation);
  el('settingsArea').addEventListener('change', onAreaMutation);
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !el('settingsArea').classList.contains('hidden')) {
      e.preventDefault();
      saveAllSettings(el('stickySaveBtn'));
    }
  });
  window.addEventListener('beforeunload', (e) => {
    if (isDirty) { e.preventDefault(); e.returnValue = ''; }
  });

  const initialParams = new URLSearchParams(window.location.search);
  const initialToken = initialParams.get('token');
  initWelcomeBanner();
  if (initialToken) el('adminToken').value = initialToken;
  loadAll(true).then((loaded) => {
    if (loaded && initialToken) {
      el('adminToken').value = '';
      updateUrlDisplays();
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete('token');
      window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search);
    }
  });
`;
