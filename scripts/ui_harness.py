"""Playwright harness that runs the browser UI without local browser navigation.

The managed Chromium available in this environment blocks every Page.goto request.
The harness therefore loads the real CSS and ES modules into about:blank and proxies
fetch calls to the temporary local Hortelano server through a Playwright binding.
"""
from __future__ import annotations

import base64
import re
import urllib.error
import urllib.parse
import urllib.request
import weakref
from pathlib import Path

_QA_FETCH_TARGETS: weakref.WeakKeyDictionary = weakref.WeakKeyDictionary()


def _proxy_fetch(base: str, url: str, options: dict | None = None) -> dict:
    options = options or {}
    parsed = urllib.parse.urlsplit(url)
    path = parsed.path or '/'
    if parsed.query:
        path += f'?{parsed.query}'
    data = options.get('body')
    body_base64 = options.get('bodyBase64')
    if isinstance(body_base64, str):
        data = base64.b64decode(body_base64)
    elif isinstance(data, str):
        data = data.encode('utf-8')
    elif data is not None:
        raise ValueError('QA fetch only supports textual or base64 request bodies.')
    headers = {str(key): str(value) for key, value in (options.get('headers') or {}).items()}
    request = urllib.request.Request(
        f'{base}{path}', data=data, method=options.get('method', 'GET'), headers=headers
    )
    try:
        response = urllib.request.urlopen(request, timeout=15)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        body = response.read()
        return {
            'status': response.status,
            'headers': {key: value for key, value in response.headers.items()},
            'bodyBase64': base64.b64encode(body).decode('ascii')
        }


def _qa_app_source(source: str, full_logo_data_uri: str, mark_data_uri: str, empty_mark_data_uri: str) -> str:
    old_route = """function routeInfo() {
  let pathname = window.location.pathname;
  if (pathname === '/' || pathname === '/resumen') {
    pathname = '/inicio';
    window.history.replaceState({}, '', `${pathname}${window.location.search}`);
  }
  const match = MENU.find((item) => item.path === pathname);
  return { view: match?.id || 'inicio', params: new URLSearchParams(window.location.search) };
}"""
    new_route = """function routeInfo() {
  let pathname = window.__HORTELANO_QA_ROUTE__.pathname;
  if (pathname === '/' || pathname === '/resumen') {
    pathname = '/inicio';
    window.__HORTELANO_QA_ROUTE__.pathname = pathname;
  }
  const match = MENU.find((item) => item.path === pathname);
  return { view: match?.id || 'inicio', params: new URLSearchParams(window.__HORTELANO_QA_ROUTE__.search || '') };
}"""
    if old_route not in source:
        raise RuntimeError('No se encontró routeInfo para preparar la prueba UI.')
    source = source.replace(old_route, new_route)

    old_history = """  if (options.replace) window.history.replaceState({}, '', path);
  else window.history.pushState({}, '', path);"""
    new_history = """  const qaUrl = new URL(path, 'https://hortelano.invalid');
  window.__HORTELANO_QA_ROUTE__ = { pathname: qaUrl.pathname, search: qaUrl.search };"""
    if old_history not in source:
        raise RuntimeError('No se encontró la navegación para preparar la prueba UI.')
    source = source.replace(old_history, new_history)
    source = source.replace(
        "window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);",
        "window.__HORTELANO_QA_ROUTE__.search = query ? `?${query}` : '';"
    )
    source = source.replace('${escapeHtml(BRAND.assets.logoLight)}', full_logo_data_uri)
    source = source.replace('${escapeHtml(BRAND.assets.markDark)}', empty_mark_data_uri)
    if not source.rstrip().endswith('initialize();'):
        raise RuntimeError('No se encontró la inicialización de la aplicación.')
    return re.sub(
        r'initialize\(\);\s*$',
        'window.__HORTELANO_QA_READY__ = initialize();',
        source
    )


def _create_module_blob(page, module_path: Path, replacements: dict[str, str] | None = None, transform=None) -> str:
    source = module_path.read_text(encoding='utf-8')
    for specifier, blob_url in (replacements or {}).items():
        source = source.replace(f"'{specifier}'", f"'{blob_url}'")
        source = source.replace(f'"{specifier}"', f'"{blob_url}"')
    if transform:
        source = transform(source)
    return page.evaluate(
        "source => URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))",
        source
    )


def prepare_page(page, root: Path, base: str, initial_path: str) -> None:
    """Load the real frontend into an about:blank Playwright page."""
    target = _QA_FETCH_TARGETS.get(page)
    if target is None:
        target = {'base': base}
        _QA_FETCH_TARGETS[page] = target
        page.expose_binding(
            '__qaFetch',
            lambda _source, url, options=None, current=target: _proxy_fetch(current['base'], url, options)
        )
    else:
        target['base'] = base
    css = (root / 'public' / 'styles.css').read_text(encoding='utf-8')
    for icon_path in sorted((root / 'src' / 'client' / 'icons').glob('*.svg')):
        encoded = base64.b64encode(icon_path.read_bytes()).decode('ascii')
        css = css.replace(f'/client/icons/{icon_path.name}', f'data:image/svg+xml;base64,{encoded}')
    html = (
        '<!doctype html><html lang="es"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        f'<title>IOD CORE — Management Platform</title><style>{css}</style></head>'
        '<body><div id="app"></div></body></html>'
    )
    page.set_content(html)
    page.evaluate(
        """path => {
          window.__HORTELANO_QA_ROUTE__ = { pathname: path, search: '' };
          window.fetch = async (input, init = {}) => {
            const headers = {};
            new Headers(init.headers || {}).forEach((value, key) => { headers[key] = value; });
            let body = typeof init.body === 'string' ? init.body : null;
            let bodyBase64 = null;
            if (init.body instanceof FormData) {
              const encoded = new Response(init.body);
              const contentType = encoded.headers.get('content-type');
              if (contentType) headers['content-type'] = contentType;
              const bytes = new Uint8Array(await encoded.arrayBuffer());
              let binary = '';
              for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
              bodyBase64 = btoa(binary);
              body = null;
            }
            const result = await window.__qaFetch(
              typeof input === 'string' ? input : input.url,
              { method: init.method || 'GET', headers, body, bodyBase64 }
            );
            const binary = atob(result.bodyBase64);
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
            return new Response(bytes, { status: result.status, headers: result.headers });
          };
        }""",
        initial_path
    )

    full_logo_bytes = (root / 'public' / 'assets' / 'iod-mng.png').read_bytes()
    full_logo_data_uri = f"data:image/png;base64,{base64.b64encode(full_logo_bytes).decode('ascii')}"
    mark_bytes = (root / 'public' / 'assets' / 'iod-logo-white.png').read_bytes()
    mark_data_uri = f"data:image/png;base64,{base64.b64encode(mark_bytes).decode('ascii')}"
    empty_mark_bytes = (root / 'public' / 'assets' / 'iod-logo.png').read_bytes()
    empty_mark_data_uri = f"data:image/png;base64,{base64.b64encode(empty_mark_bytes).decode('ascii')}"

    brand = _create_module_blob(page, root / 'src/shared/brand.js')
    text = _create_module_blob(page, root / 'src/shared/text.js')
    constants = _create_module_blob(page, root / 'src/shared/constants.js')
    api_module = _create_module_blob(page, root / 'src/client/api.js')
    fmt = _create_module_blob(page, root / 'src/client/format.js', {'../shared/text.js': text})
    analytics = _create_module_blob(page, root / 'src/shared/analytics.js', {
        './brand.js': brand, './text.js': text
    })
    alerts = _create_module_blob(page, root / 'src/shared/alerts.js', {'./text.js': text})
    projects = _create_module_blob(page, root / 'src/shared/projects.js', {'./text.js': text})
    issuer = _create_module_blob(page, root / 'src/shared/issuer.js', {'./text.js': text})
    chart = _create_module_blob(page, root / 'src/client/chart.js', {
        '../shared/brand.js': brand, '../shared/text.js': text, './format.js': fmt
    })
    app = _create_module_blob(page, root / 'src/client/app.js', {
        '../shared/brand.js': brand,
        '../shared/analytics.js': analytics,
        '../shared/alerts.js': alerts,
        '../shared/projects.js': projects,
        '../shared/issuer.js': issuer,
        '../shared/text.js': text,
        '../shared/constants.js': constants,
        './api.js': api_module,
        './chart.js': chart,
        './format.js': fmt
    }, transform=lambda value: _qa_app_source(value, full_logo_data_uri, mark_data_uri, empty_mark_data_uri))
    page.evaluate('async url => { await import(url); await window.__HORTELANO_QA_READY__; }', app)


def qa_route(page) -> str:
    return page.evaluate(
        "() => `${window.__HORTELANO_QA_ROUTE__.pathname}${window.__HORTELANO_QA_ROUTE__.search || ''}`"
    )
