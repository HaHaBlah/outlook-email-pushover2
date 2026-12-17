export const settingsTargetScript = `
  const buildFieldInput = (field, value) => {
    const wrap = document.createElement('div');
    const lbl = document.createElement('label');
    lbl.textContent = field.label + (field.required ? ' *' : '');
    const inp = document.createElement('input');
    inp.type = field.type || 'text';
    inp.placeholder = field.placeholder || '';
    inp.dataset.fieldKey = field.key;
    if (value !== undefined && value !== null) {
      inp.value = typeof value === 'object' ? JSON.stringify(value) : String(value);
    }
    wrap.appendChild(lbl);
    wrap.appendChild(inp);
    return wrap;
  };

  const readTargetCard = (card) => {
    const data = {
      id: card.dataset.id,
      name: card.querySelector('.targetName').value.trim(),
      enabled: card.querySelector('.targetEnabled').checked,
      type: card.querySelector('.targetType').value
    };
    card.querySelectorAll('[data-field-key]').forEach((inp) => {
      const val = inp.value.trim();
      if (val !== '') {
        data[inp.dataset.fieldKey] = inp.dataset.fieldKey === 'headers'
          ? (() => { try { return JSON.parse(val); } catch { return val; } })()
          : val;
      }
    });
    const accountTypes = Array.from(card.querySelectorAll('.targetAcctType:checked')).map((cb) => cb.value);
    if (accountTypes.length > 0 && accountTypes.length < 4) {
      data.accountTypes = accountTypes;
    }
    return data;
  };

  const renderTargetFields = (card, type, values) => {
    const container = card.querySelector('.targetFields');
    container.innerHTML = '';
    const schema = notifierSchemas.find((s) => s.type === type);
    if (!schema) return;
    if (schema.hint) {
      const hint = document.createElement('div');
      hint.className = 'hint';
      hint.textContent = schema.hint;
      container.appendChild(hint);
    }
    schema.fields.forEach((field) => {
      const fallbackVal = field.key === 'token' ? (values.token || values.appToken)
        : field.key === 'user' ? (values.user || values.userKey)
        : field.key === 'url' ? (values.url || values.webhookUrl)
        : values[field.key];
      container.appendChild(buildFieldInput(field, fallbackVal));
    });
    if (type === 'telegram') {
      const detectBtn = document.createElement('button');
      detectBtn.type = 'button';
      detectBtn.className = 'secondary';
      detectBtn.textContent = 'Detect Chat ID';
      detectBtn.onclick = async () => {
        const botToken = card.querySelector('[data-field-key="botToken"]')?.value.trim();
        const res = await apiCall('/test/telegram/chats', { method: 'POST', body: JSON.stringify({ botToken }) });
        if (!res.ok || !res.data.chats?.length) {
          showResult('notificationTests', 'Telegram: ' + (res.data.message || 'No chats found. Send a message to your bot first.'), false);
          return;
        }
        card.querySelector('[data-field-key="chatId"]').value = res.data.chats[0].chatId;
        showResult('notificationTests', 'Detected Telegram chat: ' + res.data.chats[0].title + ' (' + res.data.chats[0].chatId + ')', true);
      };
      container.appendChild(detectBtn);
    }
  };

  const createTargetCard = (target = {}) => {
    const card = document.createElement('div');
    card.className = 'notification-target';
    card.dataset.id = target.id || ('target-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6));
    const type = target.type || (notifierSchemas[0]?.type || 'ntfy');

    card.innerHTML = '<div class="notification-target-header"><strong class="targetTitle"></strong><div><button type="button" class="secondary moveUp">Up</button><button type="button" class="secondary moveDown">Down</button><button type="button" class="testTarget">Test</button><button type="button" class="danger removeTarget">Remove</button></div></div><div class="row"><div><label>Label</label><input type="text" class="targetName" placeholder="e.g. Work Phone"></div><div><label>Channel</label><select class="targetType"></select></div></div><label class="inline-check"><input type="checkbox" class="targetEnabled"> Enabled</label><div class="targetFields"></div><label>Filter by Account Type (leave all checked for all):</label><div class="chip-group"></div>';

    card.querySelector('.targetTitle').textContent = target.name || ('Target (' + type + ')');
    card.querySelector('.targetName').value = target.name || '';
    card.querySelector('.targetEnabled').checked = target.enabled !== false;

    const select = card.querySelector('.targetType');
    notifierSchemas.forEach((s) => {
      const opt = document.createElement('option');
      opt.value = s.type;
      opt.textContent = s.label;
      select.appendChild(opt);
    });
    select.value = type;
    select.onchange = () => {
      card.querySelector('.targetTitle').textContent = card.querySelector('.targetName').value.trim() || ('Target (' + select.value + ')');
      renderTargetFields(card, select.value, {});
    };

    const chips = card.querySelector('.chip-group');
    const activeTypes = Array.isArray(target.accountTypes) && target.accountTypes.length > 0 ? target.accountTypes : ['PERSONAL', 'WORK', 'AUTOMATED', 'OTHER'];
    ['PERSONAL', 'WORK', 'AUTOMATED', 'OTHER'].forEach((acct) => {
      const lbl = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'targetAcctType';
      cb.value = acct;
      cb.checked = activeTypes.includes(acct);
      lbl.appendChild(cb);
      lbl.appendChild(document.createTextNode(acct));
      chips.appendChild(lbl);
    });

    renderTargetFields(card, type, target);
    card.querySelector('.removeTarget').onclick = () => card.remove();
    card.querySelector('.moveUp').onclick = () => { if (card.previousElementSibling) card.parentNode.insertBefore(card, card.previousElementSibling); };
    card.querySelector('.moveDown').onclick = () => { if (card.nextElementSibling) card.parentNode.insertBefore(card.nextElementSibling, card); };
    card.querySelector('.testTarget').onclick = async () => {
      const payload = readTargetCard(card);
      const res = await apiCall('/test/notify', { method: 'POST', body: JSON.stringify(payload) });
      showResult('notificationTests', (payload.name || payload.type) + ': ' + (res.data.message || res.data.error), res.ok);
    };
    return card;
  };
`;
