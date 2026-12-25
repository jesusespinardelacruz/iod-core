async function parseResponse(response) {
  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) {
    const error = new Error(typeof payload === 'object' && payload?.error ? payload.error : `Error ${response.status}`);
    error.status = response.status;
    error.details = typeof payload === 'object' ? payload?.details : null;
    throw error;
  }
  return payload;
}

export async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  let body = options.body;
  if (body && !(body instanceof FormData) && typeof body !== 'string') {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(body);
  }
  const response = await fetch(path, {
    ...options,
    headers,
    body,
    credentials: 'same-origin'
  });
  return parseResponse(response);
}

export const getWorkspace = () => api('/api/workspace');
export const getCatalog = () => api('/api/catalog');
export const searchMunicipalities = (query) => api(`/api/municipalities?q=${encodeURIComponent(query)}&limit=30`);
export const createClient = (payload) => api('/api/clients', { method: 'POST', body: payload });
export const updateClient = (payload) => api('/api/clients', { method: 'PATCH', body: payload });
export const createProject = (payload) => api('/api/projects', { method: 'POST', body: payload });
export const createProjectFromQuote = (id, payload) => api(`/api/quotes/${encodeURIComponent(id)}/project`, { method: 'POST', body: payload });
export const createQuote = (payload) => api('/api/quotes', { method: 'POST', body: payload });
export const updateQuote = (payload) => api('/api/quotes', { method: 'PATCH', body: payload });
export const getQuoteDetail = (id) => api(`/api/quotes/${encodeURIComponent(id)}`);
export function quotePdfUrl(id, version = null) {
  const base = `/api/quotes/${encodeURIComponent(id)}/pdf`;
  return version !== null && version !== undefined && version !== ''
    ? `${base}?version=${encodeURIComponent(version)}`
    : base;
}
export async function fetchQuotePdf(id, version = null) {
  const response = await fetch(quotePdfUrl(id, version), { credentials: 'same-origin' });
  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json') ? await response.json() : await response.text();
    const error = new Error(typeof payload === 'object' && payload?.error ? payload.error : `Error ${response.status}`);
    error.status = response.status;
    throw error;
  }
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const asciiMatch = disposition.match(/filename="([^"]+)"/i);
  const filename = utf8Match
    ? decodeURIComponent(utf8Match[1])
    : (asciiMatch ? asciiMatch[1] : `IOD-CORE-Presupuesto-${id}.pdf`);
  return { blob, filename };
}
export const deleteQuoteDraft = (id) => api(`/api/quotes/${encodeURIComponent(id)}/draft`, { method: 'DELETE' });
export const issueQuote = (id) => api(`/api/quotes/${encodeURIComponent(id)}/issue`, { method: 'POST', body: {} });
export const sendQuote = (id) => api(`/api/quotes/${encodeURIComponent(id)}/send`, { method: 'POST', body: {} });
export const acceptQuote = (id) => api(`/api/quotes/${encodeURIComponent(id)}/accept`, { method: 'POST', body: {} });
export const rejectQuote = (id) => api(`/api/quotes/${encodeURIComponent(id)}/reject`, { method: 'POST', body: {} });
export const reviseQuote = (id) => api(`/api/quotes/${encodeURIComponent(id)}/revise`, { method: 'POST', body: {} });
export const updateProject = (payload) => api('/api/projects', { method: 'PATCH', body: payload });
export const createTask = (payload) => api('/api/tasks', { method: 'POST', body: payload });
export const updateTask = (payload) => api('/api/tasks', { method: 'PATCH', body: payload });
export const markNotificationsSeen = (keys) => api('/api/notifications', { method: 'POST', body: { keys } });
export const markNotificationsRead = (keys) => api('/api/notifications', { method: 'PATCH', body: { keys } });
export const dismissNotification = (key) => api('/api/notifications/dismiss', { method: 'PATCH', body: { key } });
export const savePreferences = (payload) => api('/api/preferences', { method: 'PATCH', body: payload });
export const uploadDocument = (formData) => api('/api/documents', { method: 'POST', body: formData });
export const deleteDocument = (id) => api(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const getIssuerProfile = () => api('/api/settings/issuer');
export const updateIssuerProfile = (payload) => api('/api/settings/issuer', { method: 'PATCH', body: payload });
export const uploadIssuerLogo = (formData) => api('/api/settings/issuer/logo', { method: 'POST', body: formData });
export const deleteIssuerLogo = () => api('/api/settings/issuer/logo', { method: 'DELETE' });
export const resetProgram = (confirmation) => api('/api/admin/reset', { method: 'POST', body: { confirmation } });
