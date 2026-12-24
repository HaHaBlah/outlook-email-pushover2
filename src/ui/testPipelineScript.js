export const settingsTestPipelineScript = `
  const formatVerdict = (label, res) => {
    const d = res.data;
    if (!res.ok) {
      const errText = d.error || d.message || String(res.status);
      const tip = errText.includes('Workers AI binding (AI) is not configured')
        ? '\\nTip: Running outside Cloudflare Workers? Open AI Configuration below and switch Provider to OpenAI / OpenRouter / Groq / Ollama / Anthropic / Gemini.'
        : '';
      return label + ' failed: ' + errText + tip;
    }
    const dispatch = d._meta?.dispatch;
    const flags = [
      d.priority !== undefined ? ('priority=' + d.priority) : '',
      d.category_id ? ('category=' + d.category_id) : '',
      dispatch ? ('push=' + dispatch.sent + '/' + dispatch.total + ' sent' + (dispatch.failed ? (' (' + dispatch.failed + ' failed)') : '')) : '',
      d._meta?.suppressedByQuietHours ? 'suppressed=quiet_hours' : '',
      d._meta?.suppressedByCooldown ? 'suppressed=cooldown' : '',
      d._meta?.deduplicated ? 'deduplicated=true' : ''
    ].filter(Boolean).join(', ');
    const summaryLine = d._meta?.summarized === false ? 'Mode: Full message (summarize off)' : ('Summary: ' + d.summary);
    return label + ': ' + (d.is_urgent ? 'URGENT' : 'Not urgent') + ' [' + d.account_type + '] via ' + (d._meta?.model || 'unknown') + ' (' + (d._meta?.durationMs ?? 0) + 'ms)' + (flags ? ' | ' + flags : '') + '\\nReason: ' + d.reason + '\\n' + summaryLine;
  };

  const didDispatchFail = (res) => Boolean(res?.data?._meta?.dispatch?.failed > 0);

  const buildTestMessagePayload = (dryRun) => ({
    dryRun,
    source: { kind: el('msgKind').value, provider: el('msgProvider').value.trim() || el('msgKind').value },
    sender: el('msgSender').value.trim(),
    conversation: { id: el('msgConvId').value.trim() || 'default', type: el('msgConvType').value, name: el('msgConvName').value.trim() },
    signals: { mentionsMe: el('msgMention').checked, isReplyToMe: el('msgReply').checked, isSystemEvent: el('msgSystem').checked },
    quotedMessage: el('msgQuoted').value.trim() || null,
    bodyText: el('msgBody').value
  });

  const bindPipelineTests = () => {
    el('quickVerifyBtn').onclick = () => withButtonLoading(el('quickVerifyBtn'), 'Saving & testing...', async () => {
      const saved = await saveAllSettings(null);
      if (!saved) return;
      const hasTargets = el('targetsContainer').querySelectorAll('.notification-target').length > 0 || Boolean(metaState.hasEnvPushover);
      const endpoint = hasTargets ? '/test/inbound' : '/test/ai';
      const body = { sender: 'ceo@company.com', to: 'you@company.com', subject: 'Re: Quick deploy test — approval needed', body: 'Please review and reply before 5pm today.' };
      const res = await apiCall(endpoint, { method: 'POST', body: JSON.stringify(body) });
      const passed = res.ok && !didDispatchFail(res);
      const box = el('quickVerifyResult');
      box.innerHTML = '';
      showResult('quickVerifyResult', formatVerdict(hasTargets ? 'Quick Test (AI + Push)' : 'Quick Test (AI Dry Run)', res), passed);
      if (passed) markTested();
    });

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

    const msgPresets = {
      chatOutage: { kind: 'chat', provider: 'telegram', convType: 'group', sender: '@oncall', convId: 'ops-warroom', convName: 'Ops War Room', mention: true, reply: false, system: false, quoted: 'Are payments failing?', body: 'prod db is down right now' },
      groupNoise: { kind: 'chat', provider: 'telegram', convType: 'group', sender: '@bob', convId: 'random', convName: 'Random Chat', mention: false, reply: false, system: false, quoted: '', body: 'anyone want coffee?' },
      eventAlert: { kind: 'event', provider: 'sentry', convType: 'broadcast', sender: 'sentry@ops', convId: 'api-errors', convName: 'API Errors', mention: false, reply: false, system: false, quoted: '', body: 'CRITICAL: 5xx spike exceeded threshold' }
    };
    document.querySelectorAll('[data-msg-preset]').forEach((btn) => {
      btn.onclick = () => {
        const p = msgPresets[btn.dataset.msgPreset];
        el('msgKind').value = p.kind; el('msgProvider').value = p.provider; el('msgConvType').value = p.convType;
        el('msgSender').value = p.sender; el('msgConvId').value = p.convId; el('msgConvName').value = p.convName;
        el('msgMention').checked = p.mention; el('msgReply').checked = p.reply; el('msgSystem').checked = p.system;
        el('msgQuoted').value = p.quoted; el('msgBody').value = p.body;
      };
    });

    el('testAI').onclick = () => withButtonLoading(el('testAI'), 'Testing AI...', async () => {
      const body = { sender: el('testSender').value, to: el('testTo').value, subject: el('testSubject').value, body: el('testBody').value };
      const res = await apiCall('/test/ai', { method: 'POST', body: JSON.stringify(body) });
      showResult('testResults', formatVerdict('AI Dry Run', res), res.ok);
      if (res.ok) markTested();
    });
    el('testInbound').onclick = () => withButtonLoading(el('testInbound'), 'Sending...', async () => {
      const body = { sender: el('testSender').value, to: el('testTo').value, subject: el('testSubject').value, body: el('testBody').value };
      const res = await apiCall('/test/inbound', { method: 'POST', body: JSON.stringify(body) });
      const passed = res.ok && !didDispatchFail(res);
      showResult('testResults', formatVerdict('Full Inbound', res), passed);
      if (passed) markTested();
    });
    el('testMessageDry').onclick = () => withButtonLoading(el('testMessageDry'), 'Testing...', async () => {
      const res = await apiCall('/test/message', { method: 'POST', body: JSON.stringify(buildTestMessagePayload(true)) });
      showResult('testResults', formatVerdict('Message Dry Run', res), res.ok);
    });
    el('testMessageFull').onclick = () => withButtonLoading(el('testMessageFull'), 'Sending...', async () => {
      const res = await apiCall('/test/message', { method: 'POST', body: JSON.stringify(buildTestMessagePayload(false)) });
      showResult('testResults', formatVerdict('Message Full Pipeline', res), res.ok && !didDispatchFail(res));
    });
  };
`;
