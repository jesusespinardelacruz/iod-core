<p align="center">
  <img src="public/assets/iod-mng-black.png" alt="IOD CORE — Management Platform" width="210">
</p>

<h1 align="center">IOD CORE</h1>
<p align="center"><em>Management Platform</em></p>

<p align="center">
  A local-first business management application for organizing clients, projects, tasks, commercial quotes, PDF exports, and project-based documents from a unified interface.
</p>

---

## Overview

**IOD CORE** is a Full Stack portfolio project built with **vanilla JavaScript (ES Modules)**, **Node.js**, **HTML5**, and **CSS3** — with no frontend framework and only **one production dependency** (`pdfkit`).

It addresses the day-to-day operational workflow of a small studio or freelancer: tracking clients and leads, managing project deliverables and budgets, keeping due-date tasks visible, issuing versioned commercial quotes as PDFs, and storing project documents safely on disk.

> **Note:** IOD CORE is a **local, single-user application** (`127.0.0.1:4173`) designed for demonstration and portfolio review. It does not include authentication or multi-user access control and is **not intended to be exposed directly to the public internet**.

---

## Key Features

- **Dashboard & KPIs:** At-a-glance metrics (clients, active projects, pending quotes, pending tasks, project budgets), interactive navigation cards, activity chart, and customizable company branding.
- **Clients, Projects & Tasks:** Full CRUD workflows with relational integrity checks (preventing cross-client project associations and blocking project reassignment when linked resources exist).
- **Commercial Quotes & PDF Generation:** Multi-line quotes with catalog items or custom entries, optional VAT and withholding tax calculations, status transitions (`draft` → `issued` → `sent` → `accepted` / `rejected`), version history (`v1`, `v2`, …), and native multipage PDF downloads powered by **PDFKit**.
- **Historical Issuer Preservation:** When a quote version is issued, the configured company profile and a content-addressed copy of its logo are frozen inside that version so future profile edits never alter previously issued PDFs.
- **Project-Based Document Archive:** Documents organized by project with instant case- and accent-insensitive search, preselected project uploads, binary magic-byte validation (PDF, JPG, PNG, WebP), streaming multipart size limits, isolated inline/attachment downloads, and recoverable staged deletion.
- **Due-Date Notifications:** Automatic alerts derived from task priorities and project deadlines, with persistent read and dismiss states (`dismissedAt`) that never delete the underlying record.
- **Company Profile (Administration):** Configurable personal, company, tax, contact, and logo settings stored securely outside `public/`, reflected in both the dashboard header and newly issued PDFs.

---

## Screenshots

Generated from the synthetic demo dataset (`Estudio Norte Demo`):

| Dashboard | Clients |
| :---: | :---: |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Clients](docs/screenshots/clients.png) |

| Projects | Quotes |
| :---: | :---: |
| ![Projects](docs/screenshots/projects.png) | ![Quotes](docs/screenshots/quotes.png) |

| Documents | Company Profile |
| :---: | :---: |
| ![Documents](docs/screenshots/documents.png) | ![Company Profile](docs/screenshots/company-profile.png) |

> To regenerate these screenshots locally from the demo dataset, run `python3 scripts/capture-screenshots.py` after installing Python 3 and Playwright (see [Testing](#testing)).

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Frontend** | Vanilla JavaScript (ES Modules), HTML5, CSS3 (no frameworks, no CSS libraries) |
| **Backend** | Node.js `>= 20` (native `node:http`, `node:fs/promises`, `node:crypto`) |
| **PDF Generation** | [PDFKit](https://pdfkit.org/) `^0.21.0` (only production dependency) |
| **Persistence** | Local JSON file storage (`data/workspace.json`) with backups and atomic writes |
| **Testing** | Node.js Test Runner (`node --test`), HTTP API smoke tests, Python 3 + Playwright UI tests |
| **Version Control** | Git |

---

## Architecture

```mermaid
flowchart LR
  UI["Vanilla JS SPA (src/client/)"] -->|"fetch JSON / FormData"| API["Node.js HTTP Server (server.mjs)"]
  API --> Shared["Shared Models & Validation (src/shared/)"]
  API --> ServerMod["Persistence & PDF Engine (src/server/)"]
  ServerMod --> Data["data/workspace.json"]
  ServerMod --> Docs["storage/documents/"]
  ServerMod --> Issuer["storage/issuer/ & history/"]
```

- `server.mjs` — Native HTTP server, REST-like API endpoints, static file serving, and security headers.
- `src/client/` — SPA views, state management, API client, formatting helpers, and CSS design system.
- `src/shared/` — Reusable domain logic and validation shared by client and server (`alerts.js`, `analytics.js`, `brand.js`, `catalog.js`, `constants.js`, `issuer.js`, `projects.js`, `quotes.js`, `text.js`).
- `src/server/` — Workspace store with recovery logic (`workspace.js`), INE municipality directory (`municipalities.js`), and PDFKit quote generator (`quote-pdf.js`).
- `public/` — Browser-ready static output generated by `npm run build` plus brand assets.
- `scripts/` — Build, static lint, integrity checker (`check-data.mjs`), demo seed (`seed-demo.mjs`), API smoke tests (`smoke-test.mjs`), Playwright UI suite (`ui-test.py`), and screenshot generator (`capture-screenshots.py`).
- `test/` — Unit tests using the built-in Node.js Test Runner.
- `data/` & `storage/` — Local JSON state, backups, uploaded documents, and private issuer logos (all git-ignored except `data/reference/municipalities-ine-2026.json` and `.gitkeep` placeholders).

---

## Installation & Quick Start

**Requirement:** Node.js `>= 20`.

```bash
npm ci
npm run build
npm run seed:demo
npm start
```

Open **`http://127.0.0.1:4173`** in your browser.

- `npm run seed:demo` creates a **100% fictitious** workspace (`Estudio Norte Demo`, synthetic clients, projects, tasks including an overdue alert, two quotes, and one sample PDF).
- For safety, `npm run seed:demo` refuses to overwrite an existing `data/workspace.json`. Use `node scripts/seed-demo.mjs --force` **only** if you intentionally want to reset and regenerate the demo data.

---

## Testing

Run the full Node.js verification suite:

```bash
npm run verify
```

This runs five checks in sequence:
1. `npm run build` — Copies source modules and compiles `public/`.
2. `npm run lint` — Checks JavaScript syntax, trailing whitespace, WCAG contrast ratios, brand constants, icons, and assets (`32` JS files).
3. `npm run test` — Runs **`88` unit tests** covering alerts, analytics, catalog, municipalities, project client-lock rules, quotes/revisions, issuer validation, PDF generation, document security, and crash recovery.
4. `npm run check:data` — Read-only integrity audit of `data/workspace.json`.
5. `npm run test:api` — End-to-end HTTP smoke test against an isolated temporary server and storage directory.

### Optional UI tests (Python 3 + Playwright)

```bash
python3 -m venv .venv
source .venv/bin/activate   # On Windows PowerShell: .venv\Scripts\Activate.ps1
pip install playwright
python3 -m playwright install chromium
npm run test:ui
```

To regenerate the demo screenshots in `docs/screenshots/`:

```bash
python3 scripts/capture-screenshots.py
```

---

## Engineering Highlights

- **Shared validation across client and server:** Rules for projects, quotes, and issuer profiles live in `src/shared/` so UI feedback and API authority never diverge.
- **Binary file verification:** Both documents and corporate logos are validated against file extension, declared MIME type, **and magic bytes** (rejecting SVG, spoofed MIME types, corrupted files, and oversized uploads).
- **Streaming multipart limits:** Upload endpoints count actual received bytes from the request stream instead of trusting `Content-Length`, rejecting oversized requests with `HTTP 413`.
- **Safe deletion & crash recovery:** Deleting a document uses a quarantine staging directory (`.delete-staging`) plus `.meta.json` sidecar manifests so interrupted deletes are deterministically recovered on startup.
- **Immutable quote history:** Issuing a quote freezes its line totals, taxes, client snapshot, and issuer snapshot. Logos are copied by **SHA-256 content hash** into `storage/issuer/history/`, preventing duplication and ensuring replacing or deleting the active logo never alters historical PDFs.
- **Isolated downloads:** Served documents and logos include `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox` to prevent active content execution.
- **Responsive & accessible UI:** Keyboard-accessible controls, visible focus rings, `aria-current="page"` navigation, `@media (hover: hover) and (pointer: fine)` hover guards for touch devices, and `prefers-reduced-motion` support.

---

## Limitations

- Single-user local application listening on `127.0.0.1` with **no authentication or role-based access control**.
- Uses local JSON file persistence rather than a transactional relational database.
- Not designed for direct public internet exposure or multi-tenant deployment.
- No hosted live demo is currently deployed.

---

## Potential Future Improvements

- User authentication, sessions, and role-based permissions.
- Migration from JSON persistence to a transactional database (e.g., PostgreSQL or SQLite).
- Progressive modularization of `src/client/app.js` into per-view modules.
- Structured logging, containerization, and CI automation for a hosted deployment.

---

## Author & License

- **Author:** Jesús Espinar de la Cruz — [GitHub](https://github.com/jesusespinardelacruz)
- **License:** [MIT License](LICENSE) (third-party dependencies such as PDFKit and public reference datasets such as INE municipalities remain subject to their respective licenses/terms).
