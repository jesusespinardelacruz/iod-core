"""Capture clean desktop screenshots of the synthetic iod-core-public demo.

Run from the root of iod-core-public with Python 3 + Playwright installed:
    python3 scripts/capture-screenshots.py
"""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / 'docs' / 'screenshots'
sys.path.insert(0, str(ROOT / 'scripts'))
from ui_harness import prepare_page  # noqa: E402


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return int(sock.getsockname()[1])


def wait_for(url: str, process: subprocess.Popen) -> None:
    deadline = time.time() + 15
    while time.time() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f'Demo server exited with code {process.returncode}.')
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except OSError:
            time.sleep(0.1)
    raise RuntimeError('Demo server did not start in time.')


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='iod-core-shots-') as tmp_name:
        tmp = Path(tmp_name)
        data_file = tmp / 'data' / 'workspace.json'
        backup_dir = tmp / 'data' / 'backups'
        document_dir = tmp / 'storage' / 'documents'
        issuer_dir = tmp / 'storage' / 'issuer'
        port = free_port()
        env = {
            **os.environ,
            'HOST': '127.0.0.1',
            'PORT': str(port),
            'DATA_FILE': str(data_file),
            'BACKUP_DIR': str(backup_dir),
            'DOCUMENT_DIR': str(document_dir),
            'ISSUER_DIR': str(issuer_dir),
            'MUNICIPALITIES_CACHE_FILE': str(ROOT / 'data' / 'reference' / 'municipalities-ine-2026.json'),
        }
        subprocess.run(['node', str(ROOT / 'scripts' / 'seed-demo.mjs')], cwd=ROOT, env=env, check=True)
        process = subprocess.Popen(
            ['node', str(ROOT / 'server.mjs')],
            cwd=ROOT,
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        base = f'http://127.0.0.1:{port}'
        try:
            wait_for(f'{base}/api/health', process)
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch()
                page = browser.new_page(viewport={'width': 1440, 'height': 900}, locale='es-ES')
                views = [
                    ('/inicio', 'dashboard.png'),
                    ('/clientes', 'clients.png'),
                    ('/proyectos', 'projects.png'),
                    ('/presupuestos', 'quotes.png'),
                    ('/documentacion', 'documents.png'),
                    ('/administracion', 'company-profile.png'),
                ]
                for path, filename in views:
                    prepare_page(page, ROOT, base, path)
                    page.evaluate("() => document.querySelectorAll('#toast-root .toast').forEach(el => el.remove())")
                    page.wait_for_timeout(150)
                    page.screenshot(path=OUT_DIR / filename, full_page=True)
                browser.close()
        finally:
            process.terminate()
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()
    print(json.dumps({'saved': sorted(p.name for p in OUT_DIR.glob('*.png'))}, indent=2))


if __name__ == '__main__':
    main()
