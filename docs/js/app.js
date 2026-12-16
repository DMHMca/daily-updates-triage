import {
  READ_UPDATES_LABEL,
  clearSession,
  fetchMessageBody,
  hasValidToken,
  keepMessage,
  listUpdateMessages,
  requestAccessToken,
  sendOneClickUnsubscribe,
  trashMessage,
  undoKeep,
  undoTrash,
} from './gmail-updates.js?v=1.6';

const STORAGE_KEY = 'updates_triage_settings_v1';

const els = {
  countBadge: document.getElementById('countBadge'),
  syncBtn: document.getElementById('syncBtn'),
  updateAppBtn: document.getElementById('updateAppBtn'),
  checkUpdateBtn: document.getElementById('checkUpdateBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  authBanner: document.getElementById('authBanner'),
  authBannerText: document.getElementById('authBannerText'),
  connectBtn: document.getElementById('connectBtn'),
  statusBar: document.getElementById('statusBar'),
  updatesList: document.getElementById('updatesList'),
  emptyState: document.getElementById('emptyState'),
  snackbar: document.getElementById('snackbar'),
  snackbarText: document.getElementById('snackbarText'),
  undoBtn: document.getElementById('undoBtn'),
  settingsDialog: document.getElementById('settingsDialog'),
  clientIdInput: document.getElementById('clientIdInput'),
  windowSelect: document.getElementById('windowSelect'),
  keepModeSelect: document.getElementById('keepModeSelect'),
  signOutBtn: document.getElementById('signOutBtn'),
  saveSettingsBtn: document.getElementById('saveSettingsBtn'),
};

let settings = loadSettings();
let messages = [];
let lastAction = null;
let snackbarTimer = null;

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      googleClientId: saved.googleClientId || '',
      days: Number(saved.days || 7),
      keepMode: saved.keepMode || 'label_archive',
    };
  } catch {
    return { googleClientId: '', days: 7, keepMode: 'label_archive' };
  }
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

function setStatus(text = '') {
  els.statusBar.textContent = text;
  els.statusBar.classList.toggle('hidden', !text);
}

function formatTime(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) {
    return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function showSnackbar(text, action) {
  lastAction = action;
  els.snackbarText.textContent = text;
  els.undoBtn.classList.toggle('hidden', !action);
  els.snackbar.classList.remove('hidden');
  clearTimeout(snackbarTimer);
  snackbarTimer = setTimeout(() => {
    els.snackbar.classList.add('hidden');
    lastAction = null;
  }, 6000);
}

function render() {
  els.countBadge.textContent = String(messages.length);
  els.updatesList.innerHTML = '';

  const needsAuth = !settings.googleClientId || !hasValidToken();
  els.authBanner.classList.toggle('hidden', !needsAuth);
  if (!settings.googleClientId) {
    els.authBannerText.textContent = 'Open Settings (⚙) and paste your Google OAuth Client ID (same as Tri-Mail).';
    els.connectBtn.textContent = 'Open Settings';
  } else {
    els.authBannerText.textContent = 'Connect Gmail to review your Updates messages.';
    els.connectBtn.textContent = 'Connect Gmail';
  }

  els.emptyState.classList.toggle('hidden', needsAuth || messages.length > 0);

  for (const msg of messages) {
    const card = document.createElement('article');
    card.className = 'card';
    card.dataset.id = msg.id;

    const meta = document.createElement('div');
    meta.className = 'card-meta';
    meta.innerHTML = `<span class="card-sender"></span><span class="card-time"></span>`;
    meta.querySelector('.card-sender').textContent = msg.sender;
    meta.querySelector('.card-time').textContent = formatTime(msg.dateMs);

    const subj = document.createElement('div');
    subj.className = 'card-subject';
    subj.textContent = msg.subject;

    const snippet = document.createElement('p');
    snippet.className = 'card-snippet';
    snippet.textContent = msg.snippet;

    const utilRow = document.createElement('div');
    utilRow.className = 'card-util-row';

    const expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'expand-btn';
    expandBtn.textContent = 'Show message';

    const unsubBtn = document.createElement('button');
    unsubBtn.type = 'button';
    unsubBtn.className = 'unsub-btn';
    unsubBtn.textContent = 'Unsubscribe';
    unsubBtn.addEventListener('click', async () => {
      if (msg.unsubscribeUrl && msg.unsubscribeOneClick) {
        unsubBtn.disabled = true;
        unsubBtn.textContent = 'Unsubscribing…';
        try {
          await sendOneClickUnsubscribe(msg.unsubscribeUrl);
          unsubBtn.textContent = 'Unsubscribed';
          showSnackbar(`Sent one-click unsubscribe to ${msg.sender}`, null);
        } catch (err) {
          unsubBtn.disabled = false;
          unsubBtn.textContent = 'Unsubscribe';
          showSnackbar(`Unsubscribe failed: ${err.message}`, null);
        }
        return;
      }
      if (msg.unsubscribeUrl) {
        window.open(msg.unsubscribeUrl, '_blank', 'noopener,noreferrer');
        showSnackbar(`Opened unsubscribe page for ${msg.sender}`, null);
        return;
      }
      unsubBtn.disabled = true;
      unsubBtn.textContent = 'Finding…';
      try {
        if (!hasValidToken() && settings.googleClientId) {
          await requestAccessToken(settings.googleClientId, { prompt: '' });
        }
        const res = await fetchMessageBody(msg.id);
        if (res?.text && !bodyEl.dataset.loaded) {
          bodyEl.textContent = res.text;
          bodyEl.dataset.loaded = '1';
        }
        if (res?.unsubscribeUrl) {
          msg.unsubscribeUrl = res.unsubscribeUrl;
          window.open(msg.unsubscribeUrl, '_blank', 'noopener,noreferrer');
          showSnackbar(`Opened unsubscribe page for ${msg.sender}`, null);
        } else {
          showSnackbar('No unsubscribe link found in this email.', null);
        }
      } catch (err) {
        showSnackbar(`Could not find unsubscribe link: ${err.message}`, null);
      } finally {
        unsubBtn.disabled = false;
        unsubBtn.textContent = 'Unsubscribe';
      }
    });

    utilRow.append(expandBtn, unsubBtn);

    const bodyEl = document.createElement('div');
    bodyEl.className = 'card-body hidden';

    expandBtn.addEventListener('click', async () => {
      if (!bodyEl.classList.contains('hidden')) {
        bodyEl.classList.add('hidden');
        expandBtn.textContent = 'Show message';
        return;
      }
      expandBtn.textContent = 'Loading…';
      try {
        if (!bodyEl.dataset.loaded) {
          const res = await fetchMessageBody(msg.id);
          bodyEl.textContent = typeof res === 'string' ? res : res.text;
          if (!msg.unsubscribeUrl && res?.unsubscribeUrl) {
            msg.unsubscribeUrl = res.unsubscribeUrl;
            unsubBtn.hidden = false;
          }
          bodyEl.dataset.loaded = '1';
        }
        bodyEl.classList.remove('hidden');
        expandBtn.textContent = 'Hide message';
      } catch (err) {
        expandBtn.textContent = 'Show message';
        setStatus(`Could not load message: ${err.message}`);
      }
    });

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    const keepBtn = document.createElement('button');
    keepBtn.className = 'btn btn-keep';
    keepBtn.textContent = settings.keepMode === 'label_archive' ? `Keep (${READ_UPDATES_LABEL})` : 'Keep (Archive)';
    keepBtn.addEventListener('click', () => handleKeep(msg, card));

    const delBtn = document.createElement('button');
    delBtn.className = 'btn btn-delete';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', () => handleDelete(msg, card));

    actions.append(keepBtn, delBtn);
    card.append(meta, subj, snippet, utilRow, bodyEl, actions);
    els.updatesList.append(card);
  }
}

async function handleKeep(msg, card) {
  card.classList.add('busy');
  try {
    if (!hasValidToken() && settings.googleClientId) {
      await requestAccessToken(settings.googleClientId, { prompt: '' });
    }
    const useLabel = settings.keepMode === 'label_archive';
    const { labelId } = await keepMessage(msg.id, { useLabel, threadId: msg.threadId });
    messages = messages.filter((m) => (msg.threadId ? m.threadId !== msg.threadId : m.id !== msg.id));
    render();
    showSnackbar(useLabel ? `Filed to ${READ_UPDATES_LABEL}` : 'Archived', {
      type: 'keep',
      msg,
      labelId,
    });
  } catch (err) {
    card.classList.remove('busy');
    setStatus(`Keep failed: ${err.message}`);
    showSnackbar(`Keep failed: ${err.message}`, null);
  }
}

async function handleDelete(msg, card) {
  card.classList.add('busy');
  try {
    if (!hasValidToken() && settings.googleClientId) {
      await requestAccessToken(settings.googleClientId, { prompt: '' });
    }
    await trashMessage(msg.id, msg.threadId);
    messages = messages.filter((m) => (msg.threadId ? m.threadId !== msg.threadId : m.id !== msg.id));
    render();
    showSnackbar('Moved to Gmail Bin', { type: 'trash', msg });
  } catch (err) {
    card.classList.remove('busy');
    setStatus(`Delete failed: ${err.message}`);
    showSnackbar(`Delete failed: ${err.message}`, null);
  }
}

async function handleUndo() {
  if (!lastAction) return;
  const action = lastAction;
  lastAction = null;
  els.snackbar.classList.add('hidden');
  setStatus('Undoing…');
  try {
    if (action.type === 'keep') {
      await undoKeep(action.msg.id, {
        labelId: action.labelId,
        wasUnread: action.msg.unread,
        threadId: action.msg.threadId,
      });
    } else {
      await undoTrash(action.msg.id, action.msg.threadId);
    }
    messages = [action.msg, ...messages].sort((a, b) => b.dateMs - a.dateMs);
    setStatus('');
    render();
  } catch (err) {
    setStatus(`Undo failed: ${err.message}`);
  }
}

async function syncUpdates({ interactive = false } = {}) {
  if (!settings.googleClientId) {
    render();
    return;
  }
  setStatus('Loading Updates from Gmail…');
  try {
    await requestAccessToken(settings.googleClientId, { prompt: interactive ? '' : '' });
    messages = await listUpdateMessages({ days: settings.days });
    setStatus(`Loaded ${messages.length} update${messages.length === 1 ? '' : 's'} (last ${settings.days}d).`);
    render();
  } catch (err) {
    setStatus(err.message);
    render();
  }
}

function openSettings() {
  els.clientIdInput.value = settings.googleClientId;
  els.windowSelect.value = String(settings.days);
  els.keepModeSelect.value = settings.keepMode;
  els.settingsDialog.showModal();
}

async function handleCheckForUpdate() {
  setStatus('Checking for latest version…');
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const reg of regs) {
        await reg.update().catch(() => {});
        if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // Ignore cache cleanup errors
  }
  const url = new URL(window.location.href);
  url.searchParams.set('u', String(Date.now()));
  window.location.replace(url.toString());
}

els.settingsBtn.addEventListener('click', openSettings);
els.syncBtn.addEventListener('click', () => syncUpdates({ interactive: true }));
if (els.updateAppBtn) els.updateAppBtn.addEventListener('click', handleCheckForUpdate);
if (els.checkUpdateBtn) els.checkUpdateBtn.addEventListener('click', handleCheckForUpdate);
els.undoBtn.addEventListener('click', handleUndo);

els.connectBtn.addEventListener('click', () => {
  if (!settings.googleClientId) {
    openSettings();
  } else {
    syncUpdates({ interactive: true });
  }
});

els.saveSettingsBtn.addEventListener('click', () => {
  settings.googleClientId = els.clientIdInput.value.trim();
  settings.days = Number(els.windowSelect.value || 7);
  settings.keepMode = els.keepModeSelect.value || 'label_archive';
  saveSettings();
  els.settingsDialog.close();
  syncUpdates({ interactive: true });
});

els.signOutBtn.addEventListener('click', () => {
  clearSession();
  messages = [];
  els.settingsDialog.close();
  setStatus('Signed out.');
  render();
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

render();
