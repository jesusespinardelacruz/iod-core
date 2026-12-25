#!/usr/bin/env python3
"""Visual and interaction QA for Hortelano Gestión using a temporary workspace."""
from __future__ import annotations

import json
import os
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from datetime import date, timedelta
from pathlib import Path

from playwright.sync_api import sync_playwright

from ui_harness import prepare_page, qa_route

ROOT = Path(__file__).resolve().parents[1]
QA_DIR = Path(os.environ.get('QA_DIR', ROOT / 'qa-artifacts')).resolve()
QA_DIR.mkdir(parents=True, exist_ok=True)


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return int(sock.getsockname()[1])


def api(base: str, path: str, method: str = 'GET', payload: dict | None = None) -> dict:
    data = None if payload is None else json.dumps(payload).encode('utf-8')
    request = urllib.request.Request(
        f'{base}{path}', data=data, method=method,
        headers={'Content-Type': 'application/json'} if data is not None else {}
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.loads(response.read().decode('utf-8'))


def wait_server(base: str, process: subprocess.Popen[str]) -> None:
    deadline = time.time() + 15
    while time.time() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f'El servidor terminó antes de iniciar.\n{process.stdout.read()}')
        try:
            api(base, '/api/health')
            return
        except Exception:
            time.sleep(0.1)
    raise RuntimeError('El servidor de QA no respondió a tiempo.')


def assert_logo(page) -> None:
    result = page.locator('.sidebar-logo').evaluate("""(img) => {
      const rect = img.getBoundingClientRect();
      const parent = img.parentElement.getBoundingClientRect();
      const parentStyle = getComputedStyle(img.parentElement);
      const style = getComputedStyle(img);
      const nav = document.querySelector('.sidebar-nav')?.getBoundingClientRect();
      const overlapW = Math.max(0, Math.min(rect.right, parent.right) - Math.max(rect.left, parent.left));
      const overlapH = Math.max(0, Math.min(rect.bottom, parent.bottom) - Math.max(rect.top, parent.top));
      const natRatio = img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0;
      const renRatio = rect.height ? rect.width / rect.height : 0;
      const src = img.getAttribute('src') || '';
      return {
        complete: img.complete,
        naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight,
        width: rect.width, height: rect.height,
        alt: img.getAttribute('alt') || '',
        validSource: src.includes('iod-mng.png') || src.startsWith('data:image/png;base64,'),
        parentWidth: parent.width, parentHeight: parent.height, parentLeft: parent.left, parentRight: parent.right,
        parentOverflow: parentStyle.overflow,
        viewportWidth: window.innerWidth,
        docScrollWidth: document.documentElement.scrollWidth,
        objectFit: style.objectFit,
        ratioDelta: Math.abs(natRatio - renRatio),
        centeredX: Math.abs((rect.left + rect.width / 2) - (parent.left + parent.width / 2)) < 1.5,
        overlapRatioW: parent.width ? overlapW / parent.width : 0,
        overlapRatioH: parent.height ? overlapH / parent.height : 0,
        clearsNav: !nav || parent.bottom <= nav.top + 0.5
      };
    }""")
    assert result['complete'] and result['naturalWidth'] > 0 and result['naturalHeight'] > 0, result
    assert result['validSource'] and result['alt'] == 'IOD CORE — Management Platform', result
    assert result['objectFit'] == 'contain', result
    assert result['ratioDelta'] < 0.02, result
    assert result['centeredX'], result
    assert result['overlapRatioW'] >= 0.7 and result['overlapRatioH'] >= 0.7, result
    assert result['parentOverflow'] == 'hidden' and result['clearsNav'], result
    assert result['parentLeft'] >= -0.5 and result['parentRight'] <= result['viewportWidth'] + 0.5, result
    assert result['docScrollWidth'] <= result['viewportWidth'] + 1, result


def main() -> None:
    with tempfile.TemporaryDirectory(prefix='hortelano-ui-') as temporary:
        tmp = Path(temporary)
        data_file = tmp / 'data' / 'workspace.json'
        backup_dir = tmp / 'data' / 'backups'
        document_dir = tmp / 'storage' / 'documents'
        cache_file = tmp / 'data' / 'reference' / 'municipalities.json'
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        cache_file.write_text(json.dumps({
            'metadata': {'recordCount': 5, 'referenceDate': '2026-01-01', 'synchronizedAt': '2026-09-04T00:00:00.000Z'},
            'municipalities': [
                {'id': '21007', 'controlDigit': '6', 'name': 'Aracena', 'provinceCode': '21', 'province': 'Huelva'},
                {'id': '21004', 'controlDigit': '7', 'name': 'Almonaster la Real', 'provinceCode': '21', 'province': 'Huelva'},
                {'id': '21025', 'controlDigit': '2', 'name': 'Cortegana', 'provinceCode': '21', 'province': 'Huelva'},
                {'id': '03014', 'controlDigit': '9', 'name': 'Alicante/Alacant', 'provinceCode': '03', 'province': 'Alicante/Alacant'},
                {'id': '26084', 'controlDigit': '6', 'name': 'Villanueva de Cameros', 'provinceCode': '26', 'province': 'Rioja, La'}
            ]
        }, ensure_ascii=False), encoding='utf-8')
        port = free_port()
        env = {
            **os.environ,
            'HOST': '127.0.0.1', 'PORT': str(port),
            'DATA_FILE': str(data_file), 'BACKUP_DIR': str(backup_dir),
            'DOCUMENT_DIR': str(document_dir), 'MUNICIPALITIES_CACHE_FILE': str(cache_file),
            'ALLOW_SMALL_MUNICIPALITY_DATA': '1'
        }
        process = subprocess.Popen(
            ['node', 'server.mjs'], cwd=ROOT, env=env,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True
        )
        base = f'http://127.0.0.1:{port}'
        try:
            wait_server(base, process)
            today = date.today()
            localities = [
                ('Hostal Sierra', 'Turismo', 'Activo', '21007', 'Aracena', today + timedelta(days=2)),
                ('Bar Plaza', 'Hostelería', 'Seguimiento', '21004', 'Almonaster la Real', today + timedelta(days=1)),
                ('Tienda Encina', 'Tienda Local', 'Pausado', '21025', 'Cortegana', today + timedelta(days=3)),
                ('Taller Local', 'Negocio Local', 'Inactivo', '21007', 'Aracena', today + timedelta(days=4)),
            ]
            clients = []
            for name, business_type, status, locality_id, locality_name, next_date in localities:
                clients.append(api(base, '/api/clients', 'POST', {
                    'name': name, 'type': business_type, 'status': status,
                    'contact': f'Contacto {name}', 'email': '', 'phone': '',
                    'nextAction': f'Contactar con {name}', 'nextActionDate': next_date.isoformat(),
                    'localityId': locality_id, 'localityName': locality_name,
                    'provinceCode': locality_id[:2], 'province': 'Huelva'
                })['client'])
            project_lines = [
                {'catalogItemId': 'pack-whatsapp-listo', 'lineType': 'pack', 'agreedPriceCents': 9900},
                {'catalogItemId': 'extra-seccion-web', 'lineType': 'extra', 'agreedPriceCents': 5000}
            ]
            active_project = api(base, '/api/projects', 'POST', {
                'clientId': clients[0]['id'], 'name': 'Proyecto activo QA', 'status': 'En curso',
                'progress': 35, 'dueDate': (today + timedelta(days=7)).isoformat(), 'budgetLines': project_lines
            })['project']
            api(base, '/api/projects', 'POST', {
                'clientId': clients[1]['id'], 'name': 'Proyecto completado QA', 'status': 'Completado',
                'progress': 100, 'dueDate': today.isoformat(), 'budgetLines': [
                    {'catalogItemId': 'pack-que-te-encuentren', 'lineType': 'pack', 'agreedPriceCents': 19900}
                ]
            })
            for priority, days in [('Baja', 3), ('Media', 5), ('Alta', 7)]:
                api(base, '/api/tasks', 'POST', {
                    'clientId': clients[0]['id'], 'projectId': active_project['id'],
                    'title': f'Tarea {priority}', 'dueDate': (today + timedelta(days=days)).isoformat(),
                    'priority': priority, 'status': 'Activa'
                })

            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(
                    executable_path='/usr/bin/chromium', headless=True,
                    args=['--no-sandbox', '--disable-dev-shm-usage']
                )
                page = browser.new_page(viewport={'width': 1440, 'height': 1000}, locale='es-ES')
                console_errors: list[str] = []
                page.on('console', lambda message: console_errors.append(message.text) if message.type == 'error' else None)
                page.on('pageerror', lambda error: console_errors.append(str(error)))
                prepare_page(page, ROOT, base, '/resumen')
                page.wait_for_selector('h1')
                assert qa_route(page).startswith('/inicio'), qa_route(page)
                assert page.locator('h1').first.text_content().strip() == 'IOD CORE'
                assert page.locator('.home-brand-logo').is_visible()
                assert_logo(page)
                # Verificar flecha dinámica de sidebar (expandida -> contraída -> expandida) y capturas.
                page.screenshot(path=QA_DIR / 'desktop-sidebar-expandida.png', full_page=False)
                collapse_btn = page.locator('[data-collapse-sidebar]')
                assert collapse_btn.get_attribute('aria-expanded') == 'true'
                assert collapse_btn.get_attribute('aria-label') == 'Contraer menú lateral'
                collapse_btn.click()
                page.wait_for_timeout(250)
                assert collapse_btn.get_attribute('aria-expanded') == 'false'
                assert collapse_btn.get_attribute('aria-label') == 'Expandir menú lateral'
                page.screenshot(path=QA_DIR / 'desktop-sidebar-contraida.png', full_page=False)
                collapse_btn.click()
                page.wait_for_timeout(250)
                assert collapse_btn.get_attribute('aria-expanded') == 'true'
                # Verificar estado activo en terracota tras navegar.
                active_nav = page.locator('.nav-item[aria-current="page"]')
                assert active_nav.evaluate('(e) => getComputedStyle(e).color') == 'rgb(193, 113, 84)'
                assert page.locator('[data-nav="/inicio"] .app-vector-icon-inicio').count() == 1
                assert page.locator('.notification-button .app-vector-icon-alertas').count() == 1
                assert page.locator('.metric-icon .app-vector-icon-clientes').count() == 1
                assert page.locator('.metric-icon .app-vector-icon-proyectos').count() == 1
                assert page.locator('.metric-icon .app-vector-icon-tareas').count() == 1
                assert page.locator('.metric-icon .app-vector-icon-euro').count() == 3

                # Verificar que ninguna tarjeta de "Proyectos en marcha" desborde el panel oscuro en múltiples viewports.
                for vw, vh in [(1920, 1080), (1440, 900), (1024, 768), (768, 1024), (390, 844), (360, 800)]:
                    page.set_viewport_size({'width': vw, 'height': vh})
                    overflow_check = page.evaluate("""() => {
                      const panel = document.querySelector('.card-dark');
                      if (!panel) return { ok: true };
                      const panelRect = panel.getBoundingClientRect();
                      const items = [...panel.querySelectorAll('.project-feature')];
                      const bad = items.filter((el) => el.getBoundingClientRect().right > panelRect.right + 1);
                      return { ok: bad.length === 0, count: items.length, panelRight: panelRect.right, badCount: bad.length };
                    }""")
                    assert overflow_check['ok'], (vw, vh, overflow_check)
                page.set_viewport_size({'width': 1440, 'height': 1000})

                # Verificar orden exacto de la sidebar, ausencia de banner de usuario y búsqueda global, y footer global.
                nav_labels = page.locator('.sidebar-nav .nav-label').all_text_contents()
                assert nav_labels == ['Inicio', 'Clientes', 'Presupuestos', 'Proyectos', 'Tareas', 'Documentación', 'Administración'], nav_labels
                assert page.locator('.sidebar-user').count() == 0
                assert page.locator('#section-search').count() == 0
                assert page.locator('.app-footer').is_visible()
                assert 'IOD CORE — Management Platform for Smart Business' in page.locator('.app-footer').text_content()
                assert page.locator('.metrics-grid .metric-card').count() == 6
                page.screenshot(path=QA_DIR / 'desktop-dashboard-2b.png', full_page=True)

                # Verificar tarjetas KPI interactivas (Clientes, Tareas pendientes, Presupuesto de proyectos).
                sidebar = page.get_by_role('complementary', name='Navegación principal')
                page.locator('.metric-card-link[data-nav="/clientes"]').click()
                assert page.locator('.area-header h1').text_content() == 'CLIENTES'
                sidebar.locator('[data-nav="/inicio"]').click()
                page.locator('.metric-card-link[data-nav="/tareas"]').click()
                assert page.locator('.area-header h1').text_content() == 'TAREAS'
                sidebar.locator('[data-nav="/inicio"]').click()
                page.locator('.metric-card-link[data-nav="/proyectos"]').click()
                assert page.locator('.area-header h1').text_content() == 'PROYECTOS'
                sidebar.locator('[data-nav="/inicio"]').click()

                # Inicio: periodos, filtros combinados, gráfico y acceso a proyectos activos.
                for value, label in [('days', 'Días'), ('weeks', 'Semanas'), ('months', 'Meses')]:
                    page.locator(f'[data-chart-period="{value}"]').click()
                    assert page.locator(f'[data-chart-period="{value}"]').get_attribute('aria-pressed') == 'true'
                    assert label in page.locator(f'[data-chart-period="{value}"]').text_content()
                page.locator('[data-chart-filter="groupBy"]').select_option('locality')
                page.locator('[data-chart-filter="typeFilter"]').select_option('Hostelería')
                page.locator('[data-chart-filter="localityFilter"]').select_option('21004')
                context = page.locator('.chart-context').text_content()
                assert 'Agrupación: localidad' in context and 'Hostelería' in context and 'Almonaster la Real' in context, context
                assert page.locator('.activity-chart').is_visible()
                topbar_desktop = page.evaluate("""() => {
                  const bar = document.querySelector('.topbar').getBoundingClientRect();
                  const left = document.querySelector('.topbar-left').getBoundingClientRect();
                  const brand = document.querySelector('.topbar-brand').getBoundingClientRect();
                  const right = document.querySelector('.notifications-wrap').getBoundingClientRect();
                  const logo = document.querySelector('.topbar-brand-logo');
                  const sub = document.querySelector('.topbar-brand-subtitle');
                  return {
                    centerDelta: Math.abs((brand.left + brand.width / 2) - (bar.left + bar.width / 2)),
                    overlapLeft: brand.left < left.right - 0.5,
                    overlapRight: brand.right > right.left + 0.5,
                    logoOk: Boolean(logo && logo.naturalWidth > 0 && logo.naturalHeight > 0),
                    subtitleVisible: Boolean(sub && getComputedStyle(sub).display !== 'none')
                  };
                }""")
                assert topbar_desktop['centerDelta'] <= 2, topbar_desktop
                assert not topbar_desktop['overlapLeft'] and not topbar_desktop['overlapRight'], topbar_desktop
                assert topbar_desktop['logoOk'] and topbar_desktop['subtitleVisible'], topbar_desktop
                page.screenshot(path=QA_DIR / 'desktop-inicio.png', full_page=True)

                page.locator('[data-nav="/proyectos?estado=activo"]').click()
                page.wait_for_selector('.active-filter-banner')
                assert 'estado=activo' in qa_route(page)
                assert page.locator('.project-card').count() == 1
                assert 'Proyecto activo QA' in page.locator('.project-card').text_content()
                page.get_by_role('button', name='Quitar filtro').click()
                assert 'estado=activo' not in qa_route(page)
                assert page.locator('.project-card').count() == 2

                # Documentación por proyectos (Fase 2D): listado, contadores, búsqueda y estado vacío del proyecto.
                page.locator('[data-nav="/documentacion"]').click()
                page.wait_for_selector('#document-project-search')
                assert page.locator('.document-project-card').count() == 2
                assert page.get_by_role('button', name='Subir documento').first.is_visible()
                first_project_card = page.locator('.document-project-card').first
                assert '0 documentos' in (first_project_card.text_content() or '')
                assert first_project_card.get_by_role('button', name='Ver documentos').is_visible()
                first_project_card.get_by_role('button', name='Ver documentos').click()
                page.wait_for_selector('text=Sin documentos en este proyecto')
                assert page.get_by_role('button', name='Subir primer documento').is_visible()
                page.wait_for_function("document.querySelector('.empty-mark img') && document.querySelector('.empty-mark img').naturalWidth > 0 && document.querySelector('.empty-mark img').naturalHeight > 0")
                assert page.locator('.empty-mark img').evaluate('(img) => img.naturalWidth > 0 && img.naturalHeight > 0')
                page.get_by_role('button', name='← Volver a proyectos').click()
                page.wait_for_selector('#document-project-search')

                # Cabeceras CLIENTES/PROYECTOS y círculos con el mismo icono vectorial del menú.
                page.locator('[data-nav="/clientes"]').click()
                assert page.locator('.area-header h1').text_content() == 'CLIENTES'
                assert page.locator('.area-title-block p').count() == 0
                assert page.locator('.area-emoji .app-vector-icon-clientes').count() == 1
                assert page.locator('[data-nav="/clientes"] .nav-emoji .app-vector-icon-clientes').count() == 1

                # Ordenación de clientes en ambos sentidos.
                page.locator('[data-client-sort="status"]').click()
                status_asc = page.locator('.clients-table tbody .cell-primary strong').all_text_contents()
                page.locator('[data-client-sort="status"]').click()
                status_desc = page.locator('.clients-table tbody .cell-primary strong').all_text_contents()
                assert status_desc == list(reversed(status_asc)), (status_asc, status_desc)
                page.locator('[data-client-sort="nextActionDate"]').click()
                date_asc = page.locator('.clients-table tbody .cell-primary strong').all_text_contents()
                page.locator('[data-client-sort="nextActionDate"]').click()
                date_desc = page.locator('.clients-table tbody .cell-primary strong').all_text_contents()
                assert date_desc == list(reversed(date_asc)), (date_asc, date_desc)
                assert page.locator('[data-client-sort="nextActionDate"]').evaluate('(e) => e.classList.contains("active")')

                # Formulario: cuatro tipos exactos y localidad oficial con provincia/código estable.
                page.get_by_role('button', name='Nuevo cliente').click()
                type_options = page.locator('select[name="type"] option').all_text_contents()
                assert type_options == ['Selecciona…', 'Hostelería', 'Turismo', 'Tienda Local', 'Negocio Local'], type_options
                page.locator('input[name="name"]').fill('Cliente persistente QA')
                page.locator('select[name="type"]').select_option('Hostelería')
                page.locator('#client-locality-search').fill('Arac')
                page.wait_for_selector('#locality-results button')
                result_text = page.locator('#locality-results button').first.text_content()
                assert 'Aracena' in result_text and 'Huelva' in result_text and '21007' in result_text
                page.locator('#locality-results button').first.click()
                page.get_by_role('button', name='Crear cliente').click()
                page.wait_for_selector('text=Cliente persistente QA')
                persisted = api(base, '/api/workspace')['clients'][-1]
                assert persisted['type'] == 'Hostelería' and persisted['localityId'] == '21007' and persisted['province'] == 'Huelva'

                # Proyectos: título/icono y selector múltiple con dos packs, dos extras y Otro.
                page.locator('[data-nav="/proyectos"]').click()
                assert page.locator('.area-header h1').text_content() == 'PROYECTOS'
                assert page.locator('.area-emoji .app-vector-icon-proyectos').count() == 1
                assert page.locator('.area-title-block p').count() == 0
                assert page.locator('[data-nav="/proyectos"] .nav-emoji .app-vector-icon-proyectos').count() == 1
                page.get_by_role('button', name='Nuevo proyecto').click()
                page.locator('select[name="clientId"]').select_option(clients[0]['id'])
                page.locator('input[name="name"]').fill('Proyecto combinado UI')

                def add_catalog(name: str) -> None:
                    item = page.locator('.catalog-item').filter(has_text=name).first
                    item.get_by_role('button', name='Añadir').click()

                for name in ['WhatsApp listo', 'Que te encuentren', 'Sección/página web adicional', 'Rescate digital']:
                    add_catalog(name)
                selected_whatsapp = page.locator('.catalog-item').filter(has_text='WhatsApp listo').first
                assert selected_whatsapp.get_by_role('button', name='Añadido').is_disabled()
                page.locator('#custom-line-name').fill('Otro personalizado')
                page.locator('#custom-line-price').fill('75')
                page.locator('#custom-line-description').fill('Descripción de prueba')
                page.get_by_role('button', name='Añadir Otro').click()
                assert page.locator('.budget-line').count() == 5
                page.locator('[data-line-price="0"]').fill('90')
                assert '563' in page.locator('#budget-total').text_content()
                page.get_by_role('button', name='Crear proyecto').click()
                page.wait_for_selector('text=Proyecto combinado UI')
                workspace = api(base, '/api/workspace')
                combined = next(project for project in workspace['projects'] if project['name'] == 'Proyecto combinado UI')
                combined_lines = [line for line in workspace['budgetLines'] if line['projectId'] == combined['id']]
                assert len(combined_lines) == 5
                assert combined['budgetCents'] == sum(line['agreedPriceCents'] for line in combined_lines) == 56300
                page.locator('[data-nav="/clientes"]').click()
                page.locator('[data-nav="/proyectos"]').click()
                assert page.get_by_text('Proyecto combinado UI', exact=True).count() >= 1

                # Bloqueo preventivo del cliente en proyecto con recursos vinculados y edición de otros campos
                # incluso con una notificación toast visible en pantalla.
                assert page.locator('#toast-root .toast').count() >= 1
                page.locator(f'[data-action="edit-project"][data-id="{active_project["id"]}"]').click()
                client_select = page.locator('#project-form select[name="clientId"]')
                assert client_select.is_disabled()
                assert '3 tareas' in page.locator('#project-client-lock-note').text_content()
                assert page.locator('#project-form input[type="hidden"][name="clientId"]').input_value() == active_project['clientId']
                page.locator('#project-form input[name="name"]').fill('Proyecto activo QA editado')
                page.get_by_role('button', name='Guardar cambios').click()
                page.locator('#project-form').wait_for(state='detached')
                after_edit = api(base, '/api/workspace')
                edited_active = next(project for project in after_edit['projects'] if project['id'] == active_project['id'])
                assert edited_active['name'] == 'Proyecto activo QA editado'
                assert edited_active['clientId'] == active_project['clientId']

                # El cierre manual de notificaciones sigue funcionando sin bloquear la UI.
                while page.locator('#toast-root .toast').count() > 0:
                    before_close = page.locator('#toast-root .toast').count()
                    page.locator('#toast-root .toast-close').first.click()
                    assert page.locator('#toast-root .toast').count() == before_close - 1

                # Error HTTP 409 conserva el formulario abierto y los valores introducidos.
                page.locator(f'[data-action="edit-project"][data-id="{combined["id"]}"]').click()
                assert page.locator('#project-form select[name="clientId"]').is_enabled()
                api(base, '/api/tasks', 'POST', {
                    'clientId': combined['clientId'],
                    'projectId': combined['id'],
                    'title': 'Tarea concurrente 409',
                    'priority': 'Media',
                    'status': 'Activa'
                })
                page.locator('#project-form select[name="clientId"]').select_option(clients[1]['id'])
                page.locator('#project-form input[name="name"]').fill('Proyecto combinado conflicto 409')
                page.get_by_role('button', name='Guardar cambios').click()
                form_error_banner = page.locator('#project-form [data-form-error]:not([hidden])')
                form_error_banner.wait_for(state='visible')
                assert 'recursos vinculados' in form_error_banner.text_content()
                assert page.locator('#project-form').is_visible()
                assert page.locator('#project-form input[name="name"]').input_value() == 'Proyecto combinado conflicto 409'
                assert page.locator('#project-form select[name="clientId"]').input_value() == clients[1]['id']
                page.get_by_role('button', name='Cancelar').click()
                page.locator('#project-form').wait_for(state='detached')

                # Prioridades: color más etiqueta textual; alertas enlazables, legibles y no duplicadas.
                page.locator('[data-nav="/tareas"]').click()
                expected_styles = {
                    'Alta': ('priority-alta', 'rgb(253, 236, 234)'),
                    'Media': ('priority-media', 'rgb(255, 244, 204)'),
                    'Baja': ('priority-baja', 'rgb(232, 245, 236)')
                }
                for label, (class_name, background) in expected_styles.items():
                    badge = page.locator(f'.{class_name}').first
                    assert badge.is_visible() and label in badge.text_content()
                    assert badge.evaluate('(e) => getComputedStyle(e).backgroundColor') == background
                page.locator('[data-toggle-notifications]').click()
                page.wait_for_selector('.notifications-panel:not([hidden])')
                alert_names = page.locator('.notification-item strong').all_text_contents()
                assert len(alert_names) == len(set(alert_names)), alert_names
                current_workspace = api(base, '/api/workspace')
                current_active_project = next(
                    project for project in current_workspace['projects'] if project['id'] == active_project['id']
                )
                assert {'Tarea Baja', 'Tarea Media', 'Tarea Alta', current_active_project['name']}.issubset(set(alert_names))
                first_alert = page.locator('.notification-item').first
                assert first_alert.locator('a').get_attribute('href')
                assert '·' in first_alert.text_content()

                # Fase 2C — Avisos vencidos: convivencia marcar leído + descartar + persistencia tras recarga.
                overdue_due = (today - timedelta(days=5)).isoformat()
                overdue_task = api(base, '/api/tasks', 'POST', {
                    'clientId': clients[0]['id'],
                    'projectId': active_project['id'],
                    'title': 'Tarea vencida UI 2C',
                    'priority': 'Alta',
                    'status': 'Activa',
                    'dueDate': overdue_due
                })['task']
                prepare_page(page, ROOT, base, '/tareas')
                page.locator('[data-toggle-notifications]').click()
                page.wait_for_selector('.notifications-panel:not([hidden])')
                overdue_item = page.locator('.notification-item').filter(has_text='Tarea vencida UI 2C')
                assert overdue_item.count() == 1
                badge_before_read = int(page.locator('#notification-badge').text_content() or '0')
                overdue_item.locator('[data-action="mark-alert-read"]').click()
                page.wait_for_selector('.notification-item.is-read')
                overdue_item = page.locator('.notification-item').filter(has_text='Tarea vencida UI 2C')
                assert 'is-read' in (overdue_item.get_attribute('class') or '')
                badge_after_read = int(page.locator('#notification-badge').text_content() or '0') if page.locator('#notification-badge').is_visible() else 0
                assert badge_after_read == max(0, badge_before_read - 1)
                overdue_item.locator('[data-action="dismiss-alert"]').click()
                overdue_item.wait_for(state='detached')
                prepare_page(page, ROOT, base, '/tareas')
                page.locator('[data-toggle-notifications]').click()
                page.wait_for_selector('.notifications-panel:not([hidden])')
                assert page.locator('.notification-item').filter(has_text='Tarea vencida UI 2C').count() == 0
                ws_after_dismiss = api(base, '/api/workspace')
                kept_task = next(task for task in ws_after_dismiss['tasks'] if task['id'] == overdue_task['id'])
                assert kept_task['dueDate'] == overdue_due
                assert kept_task['status'] == 'Activa'

                # Fase 2C — Presupuestos PDF: toast tras guardar, listado, detalle, historial y teclado.
                page.locator('[data-nav="/presupuestos"]').click()
                page.wait_for_selector('h1:has-text("PRESUPUESTOS")')
                page.get_by_role('button', name='Nuevo presupuesto').first.click()
                page.locator('#quote-form select[name="clientId"]').select_option(clients[0]['id'])
                page.locator('#quote-custom-name').fill('Servicio PDF QA')
                page.locator('#quote-custom-price').fill('150')
                page.locator('[data-add-quote-custom]').click()
                page.locator('#quote-form button[type="submit"]').click()
                page.locator('#quote-form').wait_for(state='detached')
                toast_pdf_button = page.locator('#toast-root [data-action="download-quote-pdf"]').first
                toast_pdf_button.wait_for(state='visible')
                toast_pdf_button.click()
                page.wait_for_selector('#toast-root:has-text("PDF descargado:")')
                ws_quotes = api(base, '/api/workspace')
                qa_quote = ws_quotes['quotes'][-1]
                assert qa_quote['status'] == 'draft'
                list_pdf_button = page.locator(f'.quote-pdf-button[data-id="{qa_quote["id"]}"]')
                assert list_pdf_button.is_visible()
                list_pdf_button.focus()
                page.keyboard.press('Enter')
                page.wait_for_selector('#toast-root:has-text("PDF descargado:")')
                page.locator(f'[data-action="open-quote"][data-id="{qa_quote["id"]}"]').click()
                quote_dialog = page.get_by_role('dialog')
                quote_dialog.wait_for(state='visible')
                quote_dialog.locator('.form-actions [data-action="download-quote-pdf"]').wait_for(state='visible')
                # performQuoteTransition usa window.confirm() nativo; aceptarlo explícitamente en cada transición.
                page.once('dialog', lambda dialog: dialog.accept())
                quote_dialog.locator('[data-quote-transition="issue"]').click()
                quote_dialog.locator('[data-quote-transition="revise"]').wait_for(state='visible')
                issued_quote = api(base, f'/api/quotes/{qa_quote["id"]}')['quote']
                assert issued_quote['status'] == 'issued'
                page.once('dialog', lambda dialog: dialog.accept())
                quote_dialog.locator('[data-quote-transition="revise"]').click()
                quote_dialog.locator('#modal-title:has-text("· v2")').wait_for(state='visible')
                history_pdf_buttons = quote_dialog.locator('.quote-history-item [data-action="download-quote-pdf"]')
                assert history_pdf_buttons.count() == 2
                # Verificar que cada versión histórica devuelve un PDF válido sin alterar estado ni versión.
                for version_num in (1, 2):
                    with urllib.request.urlopen(f'{base}/api/quotes/{qa_quote["id"]}/pdf?version={version_num}', timeout=15) as pdf_resp:
                        assert pdf_resp.status == 200
                        assert pdf_resp.headers.get('Content-Type') == 'application/pdf'
                        assert pdf_resp.read(5) == b'%PDF-'
                qa_quote_after = api(base, f'/api/quotes/{qa_quote["id"]}')['quote']
                assert qa_quote_after['status'] == 'draft'
                assert qa_quote_after['currentVersion'] == 2
                quote_dialog.get_by_role('button', name='Cerrar').click()
                quote_dialog.wait_for(state='detached')

                # Fase 2D — Documentación por proyectos, búsqueda, subida preseleccionada y formulario simplificado.
                page.locator('[data-nav="/documentacion"]').click()
                page.wait_for_selector('#document-project-search')
                assert page.locator('.document-project-card').count() >= 2
                page.screenshot(path=QA_DIR / 'desktop-documentacion-proyectos.png', full_page=True)

                # Búsqueda por proyecto (insensible a mayúsculas/tildes) y sin coincidencias.
                page.locator('#document-project-search').fill('proyecto combinado ui')
                assert page.locator('.document-project-card').count() == 1
                page.locator('#document-project-search').fill('no-existe-zzz')
                assert page.locator('.document-project-card').count() == 0
                page.wait_for_selector('text=Sin coincidencias')

                # Búsqueda por cliente y apertura de proyecto sin documentos.
                page.locator('#document-project-search').fill(clients[0]['name'].lower())
                assert page.locator('.document-project-card').count() >= 1
                page.locator('#document-project-search').fill('')
                page.locator(f'[data-action="open-project-documents"][data-id="{active_project["id"]}"]').click()
                page.wait_for_selector('text=Sin documentos en este proyecto')
                page.get_by_role('button', name='Subir primer documento').click()

                # Proyecto y cliente preseleccionados; campos Importe y Número externo eliminados visualmente.
                page.locator('#document-form').wait_for(state='visible')
                assert page.locator('#document-client').input_value() == active_project['clientId']
                assert page.locator('#document-project').input_value() == active_project['id']
                assert page.locator('#document-form input[name="externalNumber"]').count() == 0
                assert page.locator('#document-form input[name="amount"]').count() == 0
                page.locator('#document-form select[name="category"]').select_option('Entrega')
                page.locator('#document-form select[name="source"]').select_option('hortelano')
                page.locator('#document-form input[name="documentDate"]').fill(today.isoformat())
                test_pdf = tmp / 'contrato-qa.pdf'
                test_pdf.write_bytes(b'%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n')
                page.locator('#document-form input[name="file"]').set_input_files(str(test_pdf))
                page.locator('#document-form button[type="submit"]').click()
                page.locator('#document-form').wait_for(state='detached')
                page.wait_for_selector('text=contrato-qa.pdf')
                page.screenshot(path=QA_DIR / 'desktop-documentacion-archivo.png', full_page=True)

                ws_after_upload = api(base, '/api/workspace')
                uploaded_doc = next(doc for doc in ws_after_upload['documents'] if doc['name'] == 'contrato-qa.pdf')
                assert uploaded_doc['clientId'] == clients[0]['id']
                assert uploaded_doc['projectId'] == active_project['id']
                assert uploaded_doc['category'] == 'Entrega'
                assert uploaded_doc['source'] == 'hortelano'
                assert uploaded_doc['documentDate'] == today.isoformat()
                assert uploaded_doc['contentType'] == 'application/pdf'
                assert (document_dir / uploaded_doc['localFilename']).is_file()

                # Al volver al listado de proyectos se actualiza el contador del proyecto.
                page.get_by_role('button', name='← Volver a proyectos').click()
                active_card = page.locator('.document-project-card').filter(has=page.locator(f'[data-id="{active_project["id"]}"]'))
                assert '1 documento' in (active_card.text_content() or '')

                # Fase 3A + 3B — Administración: conservar borrador al subir logo y personalizar encabezado del dashboard.
                page.locator('[data-nav="/administracion"]').click()
                page.wait_for_selector('#issuer-profile-form')
                assert page.locator('#issuer-profile-form input[name="companyName"]').input_value() == ''
                page.locator('#issuer-profile-form input[name="personalName"]').fill('Elena Ruiz')
                page.locator('#issuer-profile-form input[name="companyName"]').fill('Estudio Sur QA')
                page.locator('#issuer-profile-form input[name="email"]').fill('elena@example.test')
                page.locator('#issuer-profile-form input[name="website"]').fill('https://example.test')
                assert page.locator('#issuer-unsaved-badge').is_visible()

                # Subir un logotipo válido NO debe borrar los campos sin guardar del formulario.
                test_logo = tmp / 'logo-qa.png'
                test_logo.write_bytes(bytes([
                    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
                    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
                    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
                    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
                    0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
                    0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
                    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
                    0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
                    0x42, 0x60, 0x82
                ]))
                page.locator('#issuer-logo-input').set_input_files(str(test_logo))
                page.wait_for_selector('#toast-root:has-text("Logotipo corporativo actualizado.")')
                assert page.locator('#issuer-profile-form input[name="personalName"]').input_value() == 'Elena Ruiz'
                assert page.locator('#issuer-profile-form input[name="companyName"]').input_value() == 'Estudio Sur QA'
                assert page.locator('#issuer-profile-form input[name="email"]').input_value() == 'elena@example.test'
                assert page.locator('#issuer-profile-form input[name="website"]').input_value() == 'https://example.test'
                assert page.locator('#issuer-unsaved-badge').is_visible()
                assert page.locator('#issuer-logo-preview img').is_visible()

                page.locator('#issuer-profile-form button[type="submit"]').click()
                page.wait_for_selector('#toast-root:has-text("Perfil de usuario y empresa guardado.")')
                assert not page.locator('#issuer-unsaved-badge').is_visible()
                page.locator('[data-logo-bg="dark"]').click()
                assert 'is-dark' in (page.locator('#issuer-logo-preview').get_attribute('class') or '')
                page.locator('[data-logo-bg="light"]').click()
                assert 'is-dark' not in (page.locator('#issuer-logo-preview').get_attribute('class') or '')
                page.locator('#issuer-profile-form input[name="website"]').fill('javascript:alert(1)')
                page.locator('#issuer-profile-form button[type="submit"]').click()
                page.wait_for_selector('[data-field-error="website"]:not([hidden])')
                assert api(base, '/api/settings/issuer')['issuerProfile']['companyName'] == 'Estudio Sur QA'

                # Fase 3B — Dashboard muestra identidad empresarial; sidebar/topbar/footer conservan IOD CORE.
                page.get_by_role('complementary', name='Navegación principal').locator('[data-nav="/inicio"]').click()
                page.wait_for_selector('.home-tenant-lockup h1:has-text("Estudio Sur QA")')
                assert page.locator('.home-tenant-logo').is_visible()
                assert 'IOD CORE' in (page.locator('.topbar-brand-title').text_content() or '')
                assert 'IOD CORE' in (page.locator('.app-footer').text_content() or '')

                # Volver a Administración y comprobar persistencia tras recarga.
                page.locator('[data-nav="/administracion"]').click()
                page.wait_for_selector('#issuer-profile-form')

                # Cancelar no borra; frase exacta bloquea el botón hasta coincidir.
                before_reset = api(base, '/api/workspace')
                page.get_by_role('button', name='Restablecer programa').last.click()
                reset_submit = page.locator('#reset-submit')
                assert reset_submit.is_disabled()
                page.locator('#reset-confirmation').fill('RESETEAR')
                assert reset_submit.is_disabled()
                page.get_by_role('button', name='Cancelar').click()
                after_cancel = api(base, '/api/workspace')
                assert len(after_cancel['clients']) == len(before_reset['clients'])
                assert len(after_cancel['projects']) == len(before_reset['projects'])

                page.get_by_role('button', name='Restablecer programa').last.click()
                page.locator('#reset-confirmation').fill('RESETEAR HORTELANO')
                assert reset_submit.is_enabled()
                reset_submit.click()
                page.wait_for_selector('text=Restablecimiento completado')
                clean = api(base, '/api/workspace')
                for key in ['clients', 'projects', 'tasks', 'documents', 'budgetLines', 'notificationStates']:
                    assert clean[key] == [], (key, clean[key])
                assert clean['demo'] is False
                assert not any(backup_dir.iterdir())
                assert not any(document_dir.iterdir())
                assert page.locator('.metric-card').first.locator('strong').text_content() == '0'

                # Vista móvil: logotipo completo en el panel, cabecera y foco utilizable en 390×844 y 360×800.
                def wait_for_sidebar_box(target_page, predicate: str) -> dict:
                    target_page.wait_for_function(
                        """check => {
                          const el = document.querySelector('.sidebar');
                          if (!el) return false;
                          const rect = el.getBoundingClientRect();
                          if (check === 'open') return Math.abs(rect.left) <= 0.5;
                          if (check === 'closed') return rect.right <= 0.5;
                          return false;
                        }""",
                        arg=predicate,
                        timeout=5000
                    )
                    return target_page.locator('.sidebar').bounding_box()

                for width, height, save_shots in ((390, 844, True), (360, 800, False)):
                    mobile = browser.new_page(viewport={'width': width, 'height': height}, locale='es-ES')
                    mobile_errors: list[str] = []
                    mobile.on('console', lambda message: mobile_errors.append(message.text) if message.type == 'error' else None)
                    mobile.on('pageerror', lambda error: mobile_errors.append(str(error)))
                    prepare_page(mobile, ROOT, base, '/clientes')
                    wait_for_sidebar_box(mobile, 'closed')
                    mobile.locator('[data-toggle-sidebar]').click()
                    sidebar_box = wait_for_sidebar_box(mobile, 'open')
                    assert sidebar_box and sidebar_box['x'] >= -0.5 and sidebar_box['x'] + sidebar_box['width'] <= width + 0.5, (width, sidebar_box)
                    assert_logo(mobile)
                    assert mobile.locator('.sidebar-logo').is_visible()
                    if save_shots:
                        mobile.screenshot(path=QA_DIR / 'mobile-clientes-menu.png', full_page=True)
                    mobile.keyboard.press('Escape')
                    wait_for_sidebar_box(mobile, 'closed')
                    assert mobile.locator('.area-header h1').text_content() == 'CLIENTES'
                    assert mobile.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1')
                    topbar_mobile = mobile.evaluate("""() => {
                      const bar = document.querySelector('.topbar').getBoundingClientRect();
                      const left = document.querySelector('.topbar-left').getBoundingClientRect();
                      const brand = document.querySelector('.topbar-brand').getBoundingClientRect();
                      const right = document.querySelector('.notifications-wrap').getBoundingClientRect();
                      const logo = document.querySelector('.topbar-brand-logo');
                      const sub = document.querySelector('.topbar-brand-subtitle');
                      return {
                        centerDelta: Math.abs((brand.left + brand.width / 2) - (bar.left + bar.width / 2)),
                        overlapLeft: brand.left < left.right - 0.5,
                        overlapRight: brand.right > right.left + 0.5,
                        logoOk: Boolean(logo && logo.naturalWidth > 0 && logo.naturalHeight > 0),
                        subtitleHidden: Boolean(sub && getComputedStyle(sub).display === 'none')
                      };
                    }""")
                    assert topbar_mobile['centerDelta'] <= 2, (width, topbar_mobile)
                    assert not topbar_mobile['overlapLeft'] and not topbar_mobile['overlapRight'], (width, topbar_mobile)
                    assert topbar_mobile['logoOk'] and topbar_mobile['subtitleHidden'], (width, topbar_mobile)
                    if save_shots:
                        mobile.screenshot(path=QA_DIR / 'mobile-clientes.png', full_page=True)
                    assert not mobile_errors, mobile_errors
                    mobile.close()

                assert not console_errors, console_errors
                browser.close()
            print(json.dumps({
                'result': 'ok',
                'screenshots': [str(QA_DIR / 'desktop-inicio.png'), str(QA_DIR / 'mobile-clientes-menu.png'), str(QA_DIR / 'mobile-clientes.png')]
            }, ensure_ascii=False, indent=2))
        finally:
            process.terminate()
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()


if __name__ == '__main__':
    main()
