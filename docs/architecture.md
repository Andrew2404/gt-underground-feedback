# Underground Container Systems architecture

## Shape of the application

Use a single Next.js application for the first production release, backed by PostgreSQL. The operational scale is modest (hundreds or low thousands of assets); correctness, evidence uploads, auditability, and unreliable field connectivity matter more than distributed-service throughput.

- **Next.js App Router + TypeScript** provides the Georgian responsive UI, role-scoped routes, server-rendered list/detail screens, and a small set of route handlers for mobile synchronization and media callbacks.
- **PostgreSQL is the system of record.** Browser code never connects to it directly. Server-side use should go through one typed query layer and migrations, with a small transaction/service module for each privileged state transition.
- **Four operational accounts** are first-class: Gio (GT administrator), GT service, Tbilservice office, and Tbilservice inspection. The three department accounts are deliberately shared within their department; Gio alone can switch between and inspect all four views. Audit records therefore identify the responsible department account, while device/session metadata supplies additional traceability without asking the two-person service team to identify themselves on every run.
- **Background jobs** handle notifications, SLA escalation, media verification/transcoding callbacks, tender refreshes, and retryable integrations. Jobs should use idempotency keys and a database-backed queue or managed queue, not run inside a page request after its response.

The initial deployment should stay a modular monolith. Domain modules can be separated in code (`assets`, `inspections`, `funding`, `work-orders`, `media`, `inventory`) without creating network boundaries that make transactions and debugging harder.

## Server and database boundary

Only read-only, cacheable queries belong in React Server Components. Mutations go through server actions or route handlers that:

1. authenticate the user and load active department memberships;
2. authorize the requested subject and transition;
3. set `SET LOCAL app.user_id`, `app.request_id`, `app.source_ip`, and `app.user_agent` for the audit trigger;
4. call a guarded database function or execute one explicit transaction;
5. require the client's expected `version` and return HTTP 409 on a stale write;
6. append activity and enqueue notifications only after the domain write succeeds.

Budget reservation, work-order generation, evidence completion, and acceptance must use the transaction-safe functions in `database/schema.sql`. In particular, contract rows are locked while funds are reserved, funded prices are snapshotted, and the append-only ledger prevents historical totals from changing when the catalog changes.

Database permissions should use separate migration-owner and runtime roles. The runtime role should have the minimum table privileges, and `SECURITY DEFINER` function execution should be revoked from `PUBLIC` and granted explicitly. The generic comment/activity subjects are validated in the service layer because PostgreSQL cannot attach one foreign key to several tables.

## Workflow model

Asset condition is separate from workflow state. A system can be operational or out of service while inspection reports, funding allocations, and work orders retain their own guarded histories.

The core flow is:

`Tbilservice street inspection + source video -> GT Service verification route -> Gio material plan/invoice/purchase order -> Tbilservice purchase-order approval -> parts received -> scheduled GT Service repair route -> Tbilservice acceptance -> spent allocation`

Service work is route-first, not system-first. A verification route and a repair route each contain ordered street checkpoints. Every checkpoint references one physical system and one or more requested repair lines. The service team moves down the street applying the selected repair type or related group of types at each applicable system; it does not have to finish every possible repair on one system before moving onward.

A work order can span several field outings. Scheduling creates a planned outing; starting records the fixed GT Service team and device session. An early finish for weather, access, safety, materials, tools, Tbilservice instruction, daylight, or an emergency closes only the current outing. Completed checkpoint lines and uploaded evidence remain final, unresolved lines stay on the same work order, and resuming creates a new outing. The language and reporting are intentionally neutral: early finishes are operational facts, not staff-performance failures.

Material planning is separate from the tender service catalog. A catalog repair line may require several inventory SKUs, or no stock item at all for service-only work such as welding or lubrication. Stock allocations are tied to Gio's invoice; shortages are tied to a purchase order that Tbilservice must approve and GT must receive before the route becomes ready.

Held lines remain reserved and visible on a partially ordered report. Rejected lines release their reservations through an equal and opposite ledger entry. Work-order and acceptance records are append-oriented; important decisions are never implemented by deleting observations.

Tender and contract records are deliberately separate. A tender may have documents, lots, amendments, and more than one contract. Contract-specific price rows snapshot the commercial schedule used for funding and billing.

## Media adapter

Store bytes outside PostgreSQL in a private object store. PostgreSQL stores only `media_assets` metadata and typed evidence links.

Define a narrow server-side adapter so storage can change without touching domain code:

```ts
interface MediaStore {
  createUpload(input: CreateUpload): Promise<{ objectKey: string; uploadUrl: string; expiresAt: Date }>;
  completeUpload(input: CompleteUpload): Promise<{ size: number; sha256: string; mimeType: string }>;
  createDownloadUrl(objectKey: string, ttlSeconds: number): Promise<string>;
  deleteObject(objectKey: string): Promise<void>;
}
```

Use Amazon S3 in production and a local implementation for development. Object keys should be opaque and tenant-scoped; database IDs may appear in prefixes but original filenames should not. Buckets stay private, downloads use short-lived signed URLs, and the application verifies subject authorization before issuing one.

The mobile upload flow is initiate -> resumable direct upload -> checksum/size callback -> `ready`. A report or repair cannot be submitted while required evidence is not `ready`. Video processing creates derived objects rather than overwriting originals. Retention, legal hold, deletion, and failed multipart cleanup are driven from `media_assets`; no public URLs are stored in domain rows.

## Field connectivity and mobile behavior

Ship the UI as an installable PWA, but keep financial and acceptance transitions online-only. Service workers cache the application shell and static catalog. IndexedDB stores encrypted-at-rest-by-platform inspection drafts, upload manifests, and an idempotent outbox. The user must always see whether a draft is local, uploading, synced, conflicted, or submitted.

Video uploads need chunking, retry, progress, cancellation, and optional Wi-Fi-only behavior. A stale report version produces a conflict screen; it must never silently overwrite rows that GT office has begun reviewing.

## Deployment and operations

Maintain separate development, staging, and production databases and object-store prefixes. CI should run formatting, type checking, unit tests for the state machines, database migration tests, transaction/concurrency tests for budget reservations, and end-to-end tests for all four roles.

For the first AWS release, run the Next.js application as one container service behind HTTPS, use Amazon RDS for PostgreSQL, and keep current media in a private S3 bucket. A scheduled archive worker may copy older verified videos to the GT local HDD server, confirm checksum and byte count, and then transition the database copy-state from `copying` to `verified_local`. S3 deletion must happen only after verification and a grace period; irreplaceable evidence should retain a second off-site copy (for example S3 Glacier) so a single local disk failure cannot erase the record. The application must continue to resolve archived media through an authorized restore/download flow rather than storing local network paths in browser-visible records.

Production also needs TLS, encrypted backups with point-in-time recovery, restore drills, structured request IDs, error monitoring, job/notification dashboards, media-storage lifecycle monitoring, and audit export. Map tiles and geocoding should use a production service with explicit availability and caching terms; coordinates are persisted and corrected once, not geocoded on every page load.
