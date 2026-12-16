/**
 * Gmail Updates Triage Client (Browser PWA via Google Identity Services)
 * Scope: https://www.googleapis.com/auth/gmail.modify ONLY (no send, no permanent delete).
 */

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const TOKEN_CACHE_KEY = 'updates_triage_token_v1';
const LOGIN_HINT = 'd.mcaughtry@gmail.com';
export const READ_UPDATES_LABEL = 'Read Updates';

let accessToken = null;
let tokenExpiresAt = 0;
let cachedLabelId = null;

function restoreCachedToken() {
  try {
    const saved = JSON.parse(localStorage.getItem(TOKEN_CACHE_KEY) || 'null');
    if (saved?.accessToken && Number(saved.tokenExpiresAt) > Date.now() + 30_000) {
      accessToken = saved.accessToken;
      tokenExpiresAt = Number(saved.tokenExpiresAt);
    }
  } catch {}
}

function persistCachedToken() {
  try {
    if (accessToken && tokenExpiresAt > Date.now()) {
      localStorage.setItem(TOKEN_CACHE_KEY, JSON.stringify({ accessToken, tokenExpiresAt }));
    } else {
      localStorage.removeItem(TOKEN_CACHE_KEY);
    }
  } catch {}
}

restoreCachedToken();

function decodeBase64Url(input = '') {
  if (!input) return '';
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function decodeHtmlEntities(text = '') {
  if (!text) return '';
  const doc = new DOMParser().parseFromString(text, 'text/html');
  return (doc.body?.textContent || '').replace(/[\u034f\u200b-\u200f\ufeff]+/g, '').replace(/\s+/g, ' ').trim();
}

function stripCssNoise(text = '') {
  if (!text) return '';
  let out = text;
  // Remove @media / @font-face / @import blocks (including nested braces)
  for (let i = 0; i < 3; i += 1) {
    out = out.replace(/@(?:media|font-face|keyframes|supports)[^{]*\{(?:[^{}]*|\{[^{}]*\})*\}/gi, ' ');
  }
  out = out.replace(/@import[^;\n]+;?/gi, ' ');
  // Remove CSS rule blocks like ".class, body { prop: val; }"
  out = out.replace(/[.#a-zA-Z0-9_\-\[\]="':,\s>*+~]+\{[^{}]*:[^{}]*\}/g, ' ');
  // Drop any leftover lines that are clearly CSS fragments
  out = out
    .split('\n')
    .filter((line) => !/!important\s*;|\b(?:max-width|min-width|text-decoration|background-color|font-family|border-collapse|mso-table)\s*:/i.test(line))
    .join('\n');
  return out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanReadableText(text = '') {
  if (!text) return '';
  let out = stripCssNoise(text);
  // Remove HTML comments and any stray raw HTML tags that slipped through
  out = out
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, ' ');
  // Remove ugly parenthesized / bracketed / angle-bracketed raw URLs (e.g. Nextdoor tracking links)
  out = out
    .replace(/\(\s*https?:\/\/[^\s)]+\s*\)/gi, '')
    .replace(/\[\s*https?:\/\/[^\s\]]+\s*\]/gi, '')
    .replace(/<\s*https?:\/\/[^\s>]+\s*>/gi, '');
  // Remove standalone raw URL lines and overly long inline tracking URLs
  out = out
    .replace(/^\s*https?:\/\/\S+\s*$/gim, '')
    .replace(/https?:\/\/\S{45,}/gi, '');
  // Remove decorative ASCII divider lines and empty brackets
  out = out
    .replace(/^\s*[-=_*~|•·]{3,}\s*$/gm, '')
    .replace(/\[\s*\]|\(\s*\)/g, '');
  // Strip invisible preheader characters and collapse whitespace
  return out
    .replace(/[\u00ad\u034f\u200b-\u200f\u2028\u2029\ufeff]+/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function htmlToCleanText(html = '') {
  if (!html) return '';
  const withoutComments = String(html).replace(/<!--[\s\S]*?-->/g, ' ');
  const doc = new DOMParser().parseFromString(withoutComments, 'text/html');
  doc.querySelectorAll('style, script, head, title, noscript, svg, meta, link, img, iframe, object, [style*="display:none"], [style*="display: none"]').forEach((el) => el.remove());
  doc.querySelectorAll('br').forEach((el) => el.replaceWith('\n'));
  doc.querySelectorAll('p, div, li, tr, h1, h2, h3, h4, h5, h6, section, article, blockquote').forEach((el) => {
    el.prepend(doc.createTextNode('\n'));
    el.append(doc.createTextNode('\n'));
  });
  const text = (doc.body?.textContent || '')
    .replace(/[\u00ad\u034f\u200b-\u200f\ufeff]+/g, '')
    .replace(/\u00a0/g, ' ');
  return cleanReadableText(text);
}

/**
 * Parses an RFC 2369 List-Unsubscribe header and returns the best clickable URL
 * (preferring https:// over mailto:).
 */
export function parseListUnsubscribe(headerVal = '') {
  if (!headerVal) return '';
  const urls = [];
  const rx = /<([^>]+)>/g;
  let m;
  while ((m = rx.exec(headerVal)) !== null) {
    const u = (m[1] || '').trim();
    if (/^https?:\/\//i.test(u) || /^mailto:/i.test(u)) urls.push(u);
  }
  if (!urls.length) {
    const bare = String(headerVal).match(/https?:\/\/[^\s,;>]+/i);
    if (bare) urls.push(bare[0]);
  }
  return urls.find((u) => /^https?:\/\//i.test(u)) || urls[0] || '';
}

function findUnsubscribeUrlInHtml(html = '') {
  if (!html) return '';
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const links = Array.from(doc.querySelectorAll('a[href]'));
    for (const a of links) {
      const href = (a.getAttribute('href') || '').trim();
      const label = (a.textContent || '').trim();
      if (!/^https?:\/\//i.test(href)) continue;
      if (/unsubscribe|opt[\s-]?out|email preferences|manage subscriptions|notification settings|email settings/i.test(`${label} ${href}`)) {
        return href;
      }
    }
  } catch {}
  return '';
}

function findPartByMime(payload, mimeType) {
  if (!payload) return null;
  if (payload.mimeType === mimeType && payload.body?.data) return payload.body.data;
  if (Array.isArray(payload.parts)) {
    for (const p of payload.parts) {
      const found = findPartByMime(p, mimeType);
      if (found) return found;
    }
  }
  return null;
}

function extractPlainText(payload) {
  if (!payload) return '';
  const plainData = findPartByMime(payload, 'text/plain');
  const htmlData = findPartByMime(payload, 'text/html');
  // Prefer clean HTML-to-text when HTML exists, as it avoids raw tracking URL dumps common in text/plain
  if (htmlData) {
    const fromHtml = htmlToCleanText(decodeBase64Url(htmlData));
    if (fromHtml && fromHtml.length >= 20) return fromHtml;
  }
  if (plainData) {
    const raw = decodeBase64Url(plainData);
    const cleaned = cleanReadableText(raw);
    if (cleaned) return cleaned;
  }
  if (payload.body?.data) {
    return htmlToCleanText(decodeBase64Url(payload.body.data));
  }
  return '';
}

export function clearSession() {
  if (accessToken && window.google?.accounts?.oauth2?.revoke) {
    try { window.google.accounts.oauth2.revoke(accessToken); } catch {}
  }
  accessToken = null;
  tokenExpiresAt = 0;
  cachedLabelId = null;
  persistCachedToken();
}

export function hasValidToken() {
  return Boolean(accessToken && Date.now() < tokenExpiresAt - 30_000);
}

export function requestAccessToken(clientId, { prompt = '' } = {}) {
  return new Promise((resolve, reject) => {
    if (!clientId) return reject(new Error('Missing Google OAuth Client ID.'));
    if (hasValidToken() && prompt !== 'consent') {
      return resolve(accessToken);
    }
    if (!window.google?.accounts?.oauth2) {
      return reject(new Error('Google Identity Services script has not loaded yet.'));
    }
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      hint: LOGIN_HINT,
      callback: (resp) => {
        if (resp?.error) {
          return reject(new Error(resp.error_description || resp.error));
        }
        accessToken = resp.access_token;
        tokenExpiresAt = Date.now() + Number(resp.expires_in || 3600) * 1000;
        persistCachedToken();
        resolve(accessToken);
      },
      error_callback: (err) => reject(new Error(err?.message || 'OAuth popup closed or blocked.')),
    });
    client.requestAccessToken({ prompt, hint: LOGIN_HINT });
  });
}

async function gmailFetch(path, { method = 'GET', body = null } = {}) {
  if (!accessToken) throw new Error('Not signed in to Gmail.');
  // Safety guard: never allow send or permanent delete
  if (/\/send(\b|$)|\/messages\/[^/]+$/i.test(path) && method === 'DELETE') {
    throw new Error('Blocked unsafe Gmail endpoint.');
  }
  const res = await fetch(`${GMAIL_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (res.status === 401) {
    accessToken = null;
    tokenExpiresAt = 0;
    throw new Error('Gmail session expired. Please reconnect.');
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Gmail API ${res.status}: ${txt.slice(0, 140)}`);
  }
  return res.status === 204 ? null : res.json();
}

export async function ensureReadUpdatesLabel() {
  if (cachedLabelId) return cachedLabelId;
  const data = await gmailFetch('/labels');
  const existing = (data?.labels || []).find(
    (l) => l.name?.toLowerCase() === READ_UPDATES_LABEL.toLowerCase()
  );
  if (existing) {
    cachedLabelId = existing.id;
    return cachedLabelId;
  }
  const created = await gmailFetch('/labels', {
    method: 'POST',
    body: {
      name: READ_UPDATES_LABEL,
      labelListVisibility: 'labelShow',
      messageListVisibility: 'show',
    },
  });
  cachedLabelId = created.id;
  return cachedLabelId;
}

export async function listUpdateMessages({ days = 7, maxResults = 40 } = {}) {
  const q = encodeURIComponent(`in:inbox category:updates newer_than:${days}d`);
  const list = await gmailFetch(`/messages?q=${q}&maxResults=${maxResults}`);
  const ids = (list?.messages || []).map((m) => m.id);
  if (!ids.length) return [];

  const items = await Promise.all(
    ids.map((id) =>
      gmailFetch(`/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=List-Unsubscribe&metadataHeaders=List-Unsubscribe-Post`)
    )
  );

  return items.map((m) => {
    const headers = Object.fromEntries(
      (m.payload?.headers || []).map((h) => [h.name.toLowerCase(), h.value])
    );
    const rawFrom = headers.from || 'Unknown sender';
    const senderName = rawFrom.replace(/<[^>]+>/g, '').replace(/"/g, '').trim() || rawFrom;
    const unsubUrl = parseListUnsubscribe(headers['list-unsubscribe'] || '');
    const isOneClickPost = Boolean(
      unsubUrl && /^https?:\/\//i.test(unsubUrl) && /one-click/i.test(headers['list-unsubscribe-post'] || '')
    );
    return {
      id: m.id,
      threadId: m.threadId,
      sender: senderName,
      subject: headers.subject || '(No subject)',
      dateMs: Number(m.internalDate || 0),
      snippet: decodeHtmlEntities(m.snippet || ''),
      unread: (m.labelIds || []).includes('UNREAD'),
      unsubscribeUrl: unsubUrl,
      unsubscribeOneClick: isOneClickPost,
    };
  }).sort((a, b) => b.dateMs - a.dateMs);
}

/**
 * Executes an RFC 8058 One-Click Unsubscribe POST request.
 * Uses a CORS-safelisted simple POST (application/x-www-form-urlencoded, no-cors)
 * so the browser transmits the exact one-click payload without preflight failure.
 */
export async function sendOneClickUnsubscribe(url) {
  await fetch(url, {
    method: 'POST',
    mode: 'no-cors',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'List-Unsubscribe=One-Click',
  });
}

export async function fetchMessageBody(id) {
  const full = await gmailFetch(`/messages/${id}?format=full`);
  const htmlData = findPartByMime(full?.payload, 'text/html');
  const unsubscribeFromHtml = htmlData ? findUnsubscribeUrlInHtml(decodeBase64Url(htmlData)) : '';
  return {
    text: extractPlainText(full?.payload) || cleanReadableText(full?.snippet || '') || '(No readable text body)',
    unsubscribeUrl: unsubscribeFromHtml,
  };
}

export async function keepMessage(id, { useLabel = true, threadId = '' } = {}) {
  const addLabelIds = [];
  if (useLabel) {
    const labelId = await ensureReadUpdatesLabel();
    addLabelIds.push(labelId);
  }
  const endpoint = threadId
    ? `/threads/${encodeURIComponent(threadId)}/modify`
    : `/messages/${encodeURIComponent(id)}/modify`;
  await gmailFetch(endpoint, {
    method: 'POST',
    body: {
      addLabelIds,
      removeLabelIds: ['INBOX', 'UNREAD'],
    },
  });
  return { labelId: addLabelIds[0] || null };
}

export async function trashMessage(id, threadId = '') {
  const endpoint = threadId
    ? `/threads/${encodeURIComponent(threadId)}/trash`
    : `/messages/${encodeURIComponent(id)}/trash`;
  await gmailFetch(endpoint, { method: 'POST' });
}

export async function undoKeep(id, { labelId = null, wasUnread = false, threadId = '' } = {}) {
  const addLabelIds = ['INBOX'];
  if (wasUnread) addLabelIds.push('UNREAD');
  const removeLabelIds = labelId ? [labelId] : [];
  const endpoint = threadId
    ? `/threads/${encodeURIComponent(threadId)}/modify`
    : `/messages/${encodeURIComponent(id)}/modify`;
  await gmailFetch(endpoint, {
    method: 'POST',
    body: { addLabelIds, removeLabelIds },
  });
}

export async function undoTrash(id, threadId = '') {
  const endpoint = threadId
    ? `/threads/${encodeURIComponent(threadId)}/untrash`
    : `/messages/${encodeURIComponent(id)}/untrash`;
  await gmailFetch(endpoint, { method: 'POST' });
}
