# GT Underground Container Operations

Mobile-first feedback alpha for coordinating underground garbage-container work in Tbilisi between:

- Gio / GT administration
- GT Service
- Tbilservice office
- Tbilservice inspection

Live feedback site: [gt-underground-feedback.andromur2404.chatgpt.site](https://gt-underground-feedback.andromur2404.chatgpt.site)

## What the alpha demonstrates

The application models the operational flow from street inspection through service verification, material planning, purchase approval, repair routing, evidence capture, and final acceptance.

GT Service is treated as one fixed two-person team. Field work is route-first: the team moves through ordered systems on a street and completes the requested repair part or related set of parts at each checkpoint. A route can end early for neutral operational reasons such as weather, access, safety, missing materials, tools, daylight, or instruction, without losing completed work.

The interface provides four role-specific logins. Gio is the only administrator and can inspect every departmental view. Passwords and hosted runtime secrets are deliberately not committed to this repository.

## Technology

- Next.js App Router, React, and TypeScript
- Vinext/Vite for the current Sites-hosted alpha
- Drizzle ORM with D1 for hosted demo persistence
- Private object storage for hosted demo media
- PostgreSQL schema and AWS-oriented production architecture included for the later production build

See [`docs/architecture.md`](docs/architecture.md) for the proposed production boundaries, PostgreSQL model, media lifecycle, offline behavior, and AWS deployment direction.

## Run locally

Requirements: Node.js 22 or newer.

```bash
npm install
copy .env.example .env.local
npm run dev
```

On macOS or Linux, replace the `copy` command with:

```bash
cp .env.example .env.local
```

Set the four local department passwords and a long random session secret in `.env.local`. Do not commit that file.

Useful checks:

```bash
npm test
npm run typecheck
npm run build
```

## Current status

This repository is a clickable feedback alpha intended for Gio and the departments to explore with disposable demo data. It is not yet the production system for real jobs or irreplaceable field videos.

Before production use, the remaining work includes completing all post-service departmental transitions, moving the full operational model into PostgreSQL transactions, strengthening material-readiness rules, implementing durable offline video uploads, adding end-to-end authorization and workflow tests, and configuring the AWS plus local-archive media lifecycle described in the architecture document.

## AI handoff

When asking an AI coding assistant to continue the project, provide this repository and ask it to read these files first:

1. `README.md`
2. `docs/architecture.md`
3. `database/schema.sql`
4. `src/lib/server/state-store.ts`
5. `src/components/service-route-workspace.tsx`
6. `tests/domain/service-route.test.ts`

The core product constraint is to minimize taps and typing for the single GT Service field team while preserving clear, auditable communication between all four roles.
