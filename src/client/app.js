import { BRAND, BUSINESS_TYPES, CLIENT_STATUSES, PROJECT_STATUSES, TASK_PRIORITIES, TASK_STATUSES } from '../shared/brand.js';
import { createActivitySeries, distinctClientLocalities, clientLocalityKey, clientLocalityLabel } from '../shared/analytics.js';
import { decorateAlertsWithState, deriveDueAlerts, isFinishedStatus } from '../shared/alerts.js';
import { buildProjectSubmitPayload, formatProjectPatchError, projectClientLockState } from '../shared/projects.js';
import { ISSUER_LOGO_MAX_BYTES, normalizeIssuerProfile, validateIssuerProfileInput } from '../shared/issuer.js';
import { escapeHtml, normalizeSearch } from '../shared/text.js';
import { RESET_CONFIRMATION } from '../shared/constants.js';
import {
  acceptQuote, createClient, createProject, createProjectFromQuote, createQuote, createTask, deleteDocument, deleteIssuerLogo, deleteQuoteDraft,
  dismissNotification, fetchQuotePdf,
  getCatalog, getQuoteDetail, getWorkspace, issueQuote, rejectQuote, reviseQuote, sendQuote, updateIssuerProfile, updateQuote,
  markNotificationsRead, markNotificationsSeen, resetProgram, savePreferences,
  searchMunicipalities, updateClient, updateProject, updateTask, uploadDocument, uploadIssuerLogo
} from './api.js';
import { renderActivityChart } from './chart.js';
import { daysLabel, formatBytes, formatDate, formatDateTime, formatMoney, initials, normalizeStatus } from './format.js';

const MENU = [
  { id: 'inicio', label: 'Inicio', path: '/inicio' },
  { id: 'clientes', label: 'Clientes', path: '/clientes' },
  { id: 'presupuestos', label: 'Presupuestos', path: '/presupuestos' },
  { id: 'proyectos', label: 'Proyectos', path: '/proyectos' },
  { id: 'tareas', label: 'Tareas', path: '/tareas' },
  { id: 'documentacion', label: 'Documentación', path: '/documentacion' },
  { id: 'administracion', label: 'Administración', path: '/administracion' }
];

const VECTOR_ICONS = new Set(['inicio', 'clientes', 'proyectos', 'tareas', 'documentacion', 'administracion', 'alertas', 'datos', 'euro']);

function vectorIcon(name) {
  if (!VECTOR_ICONS.has(name)) return '';
  return `<span class="app-vector-icon app-vector-icon-${name}" aria-hidden="true"></span>`;
}

function areaIcon(area) {
  if (area === 'presupuestos') return vectorIcon('euro');
  return VECTOR_ICONS.has(area) ? vectorIcon(area) : escapeHtml(BRAND.areaEmojis[area] || '');
}

const state = {
  workspace: null,
  catalog: null,
  view: 'inicio',
  search: '',
  sidebarOpen: false,
  sidebarCollapsed: false,
  notificationsOpen: false,
  alerts: [],
  chart: { period: 'months', groupBy: 'type', typeFilter: 'all', localityFilter: 'all' },
  clients: { status: 'all', type: 'all', locality: 'all', sortKey: 'createdAt', sortDirection: 'desc' },
  projects: { status: 'all' },
  quotes: { client: 'all', status: 'all' },
  tasks: { status: 'all', priority: 'all' },
  documents: { search: '', selectedProjectId: null },
  issuerLogoPreviewBg: 'light',
  modal: null,
  routeModalHandled: null
};

const root = document.querySelector('#app');

function routeInfo() {
  let pathname = window.location.pathname;
  if (pathname === '/' || pathname === '/resumen') {
    pathname = '/inicio';
    window.history.replaceState({}, '', `${pathname}${window.location.search}`);
  }
  const match = MENU.find((item) => item.path === pathname);
  return { view: match?.id || 'inicio', params: new URLSearchParams(window.location.search) };
}

function navigate(path, options = {}) {
  if (options.replace) window.history.replaceState({}, '', path);
  else window.history.pushState({}, '', path);
  state.sidebarOpen = false;
  state.notificationsOpen = false;
  const route = routeInfo();
  state.view = route.view;
  if (state.view === 'proyectos') state.projects.status = route.params.get('estado') || 'all';
  updateShellState();
  renderContent();
  handleRouteModal(route.params);
}

function chevronIcon() {
  return '<svg class="sidebar-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"></polyline></svg>';
}

function updateShellState() {
  document.body.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
  document.body.classList.toggle('sidebar-open', state.sidebarOpen);
  document.querySelectorAll('[data-nav]').forEach((element) => {
    const menuItem = MENU.find((item) => item.path === element.getAttribute('data-nav'));
    if (menuItem) {
      if (menuItem.id === state.view) element.setAttribute('aria-current', 'page');
      else element.removeAttribute('aria-current');
    }
  });
  const collapseBtn = document.querySelector('[data-collapse-sidebar]');
  if (collapseBtn) {
    const label = state.sidebarCollapsed ? 'Expandir menú lateral' : 'Contraer menú lateral';
    collapseBtn.setAttribute('aria-label', label);
    collapseBtn.setAttribute('title', label);
    collapseBtn.setAttribute('aria-expanded', String(!state.sidebarCollapsed));
  }
  const mobileBtn = document.querySelector('[data-toggle-sidebar]');
  if (mobileBtn) {
    const label = state.sidebarOpen ? 'Cerrar menú' : 'Abrir menú';
    mobileBtn.setAttribute('aria-label', label);
    mobileBtn.setAttribute('title', label);
    mobileBtn.setAttribute('aria-expanded', String(state.sidebarOpen));
  }
  renderBreadcrumb();
  renderNotificationPanel();
}

function renderBreadcrumb() {
  const target = document.querySelector('#breadcrumb');
  if (!target) return;
  const current = MENU.find((item) => item.id === state.view) || MENU[0];
  target.innerHTML = current.id === 'inicio'
    ? '<span aria-current="page">Inicio</span>'
    : `<button type="button" class="breadcrumb-link" data-nav="/inicio">Inicio</button><span aria-hidden="true">/</span><span aria-current="page">${escapeHtml(current.label)}</span>`;
}

function renderShell() {
  root.innerHTML = `
    <a class="skip-link" href="#page-content">Saltar al contenido</a>
    <div class="app-shell">
      <div class="sidebar-backdrop" data-close-sidebar aria-hidden="true"></div>
      <aside class="sidebar" aria-label="Navegación principal">
        <div class="sidebar-logo-wrap">
          <img class="sidebar-logo" src="${escapeHtml(BRAND.assets.logoLight)}" alt="IOD CORE — Management Platform">
        </div>
        <div class="sidebar-label">ESPACIO DE TRABAJO</div>
        <nav class="sidebar-nav">
          ${MENU.map((item) => `
            <button type="button" class="nav-item" data-nav="${item.path}" ${item.id === state.view ? 'aria-current="page"' : ''}>
              <span class="nav-emoji" aria-hidden="true">${areaIcon(item.id)}</span>
              <span class="nav-label">${escapeHtml(item.label)}</span>
            </button>
          `).join('')}
        </nav>
      </aside>
      <div class="main-column">
        <header class="topbar">
          <div class="topbar-left">
            <button type="button" class="icon-button mobile-menu-button" data-toggle-sidebar aria-label="Abrir menú" title="Abrir menú" aria-expanded="false">${chevronIcon()}</button>
            <button type="button" class="icon-button desktop-collapse-button" data-collapse-sidebar aria-label="Contraer menú lateral" title="Contraer menú lateral" aria-expanded="true">${chevronIcon()}</button>
            <nav id="breadcrumb" class="breadcrumb" aria-label="Migas de pan"></nav>
          </div>
          <div class="topbar-brand" aria-label="IOD CORE — Management Platform">
            <img class="topbar-brand-logo" src="${escapeHtml(BRAND.assets.markDark)}" alt="" aria-hidden="true">
            <div class="topbar-brand-text">
              <strong class="topbar-brand-title">IOD CORE</strong>
              <span class="topbar-brand-subtitle">Management Platform</span>
            </div>
          </div>
          <div class="notifications-wrap">
            <button type="button" class="icon-button notification-button" data-toggle-notifications aria-label="Notificaciones" aria-expanded="false">
              ${vectorIcon('alertas')}<span id="notification-badge" class="notification-badge" hidden></span>
            </button>
            <div id="notifications-panel" class="notifications-panel" hidden></div>
          </div>
        </header>
        <main id="page-content" class="page-content" tabindex="-1"></main>
        <footer class="app-footer">
          <img class="app-footer-logo" src="${escapeHtml(BRAND.assets.markDark)}" alt="" aria-hidden="true">
          <span>IOD CORE — Management Platform for Smart Business</span>
        </footer>
      </div>
    </div>
    <div id="modal-root"></div>
    <div id="toast-root" class="toast-region" aria-live="polite" aria-atomic="false"></div>
  `;
  renderBreadcrumb();
  root.addEventListener('click', handleDelegatedClick);
  root.addEventListener('keydown', (event) => {
    if (!['Enter', ' '].includes(event.key)) return;
    const interactive = event.target.closest('[data-action], [data-nav]');
    if (!interactive || ['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA'].includes(interactive.tagName)) return;
    event.preventDefault();
    interactive.click();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (state.modal) closeModal();
      else if (state.notificationsOpen) {
        state.notificationsOpen = false;
        renderNotificationPanel();
      } else if (state.sidebarOpen) {
        state.sidebarOpen = false;
        updateShellState();
      }
    }
  });
}

function handleDelegatedClick(event) {
  const closeButton = event.target.closest('button[data-close-modal]');
  if (closeButton || event.target.matches('.modal-backdrop[data-close-modal]')) {
    event.preventDefault();
    closeModal();
    return;
  }
  const nav = event.target.closest('[data-nav]');
  if (nav) {
    event.preventDefault();
    navigate(nav.getAttribute('data-nav'));
    return;
  }
  if (event.target.closest('[data-toggle-sidebar]') || event.target.closest('[data-close-sidebar]')) {
    state.sidebarOpen = !state.sidebarOpen;
    updateShellState();
    return;
  }
  if (event.target.closest('[data-collapse-sidebar]')) {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    updateShellState();
    return;
  }
  if (event.target.closest('[data-toggle-notifications]')) {
    state.notificationsOpen = !state.notificationsOpen;
    renderNotificationPanel();
    return;
  }
  if (!event.target.closest('.notifications-wrap') && state.notificationsOpen) {
    state.notificationsOpen = false;
    renderNotificationPanel();
  }
  const actionElement = event.target.closest('[data-action]');
  const action = actionElement?.getAttribute('data-action');
  if (action) {
    event.preventDefault();
    handleAction(action, actionElement);
  }
}

function handleAction(action, element) {
  const id = element?.getAttribute('data-id');
  const handlers = {
    'new-client': () => openClientForm(),
    'open-client': () => openClientDetail(id),
    'edit-client': () => openClientForm(id),
    'new-project': () => openProjectForm(),
    'open-project': () => openProjectDetail(id),
    'new-quote': () => openQuoteForm(),
    'open-quote': () => openQuoteDetail(id),
    'download-quote-pdf': () => downloadQuotePdf(id, element?.getAttribute('data-version')),
    'edit-project': () => openProjectForm(id),
    'new-task': () => openTaskForm(),
    'open-task': () => openTaskForm(id),
    'upload-document': () => openDocumentForm({ projectId: element?.getAttribute('data-project-id') || null }),
    'open-project-documents': () => openProjectDocuments(id),
    'close-project-documents': () => closeProjectDocuments(),
    'delete-document': () => removeDocument(id),
    'reset-program': () => openResetDialog(),
    'remove-project-filter': () => navigate('/proyectos'),
    'alert-link': () => openAlertTarget(element?.getAttribute('data-kind'), id),
    'mark-alert-read': () => markAlertRead(element?.getAttribute('data-key')),
    'dismiss-alert': () => dismissAlert(element?.getAttribute('data-key')),
    'mark-all-alerts-read': () => markAllAlertsRead()
  };
  handlers[action]?.();
}

function areaHeader({ title, area, actionLabel, action, subtitle = '' }) {
  return `
    <div class="area-header">
      <div class="area-title-block">
        <span class="area-emoji" aria-hidden="true">${areaIcon(area)}</span>
        <div>
          <h1>${escapeHtml(title)}</h1>
          ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ''}
        </div>
      </div>
      ${actionLabel ? `<button type="button" class="button button-primary" data-action="${action}"><span aria-hidden="true">＋</span>${escapeHtml(actionLabel)}</button>` : ''}
    </div>
  `;
}

function emptyState(title, copy, actionLabel = '', action = '') {
  return `<div class="empty-state"><span class="empty-state-icon" aria-hidden="true"><img class="empty-state-logo" src="${escapeHtml(BRAND.assets.markDark)}" alt=""></span><h2>${escapeHtml(title)}</h2><p>${escapeHtml(copy)}</p>${actionLabel ? `<button class="button button-primary" type="button" data-action="${action}">${escapeHtml(actionLabel)}</button>` : ''}</div>`;
}

function statusBadge(status) {
  return `<span class="status-badge status-${escapeHtml(normalizeStatus(status))}">${escapeHtml(status || 'Sin estado')}</span>`;
}

const QUOTE_STATUS_LABELS = Object.freeze({
  draft: 'Borrador',
  issued: 'Emitido',
  sent: 'Enviado',
  accepted: 'Aceptado',
  rejected: 'Rechazado'
});

function quoteStatusBadge(status) {
  const normalized = normalizeStatus(status || 'draft');
  const label = QUOTE_STATUS_LABELS[status] || status || 'Sin estado';
  return `<span class="status-badge status-${escapeHtml(normalized)}">${escapeHtml(label)}</span>`;
}

function priorityBadge(priority) {
  return `<span class="priority-badge priority-${escapeHtml(normalizeSearch(priority))}"><span class="priority-dot" aria-hidden="true"></span>${escapeHtml(priority || 'Media')}</span>`;
}

function clientName(clientId) {
  return state.workspace.clients.find((client) => client.id === clientId)?.name || 'Sin cliente';
}

function projectName(projectId) {
  return state.workspace.projects.find((project) => project.id === projectId)?.name || '';
}

function projectLines(projectId) {
  return state.workspace.budgetLines.filter((line) => line.projectId === projectId).sort((left, right) => (left.sortOrder || 0) - (right.sortOrder || 0));
}

function currentQuoteVersion(quote) {
  return state.workspace.quoteVersions.find(
    (version) => version.quoteId === quote.id && version.version === quote.currentVersion
  ) || null;
}

function isActiveProject(project) {
  return !isFinishedStatus(project.status);
}

function renderContent() {
  const target = document.querySelector('#page-content');
  if (!target || !state.workspace) return;
  const renderers = {
    inicio: renderHome,
    clientes: renderClients,
    proyectos: renderProjects,
    presupuestos: renderQuotes,
    tareas: renderTasks,
    documentacion: renderDocuments,
    administracion: renderAdministration
  };
  target.innerHTML = (renderers[state.view] || renderHome)();
  bindViewEvents();
  renderNotificationPanel();
}

function bindViewEvents() {
  document.querySelectorAll('[data-chart-period]').forEach((button) => button.addEventListener('click', () => {
    state.chart.period = button.dataset.chartPeriod;
    persistPreferences({ chartPeriod: state.chart.period });
    renderContent();
  }));
  document.querySelectorAll('[data-chart-filter]').forEach((select) => select.addEventListener('change', () => {
    const key = select.dataset.chartFilter;
    state.chart[key] = select.value;
    const preferenceKey = {
      groupBy: 'chartGroupBy', typeFilter: 'chartTypeFilter', localityFilter: 'chartLocalityFilter'
    }[key];
    persistPreferences({ [preferenceKey]: select.value });
    renderContent();
  }));
  document.querySelectorAll('[data-client-filter]').forEach((select) => select.addEventListener('change', () => {
    state.clients[select.dataset.clientFilter] = select.value;
    renderContent();
  }));
  document.querySelectorAll('[data-client-sort]').forEach((button) => button.addEventListener('click', () => {
    const key = button.dataset.clientSort;
    if (state.clients.sortKey === key) state.clients.sortDirection = state.clients.sortDirection === 'asc' ? 'desc' : 'asc';
    else {
      state.clients.sortKey = key;
      state.clients.sortDirection = 'asc';
    }
    persistPreferences({ clientSortKey: state.clients.sortKey, clientSortDirection: state.clients.sortDirection });
    renderContent();
  }));
  document.querySelectorAll('[data-project-filter]').forEach((select) => select.addEventListener('change', () => {
    const value = select.value;
    state.projects.status = value;
    const query = value === 'all' ? '' : `?estado=${encodeURIComponent(value)}`;
    window.history.replaceState({}, '', `/proyectos${query}`);
    renderContent();
  }));
  document.querySelectorAll('[data-quote-filter]').forEach((select) => select.addEventListener('change', () => {
    state.quotes[select.dataset.quoteFilter] = select.value;
    renderContent();
  }));
  document.querySelectorAll('[data-task-filter]').forEach((select) => select.addEventListener('change', () => {
    state.tasks[select.dataset.taskFilter] = select.value;
    renderContent();
  }));
  const docProjectSearch = document.querySelector('#document-project-search');
  if (docProjectSearch) {
    docProjectSearch.addEventListener('input', () => {
      state.documents.search = docProjectSearch.value;
      const results = document.querySelector('#document-projects-results');
      if (results) results.innerHTML = renderDocumentProjectsListHtml();
      const countLabel = document.querySelector('#documents-projects-count');
      if (countLabel) {
        const matches = filteredDocumentProjects().length;
        countLabel.textContent = `${matches} de ${state.workspace.projects.length} proyectos · ${documentCountLabel(state.workspace.documents.length)} en total`;
      }
    });
  }
  bindIssuerProfileEvents();
}

function bindIssuerProfileEvents() {
  const form = document.querySelector('#issuer-profile-form');
  if (!form) return;
  const dirtyBadge = document.querySelector('#issuer-unsaved-badge');
  const formErrorBox = document.querySelector('#issuer-form-error');
  const logoInput = document.querySelector('#issuer-logo-input');
  const logoUploadBtn = document.querySelector('#issuer-logo-upload-btn');
  const logoDeleteBtn = document.querySelector('#issuer-logo-delete-btn');
  const logoPreviewBox = document.querySelector('#issuer-logo-preview');
  const logoStatus = document.querySelector('#issuer-logo-status');

  const clearErrors = () => {
    if (formErrorBox) {
      formErrorBox.textContent = '';
      formErrorBox.hidden = true;
    }
    form.querySelectorAll('[data-field-error]').forEach((node) => {
      node.textContent = '';
      node.hidden = true;
    });
    form.querySelectorAll('.has-field-error').forEach((node) => node.classList.remove('has-field-error'));
  };

  const showFieldErrors = (errors = {}, fallback = '') => {
    let anyField = false;
    for (const [field, message] of Object.entries(errors)) {
      if (field.startsWith('_')) continue;
      const node = form.querySelector(`[data-field-error="${field}"]`);
      if (node) {
        node.textContent = message;
        node.hidden = false;
        node.closest('.field')?.classList.add('has-field-error');
        anyField = true;
      }
    }
    if (formErrorBox && (fallback || !anyField)) {
      formErrorBox.textContent = fallback || Object.values(errors)[0] || 'Revisa los datos del perfil.';
      formErrorBox.hidden = false;
    }
  };

  form.addEventListener('input', () => {
    if (dirtyBadge) dirtyBadge.hidden = false;
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors();
    const raw = Object.fromEntries(new FormData(form).entries());
    const { values, errors } = validateIssuerProfileInput(raw);
    if (Object.keys(errors).length) {
      showFieldErrors(errors);
      return;
    }
    setSubmitting(form, true);
    try {
      const response = await updateIssuerProfile(values);
      state.workspace.issuerProfile = response.issuerProfile;
      if (dirtyBadge) dirtyBadge.hidden = true;
      showToast('Perfil de usuario y empresa guardado.');
    } catch (error) {
      showFieldErrors(error.details?.fields || {}, error.message);
      showToast(error.message, 'error');
    } finally {
      setSubmitting(form, false);
    }
  });

  document.querySelectorAll('[data-logo-bg]').forEach((button) => {
    button.addEventListener('click', () => {
      const bg = button.dataset.logoBg === 'dark' ? 'dark' : 'light';
      state.issuerLogoPreviewBg = bg;
      if (logoPreviewBox) {
        logoPreviewBox.classList.toggle('is-dark', bg === 'dark');
      }
      document.querySelectorAll('[data-logo-bg]').forEach((item) => {
        item.setAttribute('aria-pressed', String(item.dataset.logoBg === bg));
      });
    });
  });

  const updateIssuerLogoPanel = (issuerProfile) => {
    const normalized = normalizeIssuerProfile(issuerProfile);
    const nextLogoUrl = normalized.logo
      ? `/api/settings/issuer/logo?v=${encodeURIComponent(normalized.logo.updatedAt || normalized.logo.filename)}`
      : null;
    if (logoPreviewBox) {
      logoPreviewBox.innerHTML = nextLogoUrl
        ? `<img src="${escapeHtml(nextLogoUrl)}" alt="Vista previa del logotipo corporativo">`
        : '<span class="issuer-logo-empty">Sin logotipo configurado</span>';
    }
    if (logoUploadBtn) {
      logoUploadBtn.textContent = nextLogoUrl ? 'Sustituir logotipo' : 'Subir logotipo';
    }
    if (logoDeleteBtn) {
      logoDeleteBtn.hidden = !nextLogoUrl;
      logoDeleteBtn.disabled = false;
    }
  };

  if (logoUploadBtn && logoInput) {
    logoUploadBtn.addEventListener('click', () => logoInput.click());
    logoInput.addEventListener('change', async () => {
      const file = logoInput.files?.[0];
      if (!file) return;
      if (logoStatus) {
        logoStatus.textContent = '';
        logoStatus.className = 'issuer-logo-status';
      }
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        if (logoStatus) {
          logoStatus.textContent = 'Formato no admitido. Usa PNG, JPG o WebP.';
          logoStatus.classList.add('is-error');
        }
        logoInput.value = '';
        return;
      }
      if (file.size === 0 || file.size > ISSUER_LOGO_MAX_BYTES) {
        if (logoStatus) {
          logoStatus.textContent = 'El archivo debe pesar entre 1 byte y 3 MB.';
          logoStatus.classList.add('is-error');
        }
        logoInput.value = '';
        return;
      }
      const formData = new FormData();
      formData.append('file', file);
      logoUploadBtn.disabled = true;
      try {
        const response = await uploadIssuerLogo(formData);
        state.workspace.issuerProfile = response.issuerProfile;
        updateIssuerLogoPanel(response.issuerProfile);
        showToast('Logotipo corporativo actualizado.');
      } catch (error) {
        if (logoStatus) {
          logoStatus.textContent = error.message;
          logoStatus.classList.add('is-error');
        }
        showToast(error.message, 'error');
      } finally {
        logoUploadBtn.disabled = false;
        logoInput.value = '';
      }
    });
  }

  if (logoDeleteBtn) {
    logoDeleteBtn.addEventListener('click', async () => {
      if (!window.confirm('¿Eliminar el logotipo corporativo guardado?')) return;
      logoDeleteBtn.disabled = true;
      try {
        const response = await deleteIssuerLogo();
        state.workspace.issuerProfile = response.issuerProfile;
        updateIssuerLogoPanel(response.issuerProfile);
        showToast('Logotipo corporativo eliminado.');
      } catch (error) {
        showToast(error.message, 'error');
        logoDeleteBtn.disabled = false;
      }
    });
  }
}

async function persistPreferences(payload) {
  try {
    const response = await savePreferences(payload);
    state.workspace.preferences = response.preferences;
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function renderHome() {
  const clients = state.workspace.clients;
  const projects = state.workspace.projects;
  const activeProjects = projects.filter(isActiveProject);
  const pendingTasks = state.workspace.tasks.filter((task) => !isFinishedStatus(task.status));
  const priorityTasks = pendingTasks.filter((task) => task.priority === 'Alta');
  const budget = projects.reduce((sum, project) => sum + (Number(project.budgetCents) || 0), 0);

  const quoteEntries = state.workspace.quotes.map((quote) => ({
    quote,
    version: currentQuoteVersion(quote)
  }));

  const pendingQuotes = quoteEntries.filter(({ quote, version }) =>
    ['draft', 'issued', 'sent'].includes(version?.status || quote.status)
  );

  const acceptedQuotes = quoteEntries.filter(({ quote, version }) =>
    (version?.status || quote.status) === 'accepted'
  );


  const localities = distinctClientLocalities(clients);
  if (state.chart.localityFilter !== 'all' && !localities.some((entry) => entry.key === state.chart.localityFilter)) {
    state.chart.localityFilter = 'all';
  }
  const chartSeries = createActivitySeries(state.workspace, {
    period: state.chart.period,
    groupBy: state.chart.groupBy,
    typeFilter: state.chart.typeFilter,
    localityFilter: state.chart.localityFilter
  });
  const selectedLocality = localities.find((entry) => entry.key === state.chart.localityFilter)?.label || 'Todas';
  const selectedType = state.chart.typeFilter === 'all' ? 'Todos' : state.chart.typeFilter;
  const needle = normalizeSearch(state.search);
  const upcoming = pendingTasks
    .filter((task) => !needle || normalizeSearch(`${task.title} ${clientName(task.clientId)} ${projectName(task.projectId)}`).includes(needle))
    .sort((left, right) => String(left.dueDate || '9999-12-31').localeCompare(String(right.dueDate || '9999-12-31')))
    .slice(0, 6);
  const featuredProjects = activeProjects
    .filter((project) => !needle || normalizeSearch(`${project.name} ${project.service} ${clientName(project.clientId)}`).includes(needle))
    .sort((left, right) => String(left.dueDate || '9999-12-31').localeCompare(String(right.dueDate || '9999-12-31')))
    .slice(0, 4);

  const issuer = normalizeIssuerProfile(state.workspace.issuerProfile);
  const tenantName = issuer.companyName;
  const tenantLogoUrl = issuer.logo
    ? `/api/settings/issuer/logo?v=${encodeURIComponent(issuer.logo.updatedAt || issuer.logo.filename)}`
    : null;
  const homeBrandHtml = tenantName
    ? `<div class="area-title-block home-brand-lockup home-tenant-lockup" data-tenant-brand>
        ${tenantLogoUrl ? `<span class="home-brand-mark" aria-hidden="true"><img class="home-brand-logo home-tenant-logo" src="${escapeHtml(tenantLogoUrl)}" alt=""></span>` : ''}
        <div class="home-brand-copy">
          <h1>${escapeHtml(tenantName)}</h1>
        </div>
      </div>`
    : `<div class="area-title-block home-brand-lockup" data-tenant-brand>
        <span class="home-brand-mark" aria-hidden="true">
          <img class="home-brand-logo" src="${escapeHtml(BRAND.assets.markDark)}" alt="">
        </span>
        <div class="home-brand-copy">
          <h1>${escapeHtml(BRAND.name)}</h1>
          <p>${escapeHtml(BRAND.subtitle)}</p>
        </div>
      </div>`;

  return `
    <div class="area-header home-area-header">
      ${homeBrandHtml}
      <button type="button" class="button button-primary" data-action="new-client"><span aria-hidden="true">＋</span>Nuevo cliente</button>
    </div>
    <section class="metrics-grid" aria-label="Indicadores principales">
      <button type="button" class="metric-card metric-card-link" data-nav="/clientes" aria-label="Ver ${clients.length} clientes">
        <div>
          <span>Clientes</span>
          <strong>${clients.length}</strong>
        </div>
        <span class="metric-icon" aria-hidden="true">${vectorIcon('clientes')}</span>
      </button>

      <button type="button" class="metric-card metric-card-link" data-nav="/proyectos?estado=activo" aria-label="Ver ${activeProjects.length} proyectos activos">
        <div>
          <span>Proyectos activos</span>
          <strong>${activeProjects.length}</strong>
        </div>
        <span class="metric-icon" aria-hidden="true">${vectorIcon('proyectos')}</span>
      </button>

      <button type="button" class="metric-card metric-card-link" data-nav="/tareas" aria-label="Ver ${pendingTasks.length} tareas pendientes">
        <div>
          <span>Tareas pendientes</span>
          <strong>${pendingTasks.length}</strong>
        </div>
        <span class="metric-icon" aria-hidden="true">${vectorIcon('tareas')}</span>
      </button>

      <button type="button" class="metric-card metric-card-link" data-nav="/proyectos" aria-label="Ver presupuesto de proyectos">
        <div>
          <span>Presupuesto de proyectos</span>
          <strong>${formatMoney(budget)}</strong>
        </div>
        <span class="metric-icon" aria-hidden="true">${vectorIcon('euro')}</span>
      </button>

      <button type="button" class="metric-card metric-card-link" data-nav="/presupuestos" aria-label="Ver ${pendingQuotes.length} presupuestos pendientes">
        <div>
          <span>Presupuestos pendientes</span>
          <strong>${pendingQuotes.length}</strong>
        </div>
        <span class="metric-icon" aria-hidden="true">${vectorIcon('euro')}</span>
      </button>

      <button type="button" class="metric-card metric-card-link" data-nav="/presupuestos" aria-label="Ver ${acceptedQuotes.length} presupuestos aceptados">
        <div>
          <span>Presupuestos aceptados</span>
          <strong>${acceptedQuotes.length}</strong>
        </div>
        <span class="metric-icon" aria-hidden="true">${vectorIcon('euro')}</span>
      </button>
    </section>

    <div class="home-columns">
      <section class="card card-flush" aria-labelledby="upcoming-title">
        <div class="card-header"><h2 id="upcoming-title">Próximas tareas</h2><button class="text-button" type="button" data-nav="/tareas">Ver tareas</button></div>
        ${upcoming.length ? `<div class="table-scroll"><table class="data-table"><thead><tr><th>Tarea</th><th>Cliente</th><th>Prioridad</th><th>Fecha</th></tr></thead><tbody>${upcoming.map((task) => `
          <tr class="clickable-row" tabindex="0" data-action="open-task" data-id="${escapeHtml(task.id)}">
            <td><strong>${escapeHtml(task.title)}</strong>${task.projectId ? `<small>${escapeHtml(projectName(task.projectId))}</small>` : ''}</td>
            <td>${escapeHtml(clientName(task.clientId))}</td><td>${priorityBadge(task.priority)}</td><td>${formatDate(task.dueDate)}</td>
          </tr>`).join('')}</tbody></table></div>` : emptyState('Sin tareas pendientes', 'Las tareas nuevas aparecerán aquí según su fecha límite.')}
      </section>
      <section class="card card-dark" aria-labelledby="active-projects-title">
        <div class="card-header card-header-dark"><h2 id="active-projects-title">Proyectos en marcha</h2><strong>${activeProjects.length}</strong></div>
        <div class="project-feature-list">
          ${featuredProjects.length ? featuredProjects.map((project) => `<button type="button" class="project-feature" data-action="open-project" data-id="${escapeHtml(project.id)}"><span><strong>${escapeHtml(project.name)}</strong><small>${escapeHtml(clientName(project.clientId))}</small><em>${escapeHtml(project.service || project.status || 'Sin servicio')}</em></span><span aria-hidden="true">→</span></button>`).join('') : '<p class="dark-empty">No hay proyectos activos.</p>'}
        </div>
      </section>
    </div>

    <section class="card activity-card" aria-labelledby="activity-title">
      <div class="card-header activity-header">
        <div><h2 id="activity-title">Actividad del negocio</h2><p>Clientes incorporados, proyectos y presupuesto contratado con datos reales.</p></div>
        <div class="period-switch" aria-label="Periodo del gráfico">
          ${[['days', 'Días'], ['weeks', 'Semanas'], ['months', 'Meses']].map(([value, label]) => `<button type="button" data-chart-period="${value}" class="${state.chart.period === value ? 'active' : ''}" ${state.chart.period === value ? 'aria-pressed="true"' : 'aria-pressed="false"'}>${label}</button>`).join('')}
        </div>
      </div>
      <div class="chart-filters" aria-label="Filtros del gráfico">
        <label>Agrupar clientes por<select data-chart-filter="groupBy"><option value="type" ${state.chart.groupBy === 'type' ? 'selected' : ''}>Tipo de negocio</option><option value="locality" ${state.chart.groupBy === 'locality' ? 'selected' : ''}>Localidad</option></select></label>
        <label>Tipo de negocio<select data-chart-filter="typeFilter"><option value="all">Todos</option>${BUSINESS_TYPES.map((type) => `<option value="${escapeHtml(type)}" ${state.chart.typeFilter === type ? 'selected' : ''}>${escapeHtml(type)}</option>`).join('')}</select></label>
        <label>Localidad<select data-chart-filter="localityFilter"><option value="all">Todas</option>${localities.map((entry) => `<option value="${escapeHtml(entry.key)}" ${state.chart.localityFilter === entry.key ? 'selected' : ''}>${escapeHtml(entry.label)}</option>`).join('')}</select></label>
      </div>
      <div class="chart-body">${renderActivityChart(chartSeries, { typeLabel: selectedType, localityLabel: selectedLocality })}</div>
    </section>
  `;
}

function compareClients(left, right) {
  const direction = state.clients.sortDirection === 'asc' ? 1 : -1;
  const key = state.clients.sortKey;
  if (key === 'status') {
    const leftIndex = CLIENT_STATUSES.indexOf(left.status);
    const rightIndex = CLIENT_STATUSES.indexOf(right.status);
    const order = (leftIndex === -1 ? 99 : leftIndex) - (rightIndex === -1 ? 99 : rightIndex);
    return (order || left.name.localeCompare(right.name, 'es')) * direction;
  }
  if (key === 'nextActionDate') {
    const leftValue = left.nextActionDate || (direction === 1 ? '9999-12-31' : '0000-00-00');
    const rightValue = right.nextActionDate || (direction === 1 ? '9999-12-31' : '0000-00-00');
    return (leftValue.localeCompare(rightValue) || left.name.localeCompare(right.name, 'es')) * direction;
  }
  const leftValue = left.createdAt || '';
  const rightValue = right.createdAt || '';
  return (leftValue.localeCompare(rightValue) || left.name.localeCompare(right.name, 'es')) * direction;
}

function sortButton(label, key) {
  const active = state.clients.sortKey === key;
  const direction = active ? state.clients.sortDirection : 'none';
  const symbol = !active ? '↕' : state.clients.sortDirection === 'asc' ? '↑' : '↓';
  return `<button type="button" class="table-sort ${active ? 'active' : ''}" data-client-sort="${key}" aria-label="Ordenar ${label} ${active && state.clients.sortDirection === 'asc' ? 'descendente' : 'ascendente'}">${escapeHtml(label)} <span aria-hidden="true">${symbol}</span></button>`;
}

function renderClients() {
  const needle = normalizeSearch(state.search);
  const localities = distinctClientLocalities(state.workspace.clients);
  const clients = state.workspace.clients
    .filter((client) => !needle || normalizeSearch(`${client.name} ${client.contact} ${client.email} ${client.phone} ${client.type} ${clientLocalityLabel(client)} ${client.status} ${client.nextAction}`).includes(needle))
    .filter((client) => state.clients.status === 'all' || client.status === state.clients.status)
    .filter((client) => state.clients.type === 'all' || client.type === state.clients.type)
    .filter((client) => state.clients.locality === 'all' || clientLocalityKey(client) === state.clients.locality)
    .sort(compareClients);
  const sortLabel = state.clients.sortKey === 'status'
    ? `Estado · ${state.clients.sortDirection === 'asc' ? 'ascendente' : 'descendente'}`
    : state.clients.sortKey === 'nextActionDate'
      ? `Próximo paso · ${state.clients.sortDirection === 'asc' ? 'más cercano primero' : 'más lejano primero'}`
      : `Alta · ${state.clients.sortDirection === 'asc' ? 'más antigua primero' : 'más reciente primero'}`;

  return `
    ${areaHeader({ title: 'CLIENTES', area: 'clientes', actionLabel: 'Nuevo cliente', action: 'new-client' })}
    <section class="card list-card" aria-labelledby="clients-list-title">
      <div class="card-header list-toolbar">
        <div><h2 id="clients-list-title">Directorio</h2><p>${clients.length} de ${state.workspace.clients.length} clientes · Orden: <strong>${escapeHtml(sortLabel)}</strong></p></div>
        <div class="filter-row">
          <label><span>Estado</span><select data-client-filter="status"><option value="all">Todos</option>${CLIENT_STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${state.clients.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}</select></label>
          <label><span>Tipo</span><select data-client-filter="type"><option value="all">Todos</option>${BUSINESS_TYPES.map((type) => `<option value="${escapeHtml(type)}" ${state.clients.type === type ? 'selected' : ''}>${escapeHtml(type)}</option>`).join('')}</select></label>
          <label><span>Localidad</span><select data-client-filter="locality"><option value="all">Todas</option>${localities.map((entry) => `<option value="${escapeHtml(entry.key)}" ${state.clients.locality === entry.key ? 'selected' : ''}>${escapeHtml(entry.label)}</option>`).join('')}</select></label>
        </div>
      </div>
      ${clients.length ? `
        <div class="table-scroll"><table class="data-table responsive-table clients-table">
          <thead><tr><th>Cliente</th><th>Tipo</th><th>Localidad</th><th aria-sort="${state.clients.sortKey === 'status' ? (state.clients.sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}">${sortButton('Estado', 'status')}</th><th aria-sort="${state.clients.sortKey === 'nextActionDate' ? (state.clients.sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}">${sortButton('Próximo paso', 'nextActionDate')}</th><th><span class="sr-only">Acciones</span></th></tr></thead>
          <tbody>${clients.map((client) => `
            <tr>
              <td data-label="Cliente"><button type="button" class="cell-primary" data-action="open-client" data-id="${escapeHtml(client.id)}"><strong>${escapeHtml(client.name)}</strong><small>${escapeHtml(client.contact || client.email || 'Sin contacto')}</small></button></td>
              <td data-label="Tipo">${escapeHtml(client.type || 'Sin tipo')}</td>
              <td data-label="Localidad">${escapeHtml(clientLocalityLabel(client))}</td>
              <td data-label="Estado">${statusBadge(client.status)}</td>
              <td data-label="Próximo paso"><strong>${escapeHtml(client.nextAction || 'Sin próximo paso')}</strong><small>${formatDate(client.nextActionDate, 'Sin fecha')}</small></td>
              <td class="row-actions"><button type="button" class="icon-button" data-action="edit-client" data-id="${escapeHtml(client.id)}" aria-label="Editar ${escapeHtml(client.name)}">✎</button></td>
            </tr>`).join('')}</tbody>
        </table></div>
      ` : emptyState('No hay clientes', state.workspace.clients.length ? 'No hay resultados con los filtros actuales.' : 'Crea el primer cliente. No se cargarán datos de demostración.', 'Nuevo cliente', 'new-client')}
    </section>
  `;
}

function projectMatchesStatus(project, filter) {
  if (filter === 'all') return true;
  if (filter === 'activo') return isActiveProject(project);
  return normalizeSearch(project.status) === normalizeSearch(filter);
}

function renderProjects() {
  const needle = normalizeSearch(state.search);
  const projects = state.workspace.projects
    .filter((project) => !needle || normalizeSearch(`${project.name} ${project.service} ${project.status} ${clientName(project.clientId)}`).includes(needle))
    .filter((project) => projectMatchesStatus(project, state.projects.status))
    .sort((left, right) => String(left.dueDate || '9999-12-31').localeCompare(String(right.dueDate || '9999-12-31')));
  const filterIsActive = state.projects.status !== 'all';

  return `
    ${areaHeader({ title: 'PROYECTOS', area: 'proyectos', actionLabel: 'Nuevo proyecto', action: 'new-project' })}
    ${filterIsActive ? `<div class="active-filter-banner"><span>Filtro activo: <strong>${state.projects.status === 'activo' ? 'Proyectos activos' : escapeHtml(state.projects.status)}</strong></span><button type="button" class="button button-secondary button-small" data-action="remove-project-filter">Quitar filtro</button></div>` : ''}
    <section class="card list-card" aria-labelledby="projects-list-title">
      <div class="card-header list-toolbar">
        <div><h2 id="projects-list-title">Cartera de proyectos</h2><p>${projects.length} de ${state.workspace.projects.length} proyectos</p></div>
        <div class="filter-row"><label><span>Estado</span><select data-project-filter><option value="all">Todos</option><option value="activo" ${state.projects.status === 'activo' ? 'selected' : ''}>Activos</option>${PROJECT_STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${state.projects.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}</select></label></div>
      </div>
      ${projects.length ? `<div class="project-grid">${projects.map((project) => {
        const lines = projectLines(project.id);
        const serviceSummary = lines.length ? lines.map((line) => line.name).join(', ') : project.service || 'Sin servicios';
        return `<article class="project-card">
          <button type="button" class="project-card-main" data-action="open-project" data-id="${escapeHtml(project.id)}">
            <div class="project-card-top"><span class="project-client">${escapeHtml(clientName(project.clientId))}</span>${statusBadge(project.status)}</div>
            <h2>${escapeHtml(project.name)}</h2>
            <p>${escapeHtml(serviceSummary)}</p>
            <dl class="project-card-data"><div><dt>Entrega</dt><dd>${formatDate(project.dueDate)}</dd></div><div><dt>Presupuesto contratado</dt><dd>${formatMoney(project.budgetCents)}</dd></div><div><dt>Líneas</dt><dd>${lines.length || (project.service ? 1 : 0)}</dd></div></dl>
          </button>
          <button type="button" class="button button-secondary button-small" data-action="edit-project" data-id="${escapeHtml(project.id)}">Editar</button>
        </article>`;
      }).join('')}</div>` : emptyState('No hay proyectos', state.workspace.projects.length ? 'No hay resultados con el filtro actual.' : 'Crea el primer proyecto y añade sus servicios y extras.', 'Nuevo proyecto', 'new-project')}
    </section>
  `;
}

function renderQuotes() {
  const needle = normalizeSearch(state.search);

  const quoteClients = state.workspace.clients
    .filter((client) =>
      state.workspace.quotes.some((quote) => quote.clientId === client.id)
    )
    .slice()
    .sort((left, right) => left.name.localeCompare(right.name, 'es'));

  if (
    state.quotes.client !== 'all' &&
    !quoteClients.some((client) => client.id === state.quotes.client)
  ) {
    state.quotes.client = 'all';
  }

  const validStatuses = Object.keys(QUOTE_STATUS_LABELS);
  if (
    state.quotes.status !== 'all' &&
    !validStatuses.includes(state.quotes.status)
  ) {
    state.quotes.status = 'all';
  }

  const allQuotes = state.workspace.quotes.map((quote) => ({
    quote,
    version: currentQuoteVersion(quote)
  }));

  const quotes = allQuotes
    .filter(({ quote, version }) => {
      if (!needle) return true;

      const statusLabel =
        QUOTE_STATUS_LABELS[version?.status || quote.status] ||
        version?.status ||
        quote.status ||
        '';

      return normalizeSearch([
        quote.number,
        clientName(quote.clientId),
        statusLabel,
        version?.notes,
        version?.paymentTerms,
        version?.paymentMethod
      ].filter(Boolean).join(' ')).includes(needle);
    })
    .filter(({ quote }) =>
      state.quotes.client === 'all' ||
      quote.clientId === state.quotes.client
    )
    .filter(({ quote, version }) =>
      state.quotes.status === 'all' ||
      (version?.status || quote.status) === state.quotes.status
    )
    .sort((left, right) =>
      String(right.quote.createdAt || '').localeCompare(
        String(left.quote.createdAt || '')
      )
    );

  const quotedAmount = quotes
    .filter(({ quote, version }) =>
      (version?.status || quote.status) !== 'rejected'
    )
    .reduce(
      (sum, { version }) => sum + (Number(version?.totalCents) || 0),
      0
    );

  const acceptedAmount = quotes
    .filter(({ quote, version }) =>
      (version?.status || quote.status) === 'accepted'
    )
    .reduce(
      (sum, { version }) => sum + (Number(version?.totalCents) || 0),
      0
    );

  return `
    ${areaHeader({
      title: 'PRESUPUESTOS',
      area: 'presupuestos',
      actionLabel: 'Nuevo presupuesto',
      action: 'new-quote'
    })}

    <section class="quote-economic-control" aria-labelledby="quote-economic-title">
      <div class="card-header">
        <div>
          <h2 id="quote-economic-title">Control económico</h2>
          <p>Importes calculados sobre los presupuestos mostrados con los filtros actuales.</p>
        </div>
      </div>

      <div class="metrics-grid quote-metrics-grid">
        <article class="metric-card">
          <div>
            <span>Importe presupuestado</span>
            <strong>${formatMoney(quotedAmount)}</strong>
            <small>presupuestos no rechazados</small>
          </div>
          <span class="metric-icon metric-clay" aria-hidden="true">${vectorIcon('euro')}</span>
        </article>

        <article class="metric-card">
          <div>
            <span>Importe aceptado</span>
            <strong>${formatMoney(acceptedAmount)}</strong>
            <small>presupuestos aceptados</small>
          </div>
          <span class="metric-icon metric-green" aria-hidden="true">${vectorIcon('euro')}</span>
        </article>
      </div>
    </section>

    <section class="card list-card" aria-labelledby="quotes-list-title">
      <div class="card-header list-toolbar">
        <div>
          <h2 id="quotes-list-title">Presupuestos comerciales</h2>
          <p>${quotes.length} de ${state.workspace.quotes.length} presupuestos</p>
        </div>

        <div class="filter-row">
          <label>
            <span>Cliente</span>
            <select data-quote-filter="client">
              <option value="all">Todos</option>
              ${quoteClients.map((client) => `
                <option
                  value="${escapeHtml(client.id)}"
                  ${state.quotes.client === client.id ? 'selected' : ''}
                >
                  ${escapeHtml(client.name)}
                </option>
              `).join('')}
            </select>
          </label>

          <label>
            <span>Estado</span>
            <select data-quote-filter="status">
              <option value="all">Todos</option>
              ${Object.entries(QUOTE_STATUS_LABELS).map(([status, label]) => `
                <option
                  value="${escapeHtml(status)}"
                  ${state.quotes.status === status ? 'selected' : ''}
                >
                  ${escapeHtml(label)}
                </option>
              `).join('')}
            </select>
          </label>
        </div>
      </div>

      ${quotes.length ? `
        <div class="table-scroll">
          <table class="data-table responsive-table quotes-table">
            <thead>
              <tr>
                <th>Nº presupuesto</th>
                <th>Cliente</th>
                <th>Versión</th>
                <th>Estado</th>
                <th>Importe</th>
                <th>PDF</th>
              </tr>
            </thead>
            <tbody>
              ${quotes.map(({ quote, version }) => {
                const versionNumber = Number(version?.version ?? quote.currentVersion) || 1;
                const quoteLabel = quote.number || 'Sin número';
                return `
                <tr>
                  <td data-label="Nº presupuesto">
                    <button type="button" class="cell-primary" data-action="open-quote" data-id="${escapeHtml(quote.id)}">
                      <strong>${escapeHtml(quoteLabel)}</strong>
                      <small>${formatDate(quote.createdAt)}</small>
                    </button>
                  </td>
                  <td data-label="Cliente">
                    <strong>${escapeHtml(clientName(quote.clientId))}</strong>
                  </td>
                  <td data-label="Versión">
                    <strong>v${versionNumber}</strong>
                  </td>
                  <td data-label="Estado">
                    ${quoteStatusBadge(version?.status || quote.status)}
                  </td>
                  <td data-label="Importe">
                    <strong>${version ? formatMoney(version.totalCents) : '—'}</strong>
                  </td>
                  <td data-label="PDF">
                    <button
                      type="button"
                      class="icon-button quote-pdf-button"
                      data-action="download-quote-pdf"
                      data-id="${escapeHtml(quote.id)}"
                      data-version="${versionNumber}"
                      aria-label="Descargar PDF del presupuesto ${escapeHtml(quoteLabel)}"
                      title="Descargar PDF"
                    >
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M12 3v12" />
                        <path d="m7 10 5 5 5-5" />
                        <path d="M5 21h14" />
                      </svg>
                    </button>
                  </td>
                </tr>
              `;
              }).join('')}
            </tbody>
          </table>
        </div>
      ` : emptyState(
        'No hay presupuestos',
        state.workspace.quotes.length
          ? 'No hay resultados con los filtros actuales.'
          : 'Crea el primer presupuesto para un cliente.',
        state.workspace.quotes.length ? '' : 'Nuevo presupuesto',
        state.workspace.quotes.length ? '' : 'new-quote'
      )}
    </section>
  `;
}

function quoteActionButtons(status, quote = null) {
  if (status === 'draft') {
    return `
      <button type="button" class="button button-secondary" data-edit-quote>
        Editar presupuesto
      </button>
      <button type="button" class="button button-primary" data-quote-transition="issue">
        Emitir presupuesto
      </button>
      <button type="button" class="button button-danger-ghost" data-delete-quote-draft>
        Eliminar borrador
      </button>
    `;
  }

  if (status === 'issued') {
    return `
      <button type="button" class="button button-primary" data-quote-transition="send">
        Enviado
      </button>
      <button type="button" class="button button-secondary" data-quote-transition="revise">
        Crear nueva versión
      </button>
    `;
  }

  if (status === 'sent') {
    return `
      <button type="button" class="button button-primary" data-quote-transition="accept">
        Aceptado
      </button>
      <button type="button" class="button button-secondary" data-quote-transition="reject">
        Rechazado
      </button>
    `;
  }

  if (status === 'rejected') {
    return `
      <button type="button" class="button button-primary" data-quote-transition="revise">
        Crear nueva versión
      </button>
    `;
  }

  if (status === 'accepted') {
    if (quote?.projectId) {
      return `
        <button
          type="button"
          class="button button-primary"
          data-open-quote-project="${escapeHtml(quote.projectId)}"
        >
          Ver proyecto
        </button>
      `;
    }

    return `
      <button
        type="button"
        class="button button-primary"
        data-create-project-from-quote
      >
        Crear proyecto
      </button>
    `;
  }

  return '';
}

function quoteTransitionConfirmation(action, versionNumber) {
  const messages = {
    issue: `Se emitirá la versión v${versionNumber}. Una vez emitida no podrá editarse. ¿Continuar?`,
    send: `¿Confirmas que la versión v${versionNumber} ha sido enviada al cliente?`,
    accept: `¿Confirmas que el cliente ha aceptado la versión v${versionNumber}?`,
    reject: `¿Confirmas que el cliente ha rechazado la versión v${versionNumber}?`,
    revise: `Se conservará v${versionNumber} intacta y se creará una nueva versión en borrador. ¿Continuar?`
  };

  return messages[action] || '¿Continuar?';
}

function quoteTransitionSuccess(action) {
  return {
    issue: 'Presupuesto emitido correctamente.',
    send: 'Presupuesto marcado como enviado.',
    accept: 'Presupuesto aceptado.',
    reject: 'Presupuesto rechazado.',
    revise: 'Nueva versión creada como borrador.'
  }[action] || 'Presupuesto actualizado.';
}

async function removeQuoteDraft(quoteId, versionNumber, button) {
  const isFirstVersion = Number(versionNumber) === 1;

  const message = isFirstVersion
    ? 'Se eliminará definitivamente este borrador. El número de presupuesto no volverá a utilizarse. ¿Continuar?'
    : `Se eliminará únicamente la versión v${versionNumber} en borrador. La versión v${versionNumber - 1} volverá a ser la versión actual. ¿Continuar?`;

  if (!window.confirm(message)) return;

  if (button) button.disabled = true;

  try {
    const result = await deleteQuoteDraft(quoteId);

    closeModal();
    await refreshWorkspace();

    if (result.deletedQuote) {
      showToast('Borrador eliminado.');
      return;
    }

    showToast(`Borrador v${versionNumber} eliminado. Se ha recuperado la versión anterior.`);
    await openQuoteDetail(quoteId);
  } catch (error) {
    if (button) button.disabled = false;
    showToast(error.message, 'error');
  }
}

async function performQuoteTransition(quoteId, action, versionNumber, button) {
  if (!window.confirm(quoteTransitionConfirmation(action, versionNumber))) return;

  const actions = {
    issue: issueQuote,
    send: sendQuote,
    accept: acceptQuote,
    reject: rejectQuote,
    revise: reviseQuote
  };

  const execute = actions[action];
  if (!execute) return;

  if (button) button.disabled = true;

  try {
    await execute(quoteId);
    closeModal();
    await refreshWorkspace();
    showToast(quoteTransitionSuccess(action));
    await openQuoteDetail(quoteId);
  } catch (error) {
    if (button) button.disabled = false;
    showToast(error.message, 'error');
  }
}

async function openQuoteDetail(id) {
  try {
    const detail = await getQuoteDetail(id);
    const quote = detail.quote;
    const versions = Array.isArray(detail.versions)
      ? detail.versions.slice().sort(
          (left, right) =>
            Number(left.quoteVersion?.version || 0) -
            Number(right.quoteVersion?.version || 0)
        )
      : [];

    const currentEntry = versions.find(
      (entry) => Number(entry.quoteVersion?.version) === Number(quote.currentVersion)
    ) || versions[versions.length - 1];

    if (!currentEntry?.quoteVersion) {
      showToast('No se encontró la versión actual del presupuesto.', 'error');
      return;
    }

    const version = currentEntry.quoteVersion;
    const lines = currentEntry.quoteLines || [];
    const versionNumber = Number(version.version) || 1;
    const clientSnapshotName =
      version.clientSnapshot?.name ||
      clientName(quote.clientId);

    const linesHtml = lines.length
      ? `
        <div class="table-scroll">
          <table class="data-table responsive-table">
            <thead>
              <tr>
                <th>Concepto</th>
                <th>Cantidad</th>
                <th>Precio unitario</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              ${lines.map((line) => {
                const quantity = Math.max(1, Number(line.quantity) || 1);
                const unitPrice = Number(line.agreedUnitPriceCents) || 0;
                const lineTotal = Number.isFinite(Number(line.lineTotalCents))
                  ? Number(line.lineTotalCents)
                  : quantity * unitPrice;

                return `
                  <tr>
                    <td data-label="Concepto">
                      <strong>${escapeHtml(line.name || 'Sin nombre')}</strong>
                      ${line.description ? `<small>${escapeHtml(line.description)}</small>` : ''}
                    </td>
                    <td data-label="Cantidad">${quantity}</td>
                    <td data-label="Precio unitario">${formatMoney(unitPrice)}</td>
                    <td data-label="Total"><strong>${formatMoney(lineTotal)}</strong></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `
      : '<p class="muted-copy">Esta versión no contiene líneas.</p>';

    const fiscalRows = `
      <dl class="detail-list">
        <div><dt>Base</dt><dd>${formatMoney(version.baseCents)}</dd></div>
        ${version.vatEnabled
          ? `<div><dt>IVA ${Number(version.vatRate) || 0} %</dt><dd>${formatMoney(version.vatCents)}</dd></div>`
          : ''}
        ${version.withholdingEnabled
          ? `<div><dt>IRPF ${Number(version.withholdingRate) || 0} %</dt><dd>−${formatMoney(version.withholdingCents)}</dd></div>`
          : ''}
        <div><dt>Total</dt><dd><strong>${formatMoney(version.totalCents)}</strong></dd></div>
      </dl>
    `;

    const historyHtml = versions.length
      ? `
        <ul class="plain-list">
          ${versions.map((entry) => {
            const item = entry.quoteVersion;
            const entryVersion = Number(item.version) || 1;
            return `
              <li class="quote-history-item">
                <div>
                  <strong>v${entryVersion} · ${escapeHtml(QUOTE_STATUS_LABELS[item.status] || item.status || 'Sin estado')}</strong>
                  <span>
                    ${formatMoney(item.totalCents)}
                    · creada ${formatDate(item.createdAt)}
                    ${item.emittedAt ? ` · emitida ${formatDate(item.emittedAt)}` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  class="button button-small button-secondary"
                  data-action="download-quote-pdf"
                  data-id="${escapeHtml(quote.id)}"
                  data-version="${entryVersion}"
                  aria-label="Descargar PDF del presupuesto ${escapeHtml(quote.number || '')} versión ${entryVersion}"
                >Descargar PDF</button>
              </li>
            `;
          }).join('')}
        </ul>
      `
      : '<p class="muted-copy">Sin historial de versiones.</p>';

    const downloadPdfButton = `
      <button
        type="button"
        class="button button-secondary"
        data-action="download-quote-pdf"
        data-id="${escapeHtml(quote.id)}"
        data-version="${versionNumber}"
      >
        Descargar PDF
      </button>
    `;
    const actions = `${downloadPdfButton}${quoteActionButtons(version.status, quote)}`;

    showModal({
      type: 'quote-detail',
      title: `${quote.number || 'Presupuesto'} · v${versionNumber}`,
      size: 'wide',
      body: `
        <div class="detail-grid">
          <section class="detail-section">
            <div class="card-header">
              <div>
                <h2>${escapeHtml(clientSnapshotName)}</h2>
                <p>${escapeHtml(quote.number || '')} · versión v${versionNumber}</p>
              </div>
              ${quoteStatusBadge(version.status)}
            </div>

            <dl class="detail-list">
              <div><dt>Creado</dt><dd>${formatDate(version.createdAt)}</dd></div>
              <div><dt>Fecha de emisión</dt><dd>${formatDate(version.issueDate, 'Sin emitir')}</dd></div>
              <div><dt>Válido hasta</dt><dd>${formatDate(version.validUntil, 'Sin fecha límite')}</dd></div>
              ${quote.acceptedVersion
                ? `<div><dt>Versión aceptada</dt><dd>v${Number(quote.acceptedVersion)}</dd></div>`
                : ''}
            </dl>
          </section>

          <section class="detail-section">
            <h2>Importes</h2>
            ${fiscalRows}
          </section>

          <section class="detail-section field-span-2">
            <h2>Servicios y conceptos</h2>
            ${linesHtml}
          </section>

          ${version.notes ? `
            <section class="detail-section">
              <h2>Observaciones</h2>
              <p>${escapeHtml(version.notes)}</p>
            </section>
          ` : ''}

          ${(version.paymentTerms || version.paymentMethod) ? `
            <section class="detail-section">
              <h2>Pago</h2>
              ${version.paymentTerms ? `<p>${escapeHtml(version.paymentTerms)}</p>` : ''}
              ${version.paymentMethod ? `<p><strong>Método:</strong> ${escapeHtml(version.paymentMethod)}</p>` : ''}
            </section>
          ` : ''}

          <section class="detail-section field-span-2">
            <h2>Historial de versiones</h2>
            ${historyHtml}
          </section>

          <section class="detail-section field-span-2">
            <h2>Acciones</h2>
            ${actions
              ? `<div class="form-actions">${actions}</div>`
              : `<p class="muted-copy">${
                  version.status === 'accepted'
                    ? 'Este presupuesto está aceptado y su versión queda cerrada.'
                    : 'No hay acciones disponibles para este estado.'
                }</p>`
            }
          </section>
        </div>
      `,
      onReady(panel) {
        const editButton = panel.querySelector('[data-edit-quote]');
        if (editButton) {
          editButton.addEventListener('click', () => {
            closeModal();
            openQuoteForm(quote.id);
          });
        }

        const deleteButton = panel.querySelector('[data-delete-quote-draft]');
        if (deleteButton) {
          deleteButton.addEventListener('click', () => {
            removeQuoteDraft(
              quote.id,
              versionNumber,
              deleteButton
            );
          });
        }

        const createProjectButton = panel.querySelector('[data-create-project-from-quote]');
        if (createProjectButton) {
          createProjectButton.addEventListener('click', () => {
            closeModal();
            openProjectFromQuoteForm(quote, version, lines);
          });
        }

        const openProjectButton = panel.querySelector('[data-open-quote-project]');
        if (openProjectButton) {
          openProjectButton.addEventListener('click', () => {
            const projectId = openProjectButton.dataset.openQuoteProject;
            closeModal();
            openProjectDetail(projectId);
          });
        }

        panel.querySelectorAll('[data-quote-transition]').forEach((button) => {
          button.addEventListener('click', () => {
            performQuoteTransition(
              quote.id,
              button.dataset.quoteTransition,
              versionNumber,
              button
            );
          });
        });
      }
    });
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function renderTasks() {
  const needle = normalizeSearch(state.search);
  const tasks = state.workspace.tasks
    .filter((task) => !needle || normalizeSearch(`${task.title} ${task.priority} ${task.status} ${clientName(task.clientId)} ${projectName(task.projectId)}`).includes(needle))
    .filter((task) => state.tasks.status === 'all' || (state.tasks.status === 'pendientes' ? !isFinishedStatus(task.status) : normalizeSearch(task.status) === normalizeSearch(state.tasks.status)))
    .filter((task) => state.tasks.priority === 'all' || task.priority === state.tasks.priority)
    .sort((left, right) => String(left.dueDate || '9999-12-31').localeCompare(String(right.dueDate || '9999-12-31')));

  return `
    ${areaHeader({ title: 'TAREAS', area: 'tareas', actionLabel: 'Nueva tarea', action: 'new-task' })}
    <section class="card list-card" aria-labelledby="tasks-list-title">
      <div class="card-header list-toolbar">
        <div><h2 id="tasks-list-title">Plan de trabajo</h2><p>${tasks.length} de ${state.workspace.tasks.length} tareas</p></div>
        <div class="filter-row">
          <label><span>Estado</span><select data-task-filter="status"><option value="all">Todos</option><option value="pendientes" ${state.tasks.status === 'pendientes' ? 'selected' : ''}>Pendientes</option>${TASK_STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${state.tasks.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}</select></label>
          <label><span>Prioridad</span><select data-task-filter="priority"><option value="all">Todas</option>${TASK_PRIORITIES.map((priority) => `<option value="${priority}" ${state.tasks.priority === priority ? 'selected' : ''}>${priority}</option>`).join('')}</select></label>
        </div>
      </div>
      ${tasks.length ? `<div class="table-scroll"><table class="data-table responsive-table"><thead><tr><th>Tarea</th><th>Cliente / proyecto</th><th>Prioridad</th><th>Estado</th><th>Vencimiento</th><th><span class="sr-only">Acciones</span></th></tr></thead><tbody>${tasks.map((task) => `
        <tr id="task-${escapeHtml(task.id)}">
          <td data-label="Tarea"><button type="button" class="cell-primary" data-action="open-task" data-id="${escapeHtml(task.id)}"><strong>${escapeHtml(task.title)}</strong><small>Alta ${formatDateTime(task.createdAt)}</small></button></td>
          <td data-label="Cliente / proyecto"><strong>${escapeHtml(clientName(task.clientId))}</strong>${task.projectId ? `<small>${escapeHtml(projectName(task.projectId))}</small>` : ''}</td>
          <td data-label="Prioridad">${priorityBadge(task.priority)}</td>
          <td data-label="Estado">${statusBadge(task.status)}</td>
          <td data-label="Vencimiento">${formatDate(task.dueDate)}</td>
          <td class="row-actions"><button type="button" class="icon-button" data-action="open-task" data-id="${escapeHtml(task.id)}" aria-label="Editar ${escapeHtml(task.title)}">✎</button></td>
        </tr>`).join('')}</tbody></table></div>` : emptyState('No hay tareas', state.workspace.tasks.length ? 'No hay resultados con los filtros actuales.' : 'Crea una tarea o añade un próximo paso a un cliente.', 'Nueva tarea', 'new-task')}
    </section>
  `;
}

function renderDocumentCard(document) {
  return `<article class="document-card">
    <div class="document-icon" aria-hidden="true">${document.contentType === 'application/pdf' ? 'PDF' : 'IMG'}</div>
    <div class="document-copy"><h2>${escapeHtml(document.name)}</h2><p>${escapeHtml(document.category || 'Sin categoría')}</p><small>${escapeHtml(clientName(document.clientId))}${document.projectId ? ` · ${escapeHtml(projectName(document.projectId))}` : ''} · ${formatBytes(document.size)}</small><small>${formatDate(document.documentDate || document.createdAt)}</small></div>
    <div class="document-actions"><a class="button button-secondary button-small" href="/api/documents/${encodeURIComponent(document.id)}" target="_blank" rel="noopener">Abrir</a><a class="button button-secondary button-small" href="/api/documents/${encodeURIComponent(document.id)}?download=1">Descargar</a><button type="button" class="button button-danger-ghost button-small" data-action="delete-document" data-id="${escapeHtml(document.id)}">Eliminar</button></div>
  </article>`;
}

function documentCountLabel(count) {
  return count === 1 ? '1 documento' : `${count} documentos`;
}

function filteredDocumentProjects(search = state.documents.search) {
  const needle = normalizeSearch(search);
  return [...state.workspace.projects]
    .filter((project) => !needle || normalizeSearch(`${project.name} ${clientName(project.clientId)}`).includes(needle))
    .sort((left, right) => String(left.name || '').localeCompare(String(right.name || ''), 'es'));
}

function renderDocumentProjectsListHtml() {
  const projects = filteredDocumentProjects();
  if (!state.workspace.projects.length) {
    return emptyState(
      'No hay proyectos',
      'Crea un proyecto o sube documentación general asociada a un cliente.',
      'Subir documento',
      'upload-document'
    );
  }
  if (!projects.length) {
    return emptyState(
      'Sin coincidencias',
      'No hay proyectos ni clientes que coincidan con la búsqueda actual.'
    );
  }
  return `<div class="document-projects-grid">${projects.map((project) => {
    const count = state.workspace.documents.filter((doc) => doc.projectId === project.id).length;
    return `<article class="document-project-card">
      <div class="document-project-copy">
        <h3>${escapeHtml(project.name)}</h3>
        <p>${escapeHtml(clientName(project.clientId))}</p>
      </div>
      <div class="document-project-meta">
        <span class="document-count-badge">${escapeHtml(documentCountLabel(count))}</span>
        <button type="button" class="button button-secondary button-small" data-action="open-project-documents" data-id="${escapeHtml(project.id)}">Ver documentos</button>
      </div>
    </article>`;
  }).join('')}</div>`;
}

function openProjectDocuments(projectId) {
  if (!projectId) return;
  const project = state.workspace.projects.find((entry) => entry.id === projectId);
  if (!project) return;
  state.documents.selectedProjectId = project.id;
  renderContent();
}

function closeProjectDocuments() {
  state.documents.selectedProjectId = null;
  renderContent();
}

function renderDocuments() {
  const selectedId = state.documents.selectedProjectId;
  const selectedProject = selectedId
    ? state.workspace.projects.find((entry) => entry.id === selectedId) || null
    : null;
  if (selectedId && !selectedProject) {
    state.documents.selectedProjectId = null;
  }

  if (selectedProject) {
    const projectDocs = state.workspace.documents
      .filter((doc) => doc.projectId === selectedProject.id)
      .sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')));
    return `
      ${areaHeader({ title: 'DOCUMENTACIÓN', area: 'documentacion', actionLabel: 'Subir documento', action: 'upload-document' })}
      <section class="card list-card" aria-labelledby="project-documents-title">
        <div class="card-header list-toolbar">
          <div class="document-archive-heading">
            <button type="button" class="button button-secondary button-small" data-action="close-project-documents">← Volver a proyectos</button>
            <div>
              <h2 id="project-documents-title">${escapeHtml(selectedProject.name)}</h2>
              <p>${escapeHtml(clientName(selectedProject.clientId))} · ${escapeHtml(documentCountLabel(projectDocs.length))}</p>
            </div>
          </div>
          <button type="button" class="button button-primary button-small" data-action="upload-document" data-project-id="${escapeHtml(selectedProject.id)}">Subir al proyecto</button>
        </div>
        ${projectDocs.length
          ? `<div class="document-grid">${projectDocs.map(renderDocumentCard).join('')}</div>`
          : `<div class="empty-state">
              <div class="empty-mark" aria-hidden="true"><img src="${escapeHtml(BRAND.assets.markDark)}" alt=""></div>
              <h2>Sin documentos en este proyecto</h2>
              <p>Sube el primer archivo asociado a ${escapeHtml(selectedProject.name)}.</p>
              <button type="button" class="button button-primary" data-action="upload-document" data-project-id="${escapeHtml(selectedProject.id)}">Subir primer documento</button>
            </div>`}
      </section>
    `;
  }

  const unlinkedDocs = state.workspace.documents
    .filter((doc) => !doc.projectId)
    .sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')));
  const matchingProjects = filteredDocumentProjects();

  return `
    ${areaHeader({ title: 'DOCUMENTACIÓN', area: 'documentacion', actionLabel: 'Subir documento', action: 'upload-document' })}
    <section class="card list-card" aria-labelledby="documents-projects-title">
      <div class="card-header list-toolbar">
        <div>
          <h2 id="documents-projects-title">Archivo documental por proyectos</h2>
          <p id="documents-projects-count">${matchingProjects.length} de ${state.workspace.projects.length} proyectos · ${escapeHtml(documentCountLabel(state.workspace.documents.length))} en total</p>
        </div>
        <label class="document-search-field">
          <span>Buscar proyecto o cliente</span>
          <input id="document-project-search" type="search" value="${escapeHtml(state.documents.search)}" placeholder="Nombre del proyecto o cliente…" autocomplete="off">
        </label>
      </div>
      <div id="document-projects-results">
        ${renderDocumentProjectsListHtml()}
      </div>
    </section>
    ${unlinkedDocs.length ? `
    <section class="card list-card" aria-labelledby="documents-general-title" style="margin-top: 20px;">
      <div class="card-header">
        <div>
          <h2 id="documents-general-title">Documentos sin proyecto</h2>
          <p>${escapeHtml(documentCountLabel(unlinkedDocs.length))}</p>
        </div>
      </div>
      <div class="document-grid">${unlinkedDocs.map(renderDocumentCard).join('')}</div>
    </section>` : ''}
  `;
}

function issuerField(name, label, value, { type = 'text', maxlength = 160, placeholder = '', span2 = false, autocomplete = 'off' } = {}) {
  return `<label class="field${span2 ? ' field-span-2' : ''}">
    <span>${escapeHtml(label)}</span>
    <input type="${escapeHtml(type)}" name="${escapeHtml(name)}" value="${escapeHtml(value || '')}" maxlength="${maxlength}" placeholder="${escapeHtml(placeholder)}" autocomplete="${escapeHtml(autocomplete)}">
    <small class="field-error-text" data-field-error="${escapeHtml(name)}" hidden></small>
  </label>`;
}

function renderAdministration() {
  const issuer = normalizeIssuerProfile(state.workspace.issuerProfile);
  const logoUrl = issuer.logo
    ? `/api/settings/issuer/logo?v=${encodeURIComponent(issuer.logo.updatedAt || issuer.logo.filename)}`
    : null;
  const previewDark = state.issuerLogoPreviewBg === 'dark';

  return `
    ${areaHeader({ title: 'ADMINISTRACIÓN', area: 'administracion' })}
    <section class="card issuer-profile-card" aria-labelledby="issuer-profile-title">
      <div class="card-header issuer-profile-header">
        <div>
          <h2 id="issuer-profile-title">Mi perfil y empresa</h2>
          <p>Configura tus datos y logotipo corporativo.</p>
        </div>
        <span id="issuer-unsaved-badge" class="issuer-unsaved-badge" hidden>Cambios sin guardar</span>
      </div>
      <div class="issuer-profile-layout">
        <form id="issuer-profile-form" class="issuer-form" novalidate>
          <p id="issuer-form-error" class="form-error" tabindex="-1" hidden></p>

          <fieldset class="issuer-fieldset">
            <legend>Datos personales</legend>
            <div class="form-grid">
              ${issuerField('personalName', 'Nombre personal', issuer.personalName, { maxlength: 120, placeholder: 'Nombre y apellidos', span2: true, autocomplete: 'name' })}
            </div>
          </fieldset>

          <fieldset class="issuer-fieldset">
            <legend>Datos empresariales</legend>
            <div class="form-grid">
              ${issuerField('companyName', 'Nombre comercial', issuer.companyName, { maxlength: 160, placeholder: 'Nombre visible de tu empresa', autocomplete: 'organization' })}
              ${issuerField('legalName', 'Razón social', issuer.legalName, { maxlength: 160, placeholder: 'Denominación legal (opcional)' })}
              ${issuerField('taxId', 'NIF / DNI / ID fiscal', issuer.taxId, { maxlength: 40, placeholder: 'Identificador fiscal' })}
              ${issuerField('country', 'País', issuer.country, { maxlength: 120, placeholder: 'España', autocomplete: 'country-name' })}
              ${issuerField('address', 'Dirección', issuer.address, { maxlength: 200, placeholder: 'Calle, número, piso', span2: true, autocomplete: 'street-address' })}
              ${issuerField('postalCode', 'Código postal', issuer.postalCode, { maxlength: 24, placeholder: '00000', autocomplete: 'postal-code' })}
              ${issuerField('localityName', 'Localidad', issuer.localityName, { maxlength: 120, placeholder: 'Ciudad o municipio', autocomplete: 'address-level2' })}
              ${issuerField('province', 'Provincia', issuer.province, { maxlength: 120, placeholder: 'Provincia o región', span2: true, autocomplete: 'address-level1' })}
            </div>
          </fieldset>

          <fieldset class="issuer-fieldset">
            <legend>Datos de contacto</legend>
            <div class="form-grid">
              ${issuerField('email', 'Correo electrónico', issuer.email, { type: 'email', maxlength: 160, placeholder: 'contacto@tuempresa.com', autocomplete: 'email' })}
              ${issuerField('phone', 'Teléfono', issuer.phone, { type: 'tel', maxlength: 40, placeholder: '+34 600 000 000', autocomplete: 'tel' })}
              ${issuerField('website', 'Página web', issuer.website, { type: 'url', maxlength: 240, placeholder: 'https://tuempresa.com', span2: true, autocomplete: 'url' })}
            </div>
          </fieldset>

          <div class="form-actions issuer-form-actions">
            <button type="submit" class="button button-primary">Guardar cambios</button>
          </div>
        </form>

        <aside class="issuer-logo-panel" aria-labelledby="issuer-logo-title">
          <div class="issuer-logo-heading">
            <h3 id="issuer-logo-title">Logotipo de empresa</h3>
            <p>PNG, JPG o WebP · máximo 3 MB. No se admite SVG.</p>
          </div>
          <div id="issuer-logo-preview" class="issuer-logo-preview${previewDark ? ' is-dark' : ''}">
            ${logoUrl
              ? `<img src="${escapeHtml(logoUrl)}" alt="Vista previa del logotipo corporativo">`
              : '<span class="issuer-logo-empty">Sin logotipo configurado</span>'}
          </div>
          <div class="issuer-logo-bg-switch" role="group" aria-label="Fondo de vista previa">
            <button type="button" class="button button-secondary button-small" data-logo-bg="light" aria-pressed="${String(!previewDark)}">Fondo claro</button>
            <button type="button" class="button button-secondary button-small" data-logo-bg="dark" aria-pressed="${String(previewDark)}">Fondo oscuro</button>
          </div>
          <input id="issuer-logo-input" type="file" accept="image/png,image/jpeg,image/webp" hidden>
          <div class="issuer-logo-actions">
            <button type="button" id="issuer-logo-upload-btn" class="button button-primary button-small">${logoUrl ? 'Sustituir logotipo' : 'Subir logotipo'}</button>
            <button type="button" id="issuer-logo-delete-btn" class="button button-danger-ghost button-small"${logoUrl ? '' : ' hidden'}>Eliminar logotipo</button>
          </div>
          <p id="issuer-logo-status" class="issuer-logo-status" role="status" aria-live="polite"></p>
        </aside>
      </div>
    </section>
    <div class="admin-grid">
      <section class="card admin-card"><div class="admin-icon" aria-hidden="true">${vectorIcon('datos')}</div><div><h2>Datos y persistencia</h2><p>Los clientes, proyectos, tareas, presupuestos, alertas, documentos y preferencias se guardan en el workspace local del programa.</p><dl class="admin-stats"><div><dt>Clientes</dt><dd>${state.workspace.clients.length}</dd></div><div><dt>Proyectos</dt><dd>${state.workspace.projects.length}</dd></div><div><dt>Tareas</dt><dd>${state.workspace.tasks.length}</dd></div><div><dt>Documentos</dt><dd>${state.workspace.documents.length}</dd></div></dl></div></section>
      <section class="card admin-card danger-zone"><div class="admin-icon" aria-hidden="true">${vectorIcon('alertas')}</div><div><h2>Restablecer programa</h2><p>Borra todos los datos operativos, documentos subidos, alertas, preferencias y copias de seguridad. Mantiene el código, la identidad visual, el catálogo maestro y el perfil propietario.</p><button type="button" class="button button-danger" data-action="reset-program">Restablecer programa</button></div></section>
    </div>
  `;
}

function showModal({ type, title, body, size = 'medium', onReady }) {
  const modalRoot = document.querySelector('#modal-root');
  const previousFocus = document.activeElement;
  state.modal = { type, previousFocus };
  modalRoot.innerHTML = `
    <div class="modal-backdrop" data-close-modal>
      <section class="modal modal-${size}" role="dialog" aria-modal="true" aria-labelledby="modal-title" data-modal-panel>
        <header class="modal-header"><h1 id="modal-title">${escapeHtml(title)}</h1><button type="button" class="icon-button" data-close-modal aria-label="Cerrar">×</button></header>
        <div class="modal-body">${body}</div>
      </section>
    </div>
  `;
  const panel = modalRoot.querySelector('[data-modal-panel]');
  modalRoot.querySelector('[data-close-modal]').addEventListener('mousedown', (event) => {
    if (event.target === event.currentTarget) event.preventDefault();
  });
  panel.addEventListener('keydown', trapFocus);
  if (typeof onReady === 'function') onReady(panel);
  requestAnimationFrame(() => {
    const preferred = panel.querySelector('[data-autofocus], input:not([type="hidden"]), select, textarea, button');
    preferred?.focus();
  });
}

function trapFocus(event) {
  if (event.key !== 'Tab') return;
  const panel = event.currentTarget;
  const focusable = [...panel.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((element) => !element.hidden && element.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function closeModal() {
  if (!state.modal) return;
  const previousFocus = state.modal.previousFocus;
  state.modal = null;
  state.routeModalHandled = null;
  document.querySelector('#modal-root').innerHTML = '';
  previousFocus?.focus?.();
  const route = routeInfo();
  if (route.params.has('ficha')) {
    route.params.delete('ficha');
    const query = route.params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }
}

function formError(panel, message = '') {
  const target = panel.querySelector('[data-form-error]');
  if (!target) return;
  target.textContent = message;
  target.hidden = !message;
  if (message) target.focus();
}

function setSubmitting(form, submitting) {
  form.querySelectorAll('button, input, select, textarea').forEach((element) => {
    if (element.dataset.keepEnabled === 'true') return;
    if (submitting) {
      element.dataset.wasDisabled = String(element.disabled);
      element.disabled = true;
    } else {
      element.disabled = element.dataset.wasDisabled === 'true';
      delete element.dataset.wasDisabled;
    }
  });
  form.setAttribute('aria-busy', String(submitting));
}

function showToast(message, type = 'success', options = {}) {
  const region = document.querySelector('#toast-root');
  if (!region) return;
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.innerHTML = `<div><strong>${escapeHtml(options.title || (type === 'error' ? 'No se ha podido completar' : 'Hecho'))}</strong><p>${escapeHtml(message)}</p></div>${options.action ? `<button type="button" class="button button-small button-secondary" data-action="${escapeHtml(options.action.name)}" data-id="${escapeHtml(options.action.id || '')}" data-kind="${escapeHtml(options.action.kind || '')}">${escapeHtml(options.action.label || 'Abrir')}</button>` : ''}<button type="button" class="toast-close" aria-label="Cerrar aviso">×</button>`;
  const duration = options.duration || 7000;
  let timeout = null;
  const pauseRemoval = () => {
    if (timeout !== null) {
      window.clearTimeout(timeout);
      timeout = null;
    }
  };
  const scheduleRemoval = () => {
    pauseRemoval();
    timeout = window.setTimeout(() => toast.remove(), duration);
  };
  toast.querySelector('.toast-close').addEventListener('click', () => {
    pauseRemoval();
    toast.remove();
  });
  region.append(toast);
  toast.addEventListener('mouseenter', pauseRemoval);
  toast.addEventListener('mouseleave', scheduleRemoval);
  toast.addEventListener('focusin', pauseRemoval);
  toast.addEventListener('focusout', scheduleRemoval);
  scheduleRemoval();
}

function showAlertToast(alert) {
  showToast(`${alert.name} · ${formatDate(alert.dueDate)} · ${daysLabel(alert.daysRemaining)}`, alert.daysRemaining < 0 ? 'error' : 'warning', {
    title: alert.kind === 'project' ? 'Proyecto próximo a vencer' : `Tarea de prioridad ${alert.priority.toLowerCase()}`,
    action: { name: 'alert-link', id: alert.id, kind: alert.kind, label: 'Abrir ficha' },
    duration: 10_000
  });
}

async function processAlerts({ showPopups = true } = {}) {
  const current = deriveDueAlerts(state.workspace);
  const decorated = decorateAlertsWithState(current, state.workspace.notificationStates);
  const unseen = decorated.filter((alert) => !alert.seenAt);
  state.alerts = decorated;
  if (unseen.length) {
    try {
      const response = await markNotificationsSeen(unseen.map((alert) => alert.key));
      state.workspace.notificationStates = response.notificationStates;
      state.alerts = decorateAlertsWithState(current, response.notificationStates);
      if (showPopups) unseen.forEach(showAlertToast);
    } catch (error) {
      showToast(error.message, 'error');
    }
  }
  renderNotificationPanel();
}

function renderNotificationPanel() {
  const panel = document.querySelector('#notifications-panel');
  const button = document.querySelector('[data-toggle-notifications]');
  const badge = document.querySelector('#notification-badge');
  if (!panel || !button || !badge) return;
  const unread = state.alerts.filter((alert) => !alert.readAt);
  badge.hidden = unread.length === 0;
  badge.textContent = unread.length > 99 ? '99+' : String(unread.length);
  button.setAttribute('aria-expanded', String(state.notificationsOpen));
  panel.hidden = !state.notificationsOpen;
  if (!state.notificationsOpen) return;
  panel.innerHTML = `
    <div class="notifications-header"><div><h2>Avisos</h2><p>${unread.length} sin leer</p></div>${unread.length ? '<button type="button" class="text-button" data-action="mark-all-alerts-read">Marcar todos como leídos</button>' : ''}</div>
    <div class="notifications-list">
      ${state.alerts.length ? state.alerts.map((alert) => `<article class="notification-item ${alert.readAt ? 'is-read' : 'is-unread'}">
        <a href="${escapeHtml(alert.href)}" data-action="alert-link" data-id="${escapeHtml(alert.id)}" data-kind="${escapeHtml(alert.kind)}">
          <span class="notification-kind" aria-hidden="true">${vectorIcon(alert.kind === 'project' ? 'proyectos' : 'tareas')}</span>
          <span><strong>${escapeHtml(alert.name)}</strong><small>${escapeHtml(alert.clientName || alert.projectName || '')}</small><em>${formatDate(alert.dueDate)} · ${escapeHtml(daysLabel(alert.daysRemaining))}</em></span>
        </a>
        <div class="notification-actions">
          ${alert.readAt ? '' : `<button type="button" class="icon-button" data-action="mark-alert-read" data-key="${escapeHtml(alert.key)}" aria-label="Marcar ${escapeHtml(alert.name)} como leído" title="Marcar como leído">✓</button>`}
          <button type="button" class="icon-button notification-dismiss" data-action="dismiss-alert" data-key="${escapeHtml(alert.key)}" aria-label="Descartar aviso ${escapeHtml(alert.name)}" title="Descartar aviso">×</button>
        </div>
      </article>`).join('') : '<p class="notification-empty">No hay avisos próximos. Los avisos se calculan al cambiar fechas y prioridades.</p>'}
    </div>
  `;
}

async function markAlertRead(key) {
  if (!key) return;
  try {
    const response = await markNotificationsRead([key]);
    state.workspace.notificationStates = response.notificationStates;
    state.alerts = decorateAlertsWithState(deriveDueAlerts(state.workspace), response.notificationStates);
    renderNotificationPanel();
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function dismissAlert(key) {
  if (!key) return;
  try {
    const response = await dismissNotification(key);
    state.workspace.notificationStates = response.notificationStates;
    state.alerts = decorateAlertsWithState(deriveDueAlerts(state.workspace), response.notificationStates);
    renderNotificationPanel();
    showToast('Aviso descartado. El registro original se conserva.');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function downloadQuotePdf(id, version = null) {
  if (!id) return;
  try {
    const { blob, filename } = await fetchQuotePdf(id, version);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`PDF descargado: ${filename}`);
  } catch (error) {
    showToast(error.message || 'No se pudo generar el PDF del presupuesto.', 'error');
  }
}

async function markAllAlertsRead() {
  const keys = state.alerts.filter((alert) => !alert.readAt).map((alert) => alert.key);
  if (!keys.length) return;
  try {
    const response = await markNotificationsRead(keys);
    state.workspace.notificationStates = response.notificationStates;
    state.alerts = decorateAlertsWithState(deriveDueAlerts(state.workspace), response.notificationStates);
    renderNotificationPanel();
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function openAlertTarget(kind, id) {
  const alert = state.alerts.find((entry) => entry.kind === kind && entry.id === id);
  if (alert && !alert.readAt) await markAlertRead(alert.key);
  state.notificationsOpen = false;
  if (kind === 'project') {
    navigate(`/proyectos?ficha=${encodeURIComponent(id)}`);
  } else {
    navigate(`/tareas?ficha=${encodeURIComponent(id)}`);
  }
}

function handleRouteModal(params) {
  const id = params.get('ficha');
  if (!id) {
    state.routeModalHandled = null;
    return;
  }
  const key = `${state.view}:${id}`;
  if (state.routeModalHandled === key) return;
  state.routeModalHandled = key;
  if (state.view === 'proyectos' && state.workspace.projects.some((project) => project.id === id)) openProjectDetail(id);
  if (state.view === 'tareas' && state.workspace.tasks.some((task) => task.id === id)) openTaskForm(id);
}

function openClientDetail(id) {
  const client = state.workspace.clients.find((entry) => entry.id === id);
  if (!client) return;
  const projects = state.workspace.projects.filter((project) => project.clientId === id);
  const tasks = state.workspace.tasks.filter((task) => task.clientId === id);
  const documents = state.workspace.documents.filter((document) => document.clientId === id);
  const quotes = state.workspace.quotes
    .filter((quote) => quote.clientId === id)
    .map((quote) => ({
      quote,
      version: currentQuoteVersion(quote)
    }))
    .sort((left, right) =>
      String(right.quote.createdAt || '').localeCompare(
        String(left.quote.createdAt || '')
      )
    );

  showModal({
    type: 'client-detail',
    title: client.name,
    size: 'large',
    body: `
      <div class="detail-actions"><button type="button" class="button button-primary" data-action="edit-client" data-id="${escapeHtml(id)}">Editar cliente</button></div>
      <div class="detail-grid">
        <section class="detail-section"><h2>Ficha</h2><dl class="detail-list">
          <div><dt>Tipo de negocio</dt><dd>${escapeHtml(client.type || 'Sin definir')}</dd></div>
          <div><dt>Localidad</dt><dd>${escapeHtml(clientLocalityLabel(client))}</dd></div>
          <div><dt>Estado</dt><dd>${statusBadge(client.status)}</dd></div>
          <div><dt>Contacto</dt><dd>${escapeHtml(client.contact || 'Sin definir')}</dd></div>
          <div><dt>Correo</dt><dd>${client.email ? `<a href="mailto:${escapeHtml(client.email)}">${escapeHtml(client.email)}</a>` : 'Sin definir'}</dd></div>
          <div><dt>Teléfono</dt><dd>${escapeHtml(client.phone || 'Sin definir')}</dd></div>
          <div><dt>Próximo paso</dt><dd>${escapeHtml(client.nextAction || 'Sin definir')} · ${formatDate(client.nextActionDate)}</dd></div>
        </dl></section>
        <section class="detail-section"><h2>Proyectos (${projects.length})</h2>${projects.length ? `<div class="compact-list">${projects.map((project) => `<button type="button" data-action="open-project" data-id="${escapeHtml(project.id)}"><span><strong>${escapeHtml(project.name)}</strong><small>${escapeHtml(project.service || '')}</small></span>${statusBadge(project.status)}</button>`).join('')}</div>` : '<p class="muted-copy">Sin proyectos.</p>'}</section>

        <section class="detail-section">
          <h2>Presupuestos (${quotes.length})</h2>
          ${quotes.length
            ? `<div class="compact-list">${quotes.map(({ quote, version }) => `
                <button
                  type="button"
                  data-action="open-quote"
                  data-id="${escapeHtml(quote.id)}"
                  aria-label="Abrir presupuesto ${escapeHtml(quote.number || '')}"
                >
                  <span>
                    <strong>${escapeHtml(quote.number || 'Sin número')}</strong>
                    <small>
                      v${Number(version?.version ?? quote.currentVersion) || 1}
                      · ${version ? formatMoney(version.totalCents) : 'Sin importe'}
                    </small>
                  </span>
                  ${quoteStatusBadge(version?.status || quote.status)}
                </button>
              `).join('')}</div>`
            : '<p class="muted-copy">Sin presupuestos.</p>'
          }
        </section>

        <section class="detail-section"><h2>Tareas (${tasks.length})</h2>${tasks.length ? `<div class="compact-list">${tasks.slice(0, 8).map((task) => `<button type="button" data-action="open-task" data-id="${escapeHtml(task.id)}"><span><strong>${escapeHtml(task.title)}</strong><small>${formatDate(task.dueDate)}</small></span>${priorityBadge(task.priority)}</button>`).join('')}</div>` : '<p class="muted-copy">Sin tareas.</p>'}</section>
        <section class="detail-section"><h2>Documentos (${documents.length})</h2>${documents.length ? `<ul class="plain-list">${documents.map((document) => `<li><a href="/api/documents/${encodeURIComponent(document.id)}" target="_blank" rel="noopener">${escapeHtml(document.name)}</a></li>`).join('')}</ul>` : '<p class="muted-copy">Sin documentos.</p>'}</section>
      </div>
    `
  });
}

function clientFormDefaults(client) {
  return client || {
    name: '', type: '', contact: '', email: '', phone: '', status: 'Seguimiento',
    nextAction: '', nextActionDate: '', localityId: null, localityName: null,
    provinceCode: null, province: null, city: ''
  };
}

function openClientForm(id = null) {
  const existing = id ? state.workspace.clients.find((client) => client.id === id) : null;
  const client = clientFormDefaults(existing);
  const legacyType = client.type && !BUSINESS_TYPES.includes(client.type) ? client.type : null;
  showModal({
    type: 'client-form',
    title: existing ? 'Editar cliente' : 'Nuevo cliente',
    size: 'large',
    body: `
      <form id="client-form" class="form-grid" novalidate>
        <p class="form-error" data-form-error tabindex="-1" hidden></p>
        <label class="field field-span-2"><span>Nombre del negocio *</span><input name="name" required maxlength="160" value="${escapeHtml(client.name)}" data-autofocus></label>
        <label class="field"><span>Tipo de negocio *</span><select name="type" required><option value="">Selecciona…</option>${BUSINESS_TYPES.map((type) => `<option value="${escapeHtml(type)}" ${client.type === type ? 'selected' : ''}>${escapeHtml(type)}</option>`).join('')}</select>${legacyType ? `<small class="field-warning">El valor anterior “${escapeHtml(legacyType)}” debe sustituirse por una de las cuatro categorías oficiales.</small>` : ''}</label>
        <label class="field"><span>Estado</span><select name="status">${CLIENT_STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${client.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}</select></label>
        <div class="field field-span-2 locality-field">
          <label for="client-locality-search">Localidad</label>
          <div class="combobox-wrap">
            <input id="client-locality-search" type="search" role="combobox" aria-autocomplete="list" aria-controls="locality-results" aria-expanded="false" autocomplete="off" placeholder="Escribe al menos dos letras…" value="${escapeHtml(client.localityName ? `${client.localityName}${client.province ? ` — ${client.province}` : ''}` : client.city || '')}">
            <button type="button" class="combobox-clear" data-clear-locality aria-label="Borrar localidad">×</button>
            <div id="locality-results" class="combobox-results" role="listbox" hidden></div>
          </div>
          <p class="field-help" data-locality-help>Fuente: relación oficial de municipios del INE. Se guarda el código estable de cinco dígitos y la provincia.</p>
          ${client.localityName && !client.localityId ? '<p class="field-warning">La localidad anterior no tiene código INE. Búscala y selecciónala de nuevo antes de guardar, o borra el campo.</p>' : ''}
        </div>
        <label class="field"><span>Persona de contacto</span><input name="contact" maxlength="160" value="${escapeHtml(client.contact)}"></label>
        <label class="field"><span>Correo</span><input name="email" type="email" maxlength="254" value="${escapeHtml(client.email)}"></label>
        <label class="field"><span>Teléfono</span><input name="phone" inputmode="tel" maxlength="40" value="${escapeHtml(client.phone)}"></label>
        <label class="field"><span>Próximo paso</span><input name="nextAction" maxlength="240" value="${escapeHtml(client.nextAction)}"></label>
        <label class="field"><span>Fecha del próximo paso</span><input name="nextActionDate" type="date" value="${escapeHtml(client.nextActionDate || '')}"></label>
        <div class="form-actions field-span-2"><button type="button" class="button button-secondary" data-close-modal>Cancelar</button><button type="submit" class="button button-primary">${existing ? 'Guardar cambios' : 'Crear cliente'}</button></div>
      </form>
    `,
    onReady(panel) {
      const locality = setupLocalityCombobox(panel, client);
      const form = panel.querySelector('#client-form');
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        formError(panel);
        if (!form.reportValidity()) return;
        let selection;
        try {
          selection = locality.getValue();
        } catch (error) {
          formError(panel, error.message);
          return;
        }
        const values = Object.fromEntries(new FormData(form).entries());
        const payload = {
          ...(existing ? { id: existing.id } : {}),
          name: values.name,
          type: values.type,
          contact: values.contact,
          email: values.email,
          phone: values.phone,
          status: values.status,
          nextAction: values.nextAction,
          nextActionDate: values.nextActionDate,
          localityId: selection?.id || null,
          localityName: selection?.name || null,
          provinceCode: selection?.provinceCode || null,
          province: selection?.province || null
        };
        setSubmitting(form, true);
        try {
          if (existing) await updateClient(payload);
          else await createClient(payload);
          await refreshWorkspace();
          closeModal();
          showToast(existing ? 'Cliente actualizado.' : 'Cliente creado.');
        } catch (error) {
          setSubmitting(form, false);
          formError(panel, error.message);
        }
      });
    }
  });
}

function setupLocalityCombobox(panel, initialClient) {
  const input = panel.querySelector('#client-locality-search');
  const list = panel.querySelector('#locality-results');
  const help = panel.querySelector('[data-locality-help]');
  let selected = initialClient.localityId ? {
    id: initialClient.localityId,
    name: initialClient.localityName || initialClient.city,
    provinceCode: initialClient.provinceCode,
    province: initialClient.province,
    displayName: `${initialClient.localityName || initialClient.city} — ${initialClient.province || ''}`.replace(/ — $/, '')
  } : null;
  let results = [];
  let activeIndex = -1;
  let timer = null;
  let requestNumber = 0;

  function closeList() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    activeIndex = -1;
  }

  function choose(entry) {
    selected = entry;
    input.value = entry.displayName || `${entry.name} — ${entry.province}`;
    help.textContent = `Seleccionada: ${entry.name} · ${entry.province} · código INE ${entry.id}.`;
    closeList();
  }

  function drawResults() {
    if (!results.length) {
      list.innerHTML = '<p class="combobox-message">No hay coincidencias.</p>';
    } else {
      list.innerHTML = results.map((entry, index) => `<button type="button" role="option" id="locality-option-${index}" aria-selected="${index === activeIndex}" data-locality-index="${index}"><strong>${escapeHtml(entry.name)}</strong><small>${escapeHtml(entry.province)} · INE ${escapeHtml(entry.id)}</small></button>`).join('');
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (activeIndex >= 0) input.setAttribute('aria-activedescendant', `locality-option-${activeIndex}`);
  }

  async function runSearch(query) {
    const number = ++requestNumber;
    help.textContent = 'Consultando la relación oficial del INE…';
    try {
      const response = await searchMunicipalities(query);
      if (number !== requestNumber) return;
      results = response.results || [];
      activeIndex = results.length ? 0 : -1;
      help.textContent = results.length
        ? `${results.length} resultados. Selecciona una localidad para guardar su código y provincia.`
        : 'No se encontraron localidades con ese texto.';
      drawResults();
    } catch (error) {
      if (number !== requestNumber) return;
      results = [];
      closeList();
      help.textContent = error.message;
      help.classList.add('field-error-text');
    }
  }

  input.addEventListener('input', () => {
    help.classList.remove('field-error-text');
    const expected = selected?.displayName || (selected ? `${selected.name} — ${selected.province}` : '');
    if (input.value !== expected) selected = null;
    window.clearTimeout(timer);
    const query = input.value.trim();
    if (query.length < 2) {
      results = [];
      closeList();
      help.textContent = query ? 'Escribe al menos dos letras.' : 'Fuente: relación oficial de municipios del INE. El campo puede dejarse vacío.';
      return;
    }
    timer = window.setTimeout(() => runSearch(query), 250);
  });
  input.addEventListener('keydown', (event) => {
    if (list.hidden || !results.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      activeIndex = (activeIndex + 1) % results.length;
      drawResults();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      activeIndex = (activeIndex - 1 + results.length) % results.length;
      drawResults();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (activeIndex >= 0) choose(results[activeIndex]);
    } else if (event.key === 'Escape') {
      closeList();
    }
  });
  list.addEventListener('click', (event) => {
    const button = event.target.closest('[data-locality-index]');
    if (button) choose(results[Number(button.dataset.localityIndex)]);
  });
  panel.querySelector('[data-clear-locality]').addEventListener('click', () => {
    selected = null;
    input.value = '';
    help.textContent = 'Localidad borrada. Puedes dejar el campo vacío o buscar otra.';
    closeList();
    input.focus();
  });
  document.addEventListener('click', (event) => {
    if (!panel.contains(event.target)) closeList();
  }, { once: true });

  return {
    getValue() {
      if (!input.value.trim()) return null;
      if (!selected) throw new Error('Selecciona una localidad de la lista oficial o borra el texto del campo.');
      return selected;
    }
  };
}

function openProjectDetail(id) {
  const project = state.workspace.projects.find((entry) => entry.id === id);
  if (!project) return;
  const lines = projectLines(id);
  const tasks = state.workspace.tasks.filter((task) => task.projectId === id);
  const documents = state.workspace.documents.filter((document) => document.projectId === id);
  showModal({
    type: 'project-detail',
    title: project.name,
    size: 'large',
    body: `
      <div class="detail-actions"><button type="button" class="button button-secondary" data-action="open-client" data-id="${escapeHtml(project.clientId)}">Ver cliente</button><button type="button" class="button button-primary" data-action="edit-project" data-id="${escapeHtml(project.id)}">Editar proyecto</button></div>
      <div class="detail-grid">
        <section class="detail-section"><h2>Proyecto</h2><dl class="detail-list">
          <div><dt>Cliente</dt><dd>${escapeHtml(clientName(project.clientId))}</dd></div>
          <div><dt>Estado</dt><dd>${statusBadge(project.status)}</dd></div>
          <div><dt>Progreso</dt><dd>${Number(project.progress) || 0}%</dd></div>
          <div><dt>Entrega</dt><dd>${formatDate(project.dueDate)}</dd></div>
          <div><dt>Presupuesto contratado</dt><dd><strong>${formatMoney(project.budgetCents)}</strong></dd></div>
        </dl></section>
        <section class="detail-section detail-section-wide"><h2>Servicios y presupuesto</h2>
          ${lines.length ? `<div class="budget-detail-table"><div class="budget-detail-head"><span>Concepto</span><span>Precio base</span><span>Precio acordado</span></div>${lines.map((line) => `<div><span><strong>${escapeHtml(line.name)}</strong>${line.description ? `<small>${escapeHtml(line.description)}</small>` : ''}${line.billingPeriod ? `<em>Por ${escapeHtml(line.billingPeriod)}</em>` : ''}</span><span>${line.basePriceCents === null ? 'A presupuestar' : formatMoney(line.basePriceCents)}</span><span><strong>${formatMoney(line.agreedPriceCents)}</strong></span></div>`).join('')}<div class="budget-detail-total"><span>Total contratado</span><strong>${formatMoney(project.budgetCents)}</strong></div></div>` : `<p class="field-warning">Proyecto anterior sin desglose. Al editarlo se creará una línea histórica con el importe actual.</p>`}
        </section>
        <section class="detail-section"><h2>Tareas (${tasks.length})</h2>${tasks.length ? `<div class="compact-list">${tasks.map((task) => `<button type="button" data-action="open-task" data-id="${escapeHtml(task.id)}"><span><strong>${escapeHtml(task.title)}</strong><small>${formatDate(task.dueDate)}</small></span>${priorityBadge(task.priority)}</button>`).join('')}</div>` : '<p class="muted-copy">Sin tareas.</p>'}</section>
        <section class="detail-section"><h2>Documentos (${documents.length})</h2>${documents.length ? `<ul class="plain-list">${documents.map((document) => `<li><a href="/api/documents/${encodeURIComponent(document.id)}" target="_blank" rel="noopener">${escapeHtml(document.name)}</a></li>`).join('')}</ul>` : '<p class="muted-copy">Sin documentos.</p>'}</section>
      </div>
    `
  });
}

function budgetLinesForEditing(project) {
  const current = project ? projectLines(project.id) : [];
  if (current.length) return current.map((line) => ({ ...line }));
  if (project?.service) {
    return [{
      id: null,
      catalogItemId: null,
      lineType: 'legado',
      name: project.service,
      description: 'Servicio de un proyecto anterior, conservado para compatibilidad.',
      basePriceCents: Number(project.budgetCents) || 0,
      agreedPriceCents: Number(project.budgetCents) || 0,
      billingPeriod: null
    }];
  }
  return [];
}

async function openQuoteForm(id = null) {
  if (!state.workspace.clients.length) {
    showToast('Crea primero un cliente para poder generar un presupuesto.', 'warning', { title: 'Falta un cliente' });
    openClientForm();
    return;
  }

  let editingQuote = null;
  let editingVersion = null;
  let lines = [];

  if (id) {
    try {
      const detail = await getQuoteDetail(id);
      editingQuote = detail.quote;

      const versions = Array.isArray(detail.versions) ? detail.versions : [];
      const currentEntry = versions.find(
        (entry) =>
          Number(entry.quoteVersion?.version) ===
          Number(editingQuote.currentVersion)
      );

      editingVersion = currentEntry?.quoteVersion || null;

      if (!editingVersion || editingVersion.status !== 'draft') {
        showToast('Solo los presupuestos en borrador pueden editarse.', 'warning');
        return;
      }

      lines = (currentEntry.quoteLines || [])
        .slice()
        .sort(
          (left, right) =>
            Number(left.sortOrder || 0) - Number(right.sortOrder || 0)
        )
        .map((line) => ({
          catalogItemId: line.catalogItemId || null,
          lineType: line.lineType,
          name: line.name,
          description: line.description || '',
          quantity: Math.max(1, Math.round(Number(line.quantity) || 1)),
          baseUnitPriceCents:
            line.baseUnitPriceCents === null ||
            line.baseUnitPriceCents === undefined
              ? null
              : Number(line.baseUnitPriceCents),
          agreedUnitPriceCents: Number(line.agreedUnitPriceCents) || 0,
          billingPeriod: line.billingPeriod || null
        }));
    } catch (error) {
      showToast(error.message, 'error');
      return;
    }
  }

  const draftVatRate =
    editingVersion && Number.isFinite(Number(editingVersion.vatRate))
      ? Number(editingVersion.vatRate)
      : 21;

  const draftWithholdingRate =
    editingVersion && Number.isFinite(Number(editingVersion.withholdingRate))
      ? Number(editingVersion.withholdingRate)
      : 15;

  const draftWithholdingMode =
    draftWithholdingRate === 7
      ? '7'
      : draftWithholdingRate === 15
        ? '15'
        : 'custom';

  const catalogById = new Map(state.catalog.items.map((entry) => [entry.id, entry]));

  showModal({
    type: 'quote-form',
    title: editingQuote ? `Editar ${editingQuote.number}` : 'Nuevo presupuesto',
    size: 'wide',
    body: `
      <form id="quote-form" class="form-grid project-form" novalidate>
        <p class="form-error" data-form-error tabindex="-1" hidden></p>

        <label class="field">
          <span>Cliente *</span>
          <select name="clientId" required data-autofocus>
            <option value="">Selecciona…</option>
            ${state.workspace.clients
              .slice()
              .sort((left, right) => left.name.localeCompare(right.name, 'es'))
              .map((client) => `<option value="${escapeHtml(client.id)}" ${editingQuote?.clientId === client.id ? 'selected' : ''}>${escapeHtml(client.name)}</option>`)
              .join('')}
          </select>
        </label>

        <label class="field">
          <span>Válido hasta</span>
          <input name="validUntil" type="date" value="${escapeHtml(editingVersion?.validUntil || '')}">
        </label>

        <section class="budget-editor field-span-2" aria-labelledby="quote-lines-title">
          <div class="budget-editor-header">
            <div>
              <h2 id="quote-lines-title">Servicios y conceptos</h2>
              <p>Los precios del catálogo son importes base sin impuestos. Puedes modificar el precio acordado antes de guardar.</p>
            </div>
            <div class="budget-total">
              <span>Total presupuesto</span>
              <strong id="quote-total">${formatMoney(0)}</strong>
              <small id="quote-total-detail">Base ${formatMoney(0)}</small>
            </div>
          </div>

          <div class="budget-layout">
            <div class="catalog-picker">
              <label class="field">
                <span>Buscar en el catálogo</span>
                <input id="quote-catalog-search" type="search" placeholder="Pack, servicio o extra…" autocomplete="off">
              </label>
              <div id="quote-catalog-results" class="catalog-results"></div>
            </div>

            <div class="selected-lines-panel">
              <h3>Desglose seleccionado</h3>
              <div id="quote-lines"></div>

              <div class="custom-line-card">
                <h3>Otro</h3>
                <p>Añade un concepto que no figure en el catálogo.</p>
                <div class="custom-line-grid">
                  <label class="field">
                    <span>Nombre</span>
                    <input id="quote-custom-name" maxlength="180">
                  </label>
                  <label class="field">
                    <span>Precio acordado (€)</span>
                    <input id="quote-custom-price" type="number" min="0.01" step="0.01" inputmode="decimal">
                  </label>
                  <label class="field custom-description">
                    <span>Descripción opcional</span>
                    <input id="quote-custom-description" maxlength="400">
                  </label>
                  <button type="button" class="button button-secondary" data-add-quote-custom>Añadir Otro</button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <label class="field">
          <span>IVA</span>
          <label>
            <input type="checkbox" name="vatEnabled" ${editingVersion?.vatEnabled ? 'checked' : ''}>
            Aplicar IVA
          </label>
        </label>

        <label class="field">
          <span>Tipo de IVA (%)</span>
          <input name="vatRate" type="number" min="0" max="100" step="0.01" value="${draftVatRate}">
        </label>

        <label class="field">
          <span>IRPF</span>
          <label>
            <input type="checkbox" name="withholdingEnabled" ${editingVersion?.withholdingEnabled ? 'checked' : ''}>
            Aplicar retención
          </label>
        </label>

        <label class="field">
          <span>Tipo de IRPF</span>
          <select name="withholdingMode">
            <option value="15" ${draftWithholdingMode === '15' ? 'selected' : ''}>15 %</option>
            <option value="7" ${draftWithholdingMode === '7' ? 'selected' : ''}>7 %</option>
            <option value="custom" ${draftWithholdingMode === 'custom' ? 'selected' : ''}>Personalizado</option>
          </select>
        </label>

        <label class="field" id="quote-custom-withholding-field" hidden>
          <span>IRPF personalizado (%)</span>
          <input name="withholdingCustom" type="number" min="0" max="100" step="0.01" value="${draftWithholdingRate}">
        </label>

        <label class="field field-span-2">
          <span>Observaciones</span>
          <textarea name="notes" rows="3" maxlength="2000" placeholder="Información adicional para el cliente…">${escapeHtml(editingVersion?.notes || '')}</textarea>
        </label>

        <label class="field field-span-2">
          <span>Condiciones de pago</span>
          <textarea name="paymentTerms" rows="3" maxlength="1200" placeholder="Ej.: 50 % al aceptar y 50 % a la entrega.">${escapeHtml(editingVersion?.paymentTerms || '')}</textarea>
        </label>

        <label class="field field-span-2">
          <span>Método de pago</span>
          <input name="paymentMethod" maxlength="300" placeholder="Ej.: Transferencia bancaria" value="${escapeHtml(editingVersion?.paymentMethod || '')}">
        </label>

        <div class="form-actions field-span-2">
          <button type="button" class="button button-secondary" data-close-modal>Cancelar</button>
          <button type="submit" class="button button-primary">${editingQuote ? 'Guardar cambios' : 'Guardar borrador'}</button>
        </div>
      </form>
    `,
    onReady(panel) {
      const form = panel.querySelector('#quote-form');
      const catalogResults = panel.querySelector('#quote-catalog-results');
      const quoteLines = panel.querySelector('#quote-lines');
      const catalogSearch = panel.querySelector('#quote-catalog-search');
      const totalOutput = panel.querySelector('#quote-total');
      const detailOutput = panel.querySelector('#quote-total-detail');

      const vatEnabledInput = form.elements.vatEnabled;
      const vatRateInput = form.elements.vatRate;
      const withholdingEnabledInput = form.elements.withholdingEnabled;
      const withholdingModeInput = form.elements.withholdingMode;
      const withholdingCustomInput = form.elements.withholdingCustom;
      const customWithholdingField = panel.querySelector('#quote-custom-withholding-field');

      const selectedCatalogIds = () => new Set(
        lines.map((line) => line.catalogItemId).filter(Boolean)
      );

      const withholdingRate = () => {
        if (withholdingModeInput.value === 'custom') {
          return Math.max(0, Number(withholdingCustomInput.value) || 0);
        }
        return Math.max(0, Number(withholdingModeInput.value) || 0);
      };

      const baseTotal = () => lines.reduce(
        (sum, line) =>
          sum +
          Math.max(1, Math.round(Number(line.quantity) || 1)) *
          Math.max(0, Math.round(Number(line.agreedUnitPriceCents) || 0)),
        0
      );

      function updateTotals() {
        const base = baseTotal();
        const vatRate = Math.max(0, Number(vatRateInput.value) || 0);
        const retentionRate = withholdingRate();

        const vat = vatEnabledInput.checked
          ? Math.round(base * vatRate / 100)
          : 0;

        const withholding = withholdingEnabledInput.checked
          ? Math.round(base * retentionRate / 100)
          : 0;

        const total = base + vat - withholding;

        totalOutput.textContent = formatMoney(total);

        const details = [`Base ${formatMoney(base)}`];
        if (vatEnabledInput.checked) details.push(`IVA ${vatRate}%: ${formatMoney(vat)}`);
        if (withholdingEnabledInput.checked) details.push(`IRPF ${retentionRate}%: -${formatMoney(withholding)}`);

        detailOutput.textContent = details.join(' · ');
      }

      function renderCatalog() {
        const needle = normalizeSearch(catalogSearch.value);
        const selected = selectedCatalogIds();

        catalogResults.innerHTML = state.catalog.categories.map((category) => {
          const items = state.catalog.items.filter(
            (entry) =>
              entry.categoryId === category.id &&
              (!needle || normalizeSearch(`${entry.name} ${entry.description} ${entry.priceLabel}`).includes(needle))
          );

          if (!items.length) return '';

          return `
            <section class="catalog-group">
              <h3>${escapeHtml(category.label)}</h3>
              ${items.map((entry) => `
                <article class="catalog-item">
                  <div>
                    <strong>${escapeHtml(entry.name)}</strong>
                    <small>${escapeHtml(entry.description)}</small>
                    <em>${escapeHtml(entry.priceLabel)}</em>
                  </div>
                  <button
                    type="button"
                    class="button button-small ${selected.has(entry.id) ? 'button-muted' : 'button-secondary'}"
                    data-add-quote-catalog="${escapeHtml(entry.id)}"
                    ${selected.has(entry.id) ? 'disabled' : ''}
                  >
                    ${selected.has(entry.id) ? 'Añadido' : 'Añadir'}
                  </button>
                </article>
              `).join('')}
            </section>
          `;
        }).join('') || '<p class="muted-copy">No hay coincidencias en el catálogo.</p>';
      }

      function renderLines() {
        if (!lines.length) {
          quoteLines.innerHTML = '<div class="empty-lines">Aún no hay líneas. Añade al menos una antes de guardar.</div>';
          updateTotals();
          renderCatalog();
          return;
        }

        quoteLines.innerHTML = lines.map((line, index) => {
          const catalogItem = line.catalogItemId ? catalogById.get(line.catalogItemId) : null;

          const reference = line.baseUnitPriceCents === null || line.baseUnitPriceCents === undefined
            ? 'A presupuestar'
            : `${formatMoney(line.baseUnitPriceCents)}${
                catalogItem?.pricingMode === 'from'
                  ? ' · desde'
                  : catalogItem?.pricingMode === 'range'
                    ? ` · ${catalogItem.priceLabel}`
                    : ''
              }`;

          const quantity = Math.max(1, Math.round(Number(line.quantity) || 1));
          const unitPrice = Math.max(0, Math.round(Number(line.agreedUnitPriceCents) || 0));
          const lineTotal = quantity * unitPrice;

          return `
            <article class="budget-line" data-line-index="${index}">
              <div class="budget-line-copy">
                <strong>${escapeHtml(line.name)}</strong>
                <small>${escapeHtml(line.description || '')}</small>
                <span class="line-meta">
                  ${escapeHtml(line.lineType)}
                  ${line.billingPeriod ? ` · por ${escapeHtml(line.billingPeriod)}` : ''}
                </span>
              </div>

              <div class="budget-reference">
                <span>Precio base</span>
                <strong>${escapeHtml(reference)}</strong>
              </div>

              <label class="field compact-field">
                <span>Cantidad</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value="${quantity}"
                  data-quote-line-quantity="${index}"
                  aria-label="Cantidad de ${escapeHtml(line.name)}"
                >
              </label>

              <label class="field compact-field">
                <span>Precio unitario (€)</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value="${(unitPrice / 100).toFixed(2)}"
                  data-quote-line-price="${index}"
                  aria-label="Precio acordado de ${escapeHtml(line.name)}"
                >
              </label>

              <div class="budget-reference">
                <span>Total línea</span>
                <strong data-quote-line-total="${index}">${formatMoney(lineTotal)}</strong>
              </div>

              <button
                type="button"
                class="icon-button danger-icon"
                data-remove-quote-line="${index}"
                aria-label="Eliminar ${escapeHtml(line.name)}"
              >×</button>
            </article>
          `;
        }).join('');

        updateTotals();
        renderCatalog();
      }

      catalogSearch.addEventListener('input', renderCatalog);

      catalogResults.addEventListener('click', (event) => {
        const button = event.target.closest('[data-add-quote-catalog]');
        if (!button) return;

        const entry = catalogById.get(button.dataset.addQuoteCatalog);
        if (!entry || selectedCatalogIds().has(entry.id)) return;

        lines.push({
          catalogItemId: entry.id,
          lineType: entry.type,
          name: entry.name,
          description: entry.description,
          quantity: 1,
          baseUnitPriceCents: entry.basePriceCents,
          agreedUnitPriceCents: entry.basePriceCents ?? 0,
          billingPeriod: entry.billingPeriod
        });

        renderLines();
      });

      quoteLines.addEventListener('input', (event) => {
        const quantityInput = event.target.closest('[data-quote-line-quantity]');
        const priceInput = event.target.closest('[data-quote-line-price]');

        if (quantityInput) {
          const index = Number(quantityInput.dataset.quoteLineQuantity);
          lines[index].quantity = Math.max(1, Math.round(Number(quantityInput.value) || 1));
        }

        if (priceInput) {
          const index = Number(priceInput.dataset.quoteLinePrice);
          lines[index].agreedUnitPriceCents = Math.max(
            0,
            Math.round((Number(priceInput.value) || 0) * 100)
          );
        }

        const input = quantityInput || priceInput;
        if (!input) return;

        const index = Number(
          quantityInput
            ? quantityInput.dataset.quoteLineQuantity
            : priceInput.dataset.quoteLinePrice
        );

        const line = lines[index];
        const lineTotal =
          Math.max(1, Math.round(Number(line.quantity) || 1)) *
          Math.max(0, Math.round(Number(line.agreedUnitPriceCents) || 0));

        const lineTotalOutput = quoteLines.querySelector(`[data-quote-line-total="${index}"]`);
        if (lineTotalOutput) lineTotalOutput.textContent = formatMoney(lineTotal);

        updateTotals();
      });

      quoteLines.addEventListener('click', (event) => {
        const button = event.target.closest('[data-remove-quote-line]');
        if (!button) return;

        lines.splice(Number(button.dataset.removeQuoteLine), 1);
        renderLines();
      });

      panel.querySelector('[data-add-quote-custom]').addEventListener('click', () => {
        const nameInput = panel.querySelector('#quote-custom-name');
        const descriptionInput = panel.querySelector('#quote-custom-description');
        const priceInput = panel.querySelector('#quote-custom-price');

        const name = nameInput.value.trim();
        const price = Number(priceInput.value);

        if (!name || !Number.isFinite(price) || price <= 0) {
          formError(panel, 'Para añadir Otro, indica un nombre y un precio acordado superior a 0 €.');
          return;
        }

        formError(panel);

        lines.push({
          catalogItemId: null,
          lineType: 'otro',
          name,
          description: descriptionInput.value.trim(),
          quantity: 1,
          baseUnitPriceCents: null,
          agreedUnitPriceCents: Math.round(price * 100),
          billingPeriod: null
        });

        nameInput.value = '';
        descriptionInput.value = '';
        priceInput.value = '';

        renderLines();
      });

      function updateWithholdingField() {
        customWithholdingField.hidden = withholdingModeInput.value !== 'custom';
        updateTotals();
      }

      vatEnabledInput.addEventListener('change', updateTotals);
      vatRateInput.addEventListener('input', updateTotals);
      withholdingEnabledInput.addEventListener('change', updateTotals);
      withholdingModeInput.addEventListener('change', updateWithholdingField);
      withholdingCustomInput.addEventListener('input', updateTotals);

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        formError(panel);

        if (!form.reportValidity()) return;

        if (!lines.length) {
          formError(panel, 'Añade al menos una línea al presupuesto.');
          return;
        }

        const invalid = lines.find((line) => {
          const catalogItem = line.catalogItemId
            ? catalogById.get(line.catalogItemId)
            : null;

          const quantity = Number(line.quantity);
          const agreedPrice = Number(line.agreedUnitPriceCents);

          return (
            !Number.isFinite(quantity) ||
            quantity < 1 ||
            !Number.isFinite(agreedPrice) ||
            agreedPrice < 0 ||
            (
              (!line.catalogItemId || catalogItem?.pricingMode === 'quote') &&
              agreedPrice <= 0
            )
          );
        });

        if (invalid) {
          formError(panel, `Revisa cantidad y precio acordado de “${invalid.name}”.`);
          return;
        }

        const values = Object.fromEntries(new FormData(form).entries());

        const payload = {
          ...(editingQuote ? { id: editingQuote.id } : {}),
          clientId: values.clientId,
          validUntil: values.validUntil || null,

          vatEnabled: vatEnabledInput.checked,
          vatRate: Math.max(0, Number(vatRateInput.value) || 0),

          withholdingEnabled: withholdingEnabledInput.checked,
          withholdingRate: withholdingRate(),

          notes: values.notes || '',
          paymentTerms: values.paymentTerms || '',
          paymentMethod: values.paymentMethod || '',

          lines: lines.map((line, index) => ({
            catalogItemId: line.catalogItemId,
            lineType: line.lineType,
            name: line.name,
            description: line.description,
            quantity: Math.max(1, Math.round(Number(line.quantity) || 1)),
            baseUnitPriceCents:
              line.baseUnitPriceCents === null || line.baseUnitPriceCents === undefined
                ? null
                : Math.max(0, Math.round(Number(line.baseUnitPriceCents) || 0)),
            agreedUnitPriceCents: Math.max(
              0,
              Math.round(Number(line.agreedUnitPriceCents) || 0)
            ),
            billingPeriod: line.billingPeriod,
            sortOrder: index
          }))
        };

        setSubmitting(form, true);

        try {
          const saved = editingQuote
            ? await updateQuote(payload)
            : await createQuote(payload);

          await refreshWorkspace();
          closeModal();

          if (editingQuote) {
            showToast(`Presupuesto ${editingQuote.number} actualizado.`, 'success', {
              action: { name: 'download-quote-pdf', id: editingQuote.id, label: 'Descargar PDF' }
            });
            await openQuoteDetail(editingQuote.id);
          } else {
            const createdId = saved?.quote?.id;
            showToast(
              saved?.quote?.number
                ? `Presupuesto ${saved.quote.number} creado como borrador.`
                : 'Presupuesto creado como borrador.',
              'success',
              createdId ? { action: { name: 'download-quote-pdf', id: createdId, label: 'Descargar PDF' } } : {}
            );
          }
        } catch (error) {
          setSubmitting(form, false);
          formError(panel, error.message);
        }
      });

      updateWithholdingField();
      renderLines();
    }
  });
}

function openProjectFromQuoteForm(quote, version, quoteLines) {
  const client = state.workspace.clients.find((entry) => entry.id === quote.clientId);

  if (!client) {
    showToast('No se encontró el cliente asociado al presupuesto.', 'error');
    return;
  }

  const lines = Array.isArray(quoteLines) ? quoteLines : [];

  if (!lines.length) {
    showToast('La versión aceptada no contiene líneas para crear el proyecto.', 'error');
    return;
  }

  const acceptedBase = lines.reduce((sum, line) => {
    const quantity = Math.max(1, Number(line.quantity) || 1);
    const unitPrice = Number(line.agreedUnitPriceCents) || 0;
    const lineTotal = Number.isFinite(Number(line.lineTotalCents))
      ? Number(line.lineTotalCents)
      : quantity * unitPrice;

    return sum + lineTotal;
  }, 0);

  const defaultName = `${client.name} · ${quote.number || 'Proyecto'}`;

  showModal({
    type: 'project-from-quote-form',
    title: 'Crear proyecto desde presupuesto',
    size: 'wide',
    body: `
      <form id="project-from-quote-form" class="form-grid project-form" novalidate>
        <p class="form-error" data-form-error tabindex="-1" hidden></p>

        <section class="detail-section field-span-2">
          <h2>Presupuesto de origen</h2>
          <p>
            <strong>${escapeHtml(quote.number || 'Sin número')} · v${Number(version.version) || 1}</strong>
          </p>
          <p class="muted-copy">
            Los servicios e importes se copiarán de la versión aceptada.
            IVA e IRPF no forman parte del presupuesto operativo del proyecto.
          </p>
        </section>

        <label class="field">
          <span>Cliente</span>
          <input value="${escapeHtml(client.name)}" readonly>
        </label>

        <label class="field">
          <span>Nombre del proyecto *</span>
          <input
            name="name"
            required
            maxlength="180"
            value="${escapeHtml(defaultName)}"
            data-autofocus
          >
        </label>

        <label class="field">
          <span>Estado</span>
          <select name="status">
            ${PROJECT_STATUSES.map((status) => `
              <option
                value="${escapeHtml(status)}"
                ${status === 'Planificado' ? 'selected' : ''}
              >
                ${escapeHtml(status)}
              </option>
            `).join('')}
          </select>
        </label>

        <label class="field">
          <span>Fecha de entrega</span>
          <input name="dueDate" type="date">
        </label>

        <section class="detail-section field-span-2">
          <div class="card-header">
            <div>
              <h2>Servicios aceptados</h2>
              <p>Desglose que se copiará al proyecto.</p>
            </div>
            <div class="budget-total">
              <span>Presupuesto del proyecto</span>
              <strong>${formatMoney(acceptedBase)}</strong>
            </div>
          </div>

          <div class="table-scroll">
            <table class="data-table responsive-table">
              <thead>
                <tr>
                  <th>Concepto</th>
                  <th>Cantidad</th>
                  <th>Precio unitario</th>
                  <th>Importe</th>
                </tr>
              </thead>
              <tbody>
                ${lines.map((line) => {
                  const quantity = Math.max(1, Number(line.quantity) || 1);
                  const unitPrice = Number(line.agreedUnitPriceCents) || 0;
                  const lineTotal = Number.isFinite(Number(line.lineTotalCents))
                    ? Number(line.lineTotalCents)
                    : quantity * unitPrice;

                  return `
                    <tr>
                      <td data-label="Concepto">
                        <strong>${escapeHtml(line.name || 'Sin nombre')}</strong>
                        ${line.description
                          ? `<small>${escapeHtml(line.description)}</small>`
                          : ''}
                      </td>
                      <td data-label="Cantidad">${quantity}</td>
                      <td data-label="Precio unitario">${formatMoney(unitPrice)}</td>
                      <td data-label="Importe">
                        <strong>${formatMoney(lineTotal)}</strong>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </section>

        <div class="form-actions field-span-2">
          <button type="button" class="button button-secondary" data-close-modal>
            Cancelar
          </button>
          <button type="submit" class="button button-primary">
            Crear proyecto
          </button>
        </div>
      </form>
    `,
    onReady(panel) {
      const form = panel.querySelector('#project-from-quote-form');
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        formError(panel);

        if (!form.reportValidity()) return;

        const values = Object.fromEntries(new FormData(form).entries());

        setSubmitting(form, true);

        try {
          const result = await createProjectFromQuote(quote.id, {
            name: values.name,
            status: values.status,
            dueDate: values.dueDate || null
          });

          await refreshWorkspace();
          closeModal();

          showToast(
            result?.project?.name
              ? `Proyecto “${result.project.name}” creado desde ${quote.number}.`
              : 'Proyecto creado desde el presupuesto aceptado.'
          );

          if (result?.project?.id) {
            openProjectDetail(result.project.id);
          }
        } catch (error) {
          setSubmitting(form, false);
          formError(panel, error.message);
        }
      });
    }
  });
}

function openProjectForm(id = null) {
  const existing = id ? state.workspace.projects.find((project) => project.id === id) : null;
  if (!existing && !state.workspace.clients.length) {
    showToast('Crea primero un cliente para poder asociar el proyecto.', 'warning', { title: 'Falta un cliente' });
    openClientForm();
    return;
  }
  const project = existing || { name: '', clientId: '', status: 'Planificado', progress: 0, dueDate: '' };
  const clientLock = projectClientLockState(state.workspace, existing);
  let lines = budgetLinesForEditing(existing);
  const catalogById = new Map(state.catalog.items.map((entry) => [entry.id, entry]));

  showModal({
    type: 'project-form',
    title: existing ? 'Editar proyecto' : 'Nuevo proyecto',
    size: 'wide',
    body: `
      <form id="project-form" class="form-grid project-form" novalidate>
        <p class="form-error" data-form-error tabindex="-1" hidden></p>
        <label class="field">
          <span>Cliente *</span>
          <select name="clientId" required ${clientLock.locked ? 'disabled aria-describedby="project-client-lock-note"' : ''}><option value="">Selecciona…</option>${state.workspace.clients.map((client) => `<option value="${escapeHtml(client.id)}" ${project.clientId === client.id ? 'selected' : ''}>${escapeHtml(client.name)}</option>`).join('')}</select>
          ${clientLock.locked ? `<input type="hidden" name="clientId" value="${escapeHtml(project.clientId)}"><small id="project-client-lock-note" class="field-help">${escapeHtml(clientLock.reason)}</small>` : ''}
        </label>
        <label class="field"><span>Nombre del proyecto *</span><input name="name" required maxlength="180" value="${escapeHtml(project.name)}" data-autofocus></label>
        <label class="field"><span>Estado</span><select name="status">${PROJECT_STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${project.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}</select></label>
        <label class="field"><span>Fecha de entrega</span><input name="dueDate" type="date" value="${escapeHtml(project.dueDate || '')}"></label>
        <label class="field field-span-2"><span>Progreso: <output id="progress-output">${Number(project.progress) || 0}%</output></span><input name="progress" type="range" min="0" max="100" step="5" value="${Number(project.progress) || 0}"></label>

        <section class="budget-editor field-span-2" aria-labelledby="budget-editor-title">
          <div class="budget-editor-header"><div><h2 id="budget-editor-title">Servicios y presupuesto</h2><p>Selecciona packs, servicios recurrentes y extras. Cada selección queda guardada como una línea independiente.</p></div><div class="budget-total"><span>Total contratado</span><strong id="budget-total">${formatMoney(lines.reduce((sum, line) => sum + (Number(line.agreedPriceCents) || 0), 0))}</strong></div></div>
          <div class="budget-layout">
            <div class="catalog-picker">
              <label class="field"><span>Buscar en el catálogo</span><input id="catalog-search" type="search" placeholder="Pack, servicio o extra…" autocomplete="off"></label>
              <div id="catalog-results" class="catalog-results"></div>
            </div>
            <div class="selected-lines-panel">
              <h3>Desglose seleccionado</h3>
              <div id="budget-lines"></div>
              <div class="custom-line-card">
                <h3>Otro</h3><p>Añade un concepto que no figure en el catálogo.</p>
                <div class="custom-line-grid"><label class="field"><span>Nombre</span><input id="custom-line-name" maxlength="180"></label><label class="field"><span>Precio acordado (€)</span><input id="custom-line-price" type="number" min="0.01" step="0.01" inputmode="decimal"></label><label class="field custom-description"><span>Descripción opcional</span><input id="custom-line-description" maxlength="400"></label><button type="button" class="button button-secondary" data-add-custom>Añadir Otro</button></div>
              </div>
            </div>
          </div>
        </section>
        <div class="form-actions field-span-2"><button type="button" class="button button-secondary" data-close-modal>Cancelar</button><button type="submit" class="button button-primary">${existing ? 'Guardar cambios' : 'Crear proyecto'}</button></div>
      </form>
    `,
    onReady(panel) {
      const form = panel.querySelector('#project-form');
      const catalogResults = panel.querySelector('#catalog-results');
      const budgetLines = panel.querySelector('#budget-lines');
      const totalOutput = panel.querySelector('#budget-total');
      const catalogSearch = panel.querySelector('#catalog-search');
      const progress = form.elements.progress;
      progress.addEventListener('input', () => { panel.querySelector('#progress-output').textContent = `${progress.value}%`; });

      const selectedCatalogIds = () => new Set(lines.map((line) => line.catalogItemId).filter(Boolean));
      const updateTotal = () => {
        totalOutput.textContent = formatMoney(lines.reduce((sum, line) => sum + (Number(line.agreedPriceCents) || 0), 0));
      };

      function renderCatalog() {
        const needle = normalizeSearch(catalogSearch.value);
        const selected = selectedCatalogIds();
        catalogResults.innerHTML = state.catalog.categories.map((category) => {
          const items = state.catalog.items.filter((entry) => entry.categoryId === category.id && (!needle || normalizeSearch(`${entry.name} ${entry.description} ${entry.priceLabel}`).includes(needle)));
          if (!items.length) return '';
          return `<section class="catalog-group"><h3>${escapeHtml(category.label)}</h3>${items.map((entry) => `<article class="catalog-item"><div><strong>${escapeHtml(entry.name)}</strong><small>${escapeHtml(entry.description)}</small><em>${escapeHtml(entry.priceLabel)}</em></div><button type="button" class="button button-small ${selected.has(entry.id) ? 'button-muted' : 'button-secondary'}" data-add-catalog="${escapeHtml(entry.id)}" ${selected.has(entry.id) ? 'disabled' : ''}>${selected.has(entry.id) ? 'Añadido' : 'Añadir'}</button></article>`).join('')}</section>`;
        }).join('') || '<p class="muted-copy">No hay coincidencias en el catálogo.</p>';
      }

      function renderLines() {
        if (!lines.length) {
          budgetLines.innerHTML = '<div class="empty-lines">Aún no hay líneas. Añade al menos una antes de guardar.</div>';
          updateTotal();
          renderCatalog();
          return;
        }
        budgetLines.innerHTML = lines.map((line, index) => {
          const catalogItem = line.catalogItemId ? catalogById.get(line.catalogItemId) : null;
          const reference = line.basePriceCents === null || line.basePriceCents === undefined
            ? 'A presupuestar'
            : `${formatMoney(line.basePriceCents)}${catalogItem?.pricingMode === 'from' ? ' · desde' : catalogItem?.pricingMode === 'range' ? ` · ${catalogItem.priceLabel}` : ''}`;
          return `<article class="budget-line" data-line-index="${index}">
            <div class="budget-line-copy"><strong>${escapeHtml(line.name)}</strong><small>${escapeHtml(line.description || '')}</small><span class="line-meta">${escapeHtml(line.lineType)}${line.billingPeriod ? ` · por ${escapeHtml(line.billingPeriod)}` : ''}</span></div>
            <div class="budget-reference"><span>Precio base</span><strong>${escapeHtml(reference)}</strong></div>
            <label class="field compact-field"><span>Precio acordado (€)</span><input type="number" min="0" step="0.01" value="${(Number(line.agreedPriceCents) / 100).toFixed(2)}" data-line-price="${index}" aria-label="Precio acordado de ${escapeHtml(line.name)}"></label>
            <button type="button" class="icon-button danger-icon" data-remove-line="${index}" aria-label="Eliminar ${escapeHtml(line.name)}">×</button>
          </article>`;
        }).join('');
        updateTotal();
        renderCatalog();
      }

      catalogSearch.addEventListener('input', renderCatalog);
      catalogResults.addEventListener('click', (event) => {
        const button = event.target.closest('[data-add-catalog]');
        if (!button) return;
        const entry = catalogById.get(button.dataset.addCatalog);
        if (!entry || selectedCatalogIds().has(entry.id)) return;
        lines.push({
          id: null,
          catalogItemId: entry.id,
          lineType: entry.type,
          name: entry.name,
          description: entry.description,
          basePriceCents: entry.basePriceCents,
          agreedPriceCents: entry.basePriceCents ?? 0,
          billingPeriod: entry.billingPeriod
        });
        renderLines();
      });
      budgetLines.addEventListener('input', (event) => {
        const input = event.target.closest('[data-line-price]');
        if (!input) return;
        const index = Number(input.dataset.linePrice);
        lines[index].agreedPriceCents = Math.round((Number(input.value) || 0) * 100);
        updateTotal();
      });
      budgetLines.addEventListener('click', (event) => {
        const button = event.target.closest('[data-remove-line]');
        if (!button) return;
        lines.splice(Number(button.dataset.removeLine), 1);
        renderLines();
      });
      panel.querySelector('[data-add-custom]').addEventListener('click', () => {
        const nameInput = panel.querySelector('#custom-line-name');
        const descriptionInput = panel.querySelector('#custom-line-description');
        const priceInput = panel.querySelector('#custom-line-price');
        const name = nameInput.value.trim();
        const price = Number(priceInput.value);
        if (!name || !Number.isFinite(price) || price <= 0) {
          formError(panel, 'Para añadir Otro, indica un nombre y un precio acordado superior a 0 €.');
          return;
        }
        formError(panel);
        lines.push({ id: null, catalogItemId: null, lineType: 'otro', name, description: descriptionInput.value.trim(), basePriceCents: null, agreedPriceCents: Math.round(price * 100), billingPeriod: null });
        nameInput.value = '';
        descriptionInput.value = '';
        priceInput.value = '';
        renderLines();
      });

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        formError(panel);
        if (!form.reportValidity()) return;
        if (!lines.length) {
          formError(panel, 'Añade al menos una línea de presupuesto.');
          return;
        }
        const invalid = lines.find((line) => {
          const catalogItem = line.catalogItemId ? catalogById.get(line.catalogItemId) : null;
          return !Number.isFinite(Number(line.agreedPriceCents)) || Number(line.agreedPriceCents) < 0 || ((!line.catalogItemId || catalogItem?.pricingMode === 'quote') && Number(line.agreedPriceCents) <= 0 && line.lineType !== 'legado');
        });
        if (invalid) {
          formError(panel, `Revisa el precio acordado de “${invalid.name}”.`);
          return;
        }
        const values = Object.fromEntries(new FormData(form).entries());
        const payload = buildProjectSubmitPayload({ existing, formValues: values, lines });
        setSubmitting(form, true);
        try {
          if (existing) await updateProject(payload);
          else await createProject(payload);
          await refreshWorkspace();
          closeModal();
          showToast(existing ? 'Proyecto y presupuesto actualizados.' : 'Proyecto creado con su presupuesto.');
        } catch (error) {
          setSubmitting(form, false);
          formError(panel, formatProjectPatchError(error));
        }
      });
      renderLines();
    }
  });
}

function openTaskForm(id = null) {
  const existing = id ? state.workspace.tasks.find((task) => task.id === id) : null;
  const task = existing || { title: '', clientId: '', projectId: '', dueDate: '', priority: 'Media', status: 'Activa' };
  showModal({
    type: 'task-form',
    title: existing ? 'Editar tarea' : 'Nueva tarea',
    size: 'medium',
    body: `
      <form id="task-form" class="form-grid" novalidate>
        <p class="form-error" data-form-error tabindex="-1" hidden></p>
        <label class="field field-span-2"><span>Título *</span><input name="title" required maxlength="220" value="${escapeHtml(task.title)}" data-autofocus></label>
        <label class="field"><span>Cliente</span><select name="clientId" id="task-client"><option value="">Sin cliente</option>${state.workspace.clients.map((client) => `<option value="${escapeHtml(client.id)}" ${task.clientId === client.id ? 'selected' : ''}>${escapeHtml(client.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Proyecto</span><select name="projectId" id="task-project"></select></label>
        <label class="field"><span>Fecha límite</span><input name="dueDate" type="date" value="${escapeHtml(task.dueDate || '')}"></label>
        <label class="field"><span>Prioridad</span><select name="priority">${TASK_PRIORITIES.map((priority) => `<option value="${priority}" ${task.priority === priority ? 'selected' : ''}>${priority}</option>`).join('')}</select><small class="field-help">Avisos: baja 3 días, media 5 días y alta 7 días antes.</small></label>
        <label class="field"><span>Estado</span><select name="status">${TASK_STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${(isFinishedStatus(task.status) && status === 'Completada') || normalizeSearch(task.status) === normalizeSearch(status) ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}</select></label>
        <div class="form-actions field-span-2"><button type="button" class="button button-secondary" data-close-modal>Cancelar</button><button type="submit" class="button button-primary">${existing ? 'Guardar cambios' : 'Crear tarea'}</button></div>
      </form>
    `,
    onReady(panel) {
      const form = panel.querySelector('#task-form');
      const clientSelect = panel.querySelector('#task-client');
      const projectSelect = panel.querySelector('#task-project');
      function renderProjectOptions() {
        const projects = state.workspace.projects.filter((project) => !clientSelect.value || project.clientId === clientSelect.value);
        projectSelect.innerHTML = `<option value="">Sin proyecto</option>${projects.map((project) => `<option value="${escapeHtml(project.id)}" ${task.projectId === project.id ? 'selected' : ''}>${escapeHtml(project.name)}</option>`).join('')}`;
        if (task.projectId && !projects.some((project) => project.id === task.projectId)) projectSelect.value = '';
      }
      clientSelect.addEventListener('change', () => {
        task.projectId = '';
        renderProjectOptions();
      });
      renderProjectOptions();
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        formError(panel);
        if (!form.reportValidity()) return;
        const values = Object.fromEntries(new FormData(form).entries());
        const payload = {
          ...(existing ? { id: existing.id } : {}),
          title: values.title,
          clientId: values.clientId || null,
          projectId: values.projectId || null,
          dueDate: values.dueDate || null,
          priority: values.priority,
          status: values.status
        };
        setSubmitting(form, true);
        try {
          if (existing) await updateTask(payload);
          else await createTask(payload);
          await refreshWorkspace();
          closeModal();
          showToast(existing ? 'Tarea actualizada. Los avisos se han recalculado.' : 'Tarea creada.');
        } catch (error) {
          setSubmitting(form, false);
          formError(panel, error.message);
        }
      });
    }
  });
}

function openDocumentForm(options = {}) {
  if (!state.workspace.clients.length) {
    showToast('Crea primero un cliente para asociar el documento.', 'warning', { title: 'Falta un cliente' });
    openClientForm();
    return;
  }
  const preselectedProject = options?.projectId
    ? state.workspace.projects.find((project) => project.id === options.projectId) || null
    : null;
  const preselectedClientId = preselectedProject?.clientId || options?.clientId || '';
  showModal({
    type: 'document-form',
    title: 'Subir documento',
    size: 'large',
    body: `
      <form id="document-form" class="form-grid" novalidate>
        <p class="form-error" data-form-error tabindex="-1" hidden></p>
        <label class="field"><span>Cliente *</span><select name="clientId" id="document-client" required><option value="">Selecciona…</option>${state.workspace.clients.map((client) => `<option value="${escapeHtml(client.id)}"${client.id === preselectedClientId ? ' selected' : ''}>${escapeHtml(client.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Proyecto</span><select name="projectId" id="document-project"><option value="">Sin proyecto</option></select></label>
        <label class="field"><span>Categoría</span><select name="category"><option>Documentación del cliente</option><option>Presupuesto y propuesta</option><option>Contrato o aceptación</option><option>Factura o justificante</option><option>Imagen y recurso gráfico</option><option>Entrega</option><option>Otro</option></select></label>
        <label class="field"><span>Origen</span><select name="source"><option value="cliente">Cliente</option><option value="hortelano">Hortelano Digital</option><option value="proveedor">Proveedor</option></select></label>
        <label class="field field-span-2"><span>Fecha del documento</span><input type="date" name="documentDate"></label>
        <label class="field field-span-2"><span>Archivo * · PDF, JPG, PNG o WebP · máximo 10 MB</span><input name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" required data-autofocus></label>
        <div class="form-actions field-span-2"><button type="button" class="button button-secondary" data-close-modal>Cancelar</button><button type="submit" class="button button-primary">Subir documento</button></div>
      </form>
    `,
    onReady(panel) {
      const form = panel.querySelector('#document-form');
      const clientSelect = panel.querySelector('#document-client');
      const projectSelect = panel.querySelector('#document-project');
      function renderProjects(preferredProjectId = '') {
        const projects = state.workspace.projects.filter((project) => project.clientId === clientSelect.value);
        projectSelect.innerHTML = `<option value="">Sin proyecto</option>${projects.map((project) => `<option value="${escapeHtml(project.id)}"${project.id === preferredProjectId ? ' selected' : ''}>${escapeHtml(project.name)}</option>`).join('')}`;
      }
      renderProjects(preselectedProject?.id || '');
      clientSelect.addEventListener('change', () => renderProjects(''));
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        formError(panel);
        if (!form.reportValidity()) return;
        const file = form.elements.file.files[0];
        if (!file || file.size > 10 * 1024 * 1024) {
          formError(panel, 'Selecciona un archivo admitido de hasta 10 MB.');
          return;
        }
        const formData = new FormData(form);
        setSubmitting(form, true);
        try {
          await uploadDocument(formData);
          await refreshWorkspace();
          closeModal();
          showToast('Documento subido.');
        } catch (error) {
          setSubmitting(form, false);
          formError(panel, error.message);
        }
      });
    }
  });
}

async function removeDocument(id) {
  const document = state.workspace.documents.find((entry) => entry.id === id);
  if (!document) return;
  const confirmed = window.confirm(`¿Eliminar “${document.name}”? Esta acción no se puede deshacer.`);
  if (!confirmed) return;
  try {
    await deleteDocument(id);
    await refreshWorkspace();
    showToast('Documento eliminado.');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function openResetDialog() {
  showModal({
    type: 'reset',
    title: 'Restablecer programa',
    size: 'medium',
    body: `
      <form id="reset-form" class="reset-form" novalidate>
        <div class="destructive-warning"><span aria-hidden="true">⚠️</span><div><h2>Esta acción no se puede deshacer</h2><p>Se eliminarán todos los clientes, proyectos, tareas, presupuestos, alertas, preferencias, documentos subidos y copias de seguridad de Hortelano Gestión.</p><p>No se borrarán el código, los archivos fuente, la identidad visual, el catálogo maestro ni el perfil propietario. Tampoco se tocará ningún almacenamiento ajeno a esta aplicación.</p></div></div>
        <p class="form-error" data-form-error tabindex="-1" hidden></p>
        <label class="field"><span>Escribe exactamente <strong>${escapeHtml(RESET_CONFIRMATION)}</strong></span><input id="reset-confirmation" autocomplete="off" spellcheck="false"></label>
        <div class="form-actions"><button type="button" class="button button-secondary" data-close-modal data-autofocus>Cancelar</button><button type="submit" class="button button-danger" id="reset-submit" disabled>Restablecer definitivamente</button></div>
      </form>
    `,
    onReady(panel) {
      const form = panel.querySelector('#reset-form');
      const input = panel.querySelector('#reset-confirmation');
      const submit = panel.querySelector('#reset-submit');
      input.addEventListener('input', () => {
        submit.disabled = input.value !== RESET_CONFIRMATION;
      });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (input.value !== RESET_CONFIRMATION) return;
        formError(panel);
        setSubmitting(form, true);
        try {
          const response = await resetProgram(input.value);
          state.workspace = response.workspace;
          applyPreferences();
          state.alerts = [];
          state.search = '';
          const searchInput = document.querySelector('#section-search');
          if (searchInput) searchInput.value = '';
          closeModal();
          navigate('/inicio', { replace: true });
          showToast('El programa se ha restablecido y todos los datos operativos se han eliminado.', 'success', { title: 'Restablecimiento completado' });
        } catch (error) {
          setSubmitting(form, false);
          input.disabled = false;
          input.focus();
          formError(panel, error.details?.length ? `${error.message} ${error.details.join(' · ')}` : error.message);
        }
      });
    }
  });
}

function applyPreferences() {
  const preferences = state.workspace.preferences || {};
  state.chart.period = ['days', 'weeks', 'months'].includes(preferences.chartPeriod) ? preferences.chartPeriod : 'months';
  state.chart.groupBy = preferences.chartGroupBy === 'locality' ? 'locality' : 'type';
  state.chart.typeFilter = preferences.chartTypeFilter || 'all';
  state.chart.localityFilter = preferences.chartLocalityFilter || 'all';
  state.clients.sortKey = ['createdAt', 'status', 'nextActionDate'].includes(preferences.clientSortKey) ? preferences.clientSortKey : 'createdAt';
  state.clients.sortDirection = preferences.clientSortDirection === 'asc' ? 'asc' : 'desc';
}

async function refreshWorkspace(options = {}) {
  state.workspace = await getWorkspace();
  await processAlerts({ showPopups: options.showPopups !== false });
  renderContent();
}

async function initialize() {
  try {
    const [workspace, catalog] = await Promise.all([getWorkspace(), getCatalog()]);
    state.workspace = workspace;
    state.catalog = catalog;
    applyPreferences();
    const route = routeInfo();
    state.view = route.view;
    if (state.view === 'proyectos') state.projects.status = route.params.get('estado') || 'all';
    renderShell();
    await processAlerts({ showPopups: true });
    renderContent();
    handleRouteModal(route.params);
  } catch (error) {
    root.innerHTML = `<main class="fatal-error"><h1>No se puede abrir ${escapeHtml(BRAND.name)}</h1><p>${escapeHtml(error.message)}</p><button type="button" class="button button-primary" onclick="location.reload()">Reintentar</button></main>`;
  }
}

window.addEventListener('popstate', () => {
  const route = routeInfo();
  state.view = route.view;
  if (state.view === 'proyectos') state.projects.status = route.params.get('estado') || 'all';
  updateShellState();
  renderContent();
  handleRouteModal(route.params);
});

initialize();
