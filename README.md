# Invoice Intelligence AI

Invoice Intelligence AI is an enterprise accounts-payable automation platform for normalizing financial source data, performing three-way matching, identifying discrepancies, and presenting grounded financial insights.

## Repository layout

```text
apps/web          Next.js frontend
apps/api          NestJS REST API
packages/shared   Framework-neutral shared contracts
etl               Reproducible Python data pipeline
data/raw          Fictional source datasets
data/processed    Derived, reproducible datasets
docs              Technical and operational documentation
```

## Prerequisites

- Node.js 20.9 or later
- npm 10 or later

## Setup

Install all workspace dependencies from the repository root:

```bash
npm install
```

On Windows systems where PowerShell blocks `npm.ps1`, use `npm.cmd` in place of `npm`.

## Development

```bash
npm run dev:web
npm run dev:api
```

The frontend runs on its Next.js development port. The API health check is available at `GET /api/health` on the API port.

## Verification

```bash
npm run lint:web
npm run lint:api
npm run build:web
npm run build:api
```

Review [AGENTS.md](AGENTS.md) before contributing. It defines the repository's architecture, financial rules, security requirements, and workflow.
