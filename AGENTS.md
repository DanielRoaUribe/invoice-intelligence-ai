# Invoice Intelligence AI — Engineering Guide

## Project scope and current phase

Invoice Intelligence AI is an enterprise accounts-payable automation platform. It ingests invoice records, purchase orders, and goods receipts from enterprise systems; processes them through a reproducible ETL pipeline; performs three-way matching; detects financial discrepancies; and presents grounded, AI-assisted financial insights.

The repository is currently in its initialization phase. Do not scaffold applications, install dependencies, create deployment resources, or introduce application code unless the current task explicitly asks for it.

## Target repository architecture

Use an npm-workspaces monorepo with this intended layout:

```text
apps/
  web/                 Next.js + React frontend
  api/                 NestJS backend
packages/
  shared/              Shared TypeScript types, contracts, and utilities
etl/                   Python + Pandas ETL pipeline
data/
  raw/                 Fictional source datasets only
  processed/           Reproducible processed datasets
docs/                  Architecture, API, data, and operational documentation
```

### Component responsibilities

- `apps/web` owns user-facing workflows, display state, accessibility, and API consumption. It must not contain financial decision logic or directly access the database.
- `apps/api` is the system of record for validation, authorization, matching, discrepancy detection, approval workflows, audit logging, AI orchestration, and database access.
- `packages/shared` contains stable cross-boundary contracts and domain types. Keep it framework-neutral; do not put NestJS controllers, React components, database clients, or environment-specific code here.
- `etl` owns source extraction, validation, normalization, deduplication, and loading preparation. ETL jobs must be deterministic, idempotent, observable, and safe to rerun.
- `data/raw` and `data/processed` contain only approved fictional or sanitized data. Never place production data, credentials, or sensitive personal/financial information in the repository.
- `docs` explains architectural choices, data contracts, operational procedures, and API behavior.

### Service boundaries and data flow

1. Source datasets enter the ETL pipeline.
2. ETL validates and normalizes data into explicit, versioned schemas and records run metadata.
3. The backend persists and queries authoritative business data through Prisma and PostgreSQL.
4. Backend services execute three-way matching and discrepancy analysis using exact monetary values.
5. The frontend consumes documented backend APIs; it never bypasses backend controls.
6. AI features receive narrowly scoped, validated database-derived context and return advisory insights. They cannot execute SQL or mutate financial records.

## Technology choices

- Frontend: Next.js, React, TypeScript, Tailwind CSS, shadcn/ui, and Recharts.
- Backend: NestJS and TypeScript.
- Persistence: PostgreSQL with Prisma.
- Data engineering: Python and Pandas.
- API documentation: Swagger / OpenAPI.
- AI: Gemini API only through a backend abstraction layer.
- Delivery: Git/GitHub; expected deployment targets are Vercel, Render, and Supabase.

Do not substitute tools or add dependencies without a concrete requirement and justification.

## TypeScript and coding conventions

- Enable and maintain TypeScript `strict` mode everywhere it applies.
- Prefer explicit types at public module, API, and package boundaries. Avoid `any`; use `unknown` for untrusted values and narrow it through validation.
- Use clear, domain-focused names: `Invoice`, `PurchaseOrder`, `GoodsReceipt`, `MatchResult`, `Discrepancy`, and `Approval` are preferable to vague names such as `data` or `item`.
- Keep modules focused. Favor small composable functions and services over broad utility files.
- Do not duplicate cross-boundary types; establish shared contracts in `packages/shared` when both frontend and backend require them.
- Follow the conventions established by the relevant framework once it is initialized. Use the repository formatter, linter, and test configuration rather than ad-hoc alternatives.
- Document non-obvious business rules, financial invariants, and externally visible decisions. Avoid comments that merely restate code.

### Backend conventions

- Structure NestJS by domain modules. Each module owns its controller(s), service(s), DTOs, persistence integration, and tests as appropriate.
- Controllers are thin: authenticate/authorize, validate DTOs, call services, and translate responses. Business rules belong in services or dedicated domain components.
- Access PostgreSQL through Prisma. Do not add direct database clients or raw SQL unless a later, reviewed requirement requires it.
- Validate all external input at API, ETL, configuration, and provider boundaries. DTOs and schemas must reject invalid, malformed, or unexpected data.
- Use centralized exception filtering/error handling. Return safe, consistent client errors and log sufficient structured diagnostic context without exposing secrets.
- Document public endpoints, inputs, outputs, errors, authentication requirements, and examples in Swagger/OpenAPI as endpoints are added.
- Critical domain logic—especially matching, discrepancy calculation, approvals, and authorization—requires unit tests.

### Frontend conventions

- Use TypeScript components and accessible semantic HTML.
- Build UI from Tailwind CSS and shadcn/ui primitives; avoid bespoke styling systems unless necessary.
- Use Recharts only for charts whose data is supplied by validated backend APIs.
- Treat backend responses and route/query input as untrusted until typed and validated.
- Do not expose secrets, provider credentials, privileged business logic, or unrestricted database capabilities to the browser.

### Python ETL conventions

- Use explicit, typed or schema-validated record models where practical; validate input and output schemas at pipeline boundaries.
- Make every job reproducible: version input assumptions, use deterministic transformations, and record source identifiers, run timestamps, record counts, and failures.
- Make jobs idempotent: rerunning the same input must not duplicate or corrupt results.
- Separate extraction, transformation, validation, and loading responsibilities. Keep transformation functions testable and avoid hidden state.
- Treat raw inputs as immutable. Write derived artifacts only to designated processed locations through an explicit, reviewable process.

## Financial and business invariants

- Use `Decimal` for all monetary values and calculations in TypeScript. Store amounts in suitable PostgreSQL numeric/decimal columns and preserve currency explicitly.
- Never use JavaScript `number` arithmetic or floating-point calculations for money, tax, tolerance checks, totals, or approvals.
- Define rounding mode, scale, currency handling, and matching tolerances explicitly in the domain layer; do not scatter them across controllers or UI components.
- Three-way matching must compare invoice lines, purchase-order lines, and goods-receipt lines using validated identifiers and documented tolerances.
- Financial approvals are state-changing backend operations only. Validate authorization, allowed state transitions, required evidence, and exact amounts before committing.
- Record important business actions in an immutable-style audit log, including actor, action, affected entity, timestamp, relevant before/after state, and correlation/request identifier where available.

## Security, privacy, and AI controls

- Store secrets exclusively in environment variables or approved platform secret stores. Provide sanitized example environment files only when requested.
- Never commit API keys, passwords, connection strings, tokens, certificates, credentials, or real secrets. Never print them in logs, error responses, tests, documentation, or commits.
- Validate and sanitize all external inputs, including request payloads, query parameters, file imports, ETL source data, environment configuration, and AI/provider responses.
- Apply authentication and authorization in the backend before exposing tenant- or role-sensitive data and before any state change.
- Use least privilege for database, deployment, and third-party provider access.
- Use structured logs with correlation identifiers and safe metadata. Redact credentials, access tokens, personal data, and sensitive financial values when logging is not essential.
- AI access must be encapsulated behind a backend interface so the provider can be controlled, tested, and replaced.
- Ground AI prompts exclusively in scoped, validated information retrieved by backend services. Identify AI output as advisory and validate it before any use in the product.
- Never grant an AI model database credentials, arbitrary SQL execution, unrestricted tool access, or authority to approve, alter, or delete financial records.
- Defend provider integrations against prompt injection: constrain inputs, limit context, validate outputs against schemas, and ensure user-supplied text cannot broaden the model's authority.

## Quality, testing, and observability

- Add unit tests alongside critical business logic as it is implemented. At minimum, cover monetary calculations, matching rules, discrepancy detection, approval state transitions, validation, and AI-context access controls.
- Run the relevant formatter, lint checks, type checks, and tests after a change when project tooling exists. Report failures truthfully; do not hide, delete, or weaken tests to make a command pass.
- Use structured logging in backend and ETL code. Log operational events, failures, and audit-relevant action metadata in a format suitable for aggregation.
- Keep API specifications and documentation synchronized with implemented behavior.

## Development workflow

1. Inspect the relevant existing files and repository state before editing. Respect uncommitted work and do not overwrite it without explaining why.
2. Work incrementally and keep each change narrowly scoped to the active request.
3. Prefer the simplest maintainable design that satisfies the documented architecture and invariants.
4. Avoid unnecessary dependencies, broad refactors, generated artifacts, and unrelated formatting changes.
5. Explain material architectural decisions and assumptions in the task handoff or accompanying documentation.
6. Run proportionate verification after implementation and report the exact outcome, including any failures or commands that could not run.
7. Before committing or proposing a merge, review changed files for accidental secrets, unsafe logs, data samples, and unintended generated output.

## Change safety rules

- Do not initialize Next.js, NestJS, Prisma, npm workspaces, databases, deployment configuration, or dependencies unless explicitly requested.
- Do not modify system configuration or install tools/packages without explicit authorization.
- Do not delete, overwrite, or migrate data without a confirmed scope and a recoverable plan.
- Preserve existing user work. If repository state conflicts with a requested change, stop and explain the conflict rather than guessing.
- Treat this file as the root engineering contract. More-specific `AGENTS.md` files may add local instructions, but cannot weaken the financial, security, and workflow requirements above.
