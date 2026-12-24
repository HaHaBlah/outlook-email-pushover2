export const settingsProfileScript = `
  const defaultProfileCategories = [
    { id: 'critical_security', label: 'Critical Security & Outages', priority: 3, notify: 'always', enabled: true, quietHoursOverride: true, promptGuidance: 'Security alerts, account lockouts, production outages, or severe failures needing immediate action.', targetFilter: null },
    { id: 'work_blocker', label: 'Work Blockers & Decisions', priority: 2, notify: 'if_urgent', enabled: true, quietHoursOverride: false, promptGuidance: 'Someone explicitly blocked on your approval, review, contract, offer, or timely response.', targetFilter: null },
    { id: 'personal_reply', label: 'Direct Personal Replies', priority: 2, notify: 'if_urgent', enabled: true, quietHoursOverride: false, promptGuidance: 'Direct human messages, replies to threads you started, or time-sensitive personal requests.', targetFilter: null },
    { id: 'newsletter_noise', label: 'Newsletters, Promos & Routine Noise', priority: 0, notify: 'never', enabled: true, quietHoursOverride: false, promptGuidance: 'Promotions, newsletters, receipts, shipping alerts, social media pings, and routine automated digests.', targetFilter: null }
  ];

  const createCategoryRow = (cat = {}) => {
    const row = document.createElement('div');
    row.className = 'profile-category';
    row.innerHTML = '<div class="notification-target-header"><strong class="catTitle"></strong><button type="button" class="danger removeCategory">Remove</button></div><div class="row"><div><label>Category ID</label><input type="text" class="catId" placeholder="critical_security"></div><div><label>Label</label><input type="text" class="catLabel" placeholder="Critical Alerts"></div><div><label>Priority (0-3)</label><input type="number" class="catPriority" min="0" max="3"></div><div><label>Notify Policy</label><select class="catNotify"><option value="always">always</option><option value="if_urgent">if_urgent</option><option value="never">never</option></select></div></div><div class="row"><label class="inline-check"><input type="checkbox" class="catEnabled"> Enabled</label><label class="inline-check"><input type="checkbox" class="catQuietOverride"> Override Quiet Hours</label></div><label>Target ID Filter (comma-separated, optional):</label><input type="text" class="catTargetIds" placeholder="target-1, ntfy"><label>Prompt Guidance:</label><textarea class="compact catGuidance" placeholder="Criteria and examples..."></textarea>';
    row.querySelector('.catId').value = cat.id || '';
    row.querySelector('.catLabel').value = cat.label || '';
    row.querySelector('.catTitle').textContent = cat.label || cat.id || 'New Category';
    row.querySelector('.catPriority').value = cat.priority ?? 2;
    row.querySelector('.catNotify').value = cat.notify || 'if_urgent';
    row.querySelector('.catEnabled').checked = cat.enabled !== false;
    row.querySelector('.catQuietOverride').checked = Boolean(cat.quietHoursOverride);
    row.querySelector('.catTargetIds').value = Array.isArray(cat.targetFilter?.targetIds) ? cat.targetFilter.targetIds.join(', ') : '';
    row.querySelector('.catGuidance').value = cat.promptGuidance || '';
    row.querySelector('.catLabel').oninput = () => {
      row.querySelector('.catTitle').textContent = row.querySelector('.catLabel').value.trim() || row.querySelector('.catId').value.trim() || 'New Category';
    };
    row.querySelector('.removeCategory').onclick = () => row.remove();
    return row;
  };

  const renderPromptProfile = (profile, preferProfile) => {
    el('preferPromptProfile').checked = Boolean(preferProfile);
    const container = el('profileCategoriesContainer');
    container.innerHTML = '';
    const cats = Array.isArray(profile?.categories) ? profile.categories : [];
    cats.forEach((cat) => container.appendChild(createCategoryRow(cat)));
  };

  const readPromptProfile = () => {
    const rows = Array.from(el('profileCategoriesContainer').querySelectorAll('.profile-category'));
    if (rows.length === 0) return null;
    const categories = rows.map((row) => {
      const targetIds = row.querySelector('.catTargetIds').value.split(',').map((s) => s.trim()).filter(Boolean);
      return {
        id: row.querySelector('.catId').value.trim(),
        label: row.querySelector('.catLabel').value.trim(),
        priority: Number(row.querySelector('.catPriority').value),
        notify: row.querySelector('.catNotify').value,
        enabled: row.querySelector('.catEnabled').checked,
        quietHoursOverride: row.querySelector('.catQuietOverride').checked,
        promptGuidance: row.querySelector('.catGuidance').value.trim(),
        targetFilter: targetIds.length > 0 ? { targetIds } : null
      };
    }).filter((cat) => cat.id);
    return categories.length > 0 ? { id: 'custom', name: 'Custom Triage Profile', categories } : null;
  };
`;
