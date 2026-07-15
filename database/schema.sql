-- Underground Container Systems: PostgreSQL foundation
-- Target: PostgreSQL 16+. Apply through a migration runner as the schema owner.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- Enumerations
-- -----------------------------------------------------------------------------

CREATE TYPE organization_kind AS ENUM ('gt_group', 'municipality', 'supplier', 'service_partner');
CREATE TYPE department_kind AS ENUM (
  'gt_office',
  'gt_service',
  'tbilservice_office',
  'tbilservice_inspection'
);
CREATE TYPE account_role AS ENUM (
  'gt_office',
  'gt_service',
  'tbilservice_office',
  'tbilservice_inspection',
  'auditor'
);
CREATE TYPE tender_status AS ENUM ('draft', 'published', 'awarded', 'cancelled', 'archived');
CREATE TYPE contract_status AS ENUM ('draft', 'active', 'suspended', 'closed', 'cancelled');
CREATE TYPE asset_status AS ENUM ('operational', 'out_of_service', 'decommissioned');
CREATE TYPE inspection_report_status AS ENUM (
  'draft',
  'pending_review',
  'needs_correction',
  'at_municipality',
  'funding_returned',
  'partially_ordered',
  'ordered',
  'closed',
  'cancelled'
);
CREATE TYPE verification_status AS ENUM ('pending', 'verified', 'rejected');
CREATE TYPE municipality_decision AS ENUM ('fund', 'decline', 'hold');
CREATE TYPE gt_decision AS ENUM ('accept', 'reject', 'hold');
CREATE TYPE funding_allocation_status AS ENUM ('reserved', 'ordered', 'spent', 'released');
CREATE TYPE budget_ledger_kind AS ENUM ('reserve', 'release', 'adjustment');
CREATE TYPE work_order_status AS ENUM (
  'draft',
  'open',
  'in_progress',
  'on_hold',
  'awaiting_acceptance',
  'accepted',
  'closed',
  'cancelled'
);
CREATE TYPE repair_status AS ENUM ('pending', 'in_progress', 'completed', 'blocked', 'rework');
CREATE TYPE acceptance_decision AS ENUM ('accepted', 'rejected');
CREATE TYPE media_upload_status AS ENUM ('initiated', 'uploading', 'ready', 'failed', 'deleted');
CREATE TYPE inspection_evidence_kind AS ENUM ('location_video', 'system_video', 'photo', 'audio_note', 'document');
CREATE TYPE repair_evidence_kind AS ENUM ('pre', 'post', 'diagnostic', 'new_issue', 'other');
CREATE TYPE notification_channel AS ENUM ('in_app', 'email', 'sms', 'push');
CREATE TYPE notification_status AS ENUM ('queued', 'sent', 'failed', 'read', 'cancelled');
CREATE TYPE purchase_order_status AS ENUM (
  'draft',
  'submitted',
  'approved',
  'ordered',
  'partially_received',
  'received',
  'closed',
  'cancelled'
);
CREATE TYPE inventory_reservation_status AS ENUM ('reserved', 'issued', 'released');
CREATE TYPE warranty_status AS ENUM ('active', 'claimed', 'expired', 'void');
CREATE TYPE issue_status AS ENUM ('pending', 'approved', 'rejected', 'converted', 'closed');
CREATE TYPE service_route_phase AS ENUM ('verification', 'repair');
CREATE TYPE service_route_status AS ENUM (
  'ready',
  'scheduled',
  'in_progress',
  'paused',
  'submitted',
  'accepted',
  'closed',
  'cancelled'
);
CREATE TYPE service_checkpoint_status AS ENUM ('pending', 'in_progress', 'completed', 'deferred', 'cancelled');
CREATE TYPE service_route_task_status AS ENUM ('pending', 'confirmed', 'denied', 'completed', 'deferred', 'rework');
CREATE TYPE service_route_run_status AS ENUM ('planned', 'in_progress', 'ended_early', 'completed', 'cancelled');
CREATE TYPE service_route_stop_reason AS ENUM (
  'weather',
  'workday_end',
  'safety',
  'vehicle_tools',
  'materials',
  'wrong_materials',
  'access',
  'tbilservice_instruction',
  'time_daylight',
  'emergency',
  'other'
);
CREATE TYPE service_material_plan_status AS ENUM (
  'draft',
  'awaiting_tbilservice',
  'approved',
  'partially_ready',
  'ready',
  'cancelled'
);
CREATE TYPE service_material_source AS ENUM ('stock', 'purchase');
CREATE TYPE service_completion_class AS ENUM ('billable', 'warranty', 'rework', 'gt_damage');
CREATE TYPE purchase_order_confirmation_decision AS ENUM ('approved', 'rejected');
CREATE TYPE subject_kind AS ENUM (
  'tender',
  'contract',
  'location',
  'system',
  'inspection_report',
  'inspection_fault',
  'work_order',
  'work_order_item',
  'repair',
  'service_route',
  'service_route_run',
  'service_material_plan',
  'acceptance',
  'new_issue',
  'purchase_order',
  'warranty'
);

-- -----------------------------------------------------------------------------
-- Identity and four department scopes
-- -----------------------------------------------------------------------------

CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  kind organization_kind NOT NULL,
  registration_number text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  kind department_kind NOT NULL,
  name text NOT NULL CHECK (btrim(name) <> ''),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organization_id, kind)
);

CREATE TABLE app_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_subject text NOT NULL UNIQUE CHECK (btrim(auth_subject) <> ''),
  email text NOT NULL CHECK (email = btrim(email) AND position('@' IN email) > 1),
  full_name text NOT NULL CHECK (btrim(full_name) <> ''),
  phone text,
  locale text NOT NULL DEFAULT 'ka-GE',
  active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE UNIQUE INDEX app_users_email_lower_uidx ON app_users (lower(email));

CREATE TABLE department_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  department_id uuid NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  role account_role NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (user_id, department_id, role)
);

CREATE INDEX department_memberships_department_idx
  ON department_memberships (department_id, role) WHERE active;

CREATE FUNCTION guard_department_membership_role()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_department_kind department_kind;
BEGIN
  IF NEW.role = 'auditor' THEN RETURN NEW; END IF;
  SELECT kind INTO v_department_kind FROM departments WHERE id = NEW.department_id;
  IF v_department_kind::text <> NEW.role::text THEN
    RAISE EXCEPTION 'Role % cannot be assigned to department %', NEW.role, v_department_kind
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER department_memberships_guard_role
BEFORE INSERT OR UPDATE OF department_id, role ON department_memberships
FOR EACH ROW EXECUTE FUNCTION guard_department_membership_role();

-- -----------------------------------------------------------------------------
-- Tenders, contracts and price schedules
-- -----------------------------------------------------------------------------

CREATE TABLE tenders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  procurement_number text NOT NULL UNIQUE CHECK (btrim(procurement_number) <> ''),
  buyer_organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (btrim(title) <> ''),
  procurement_url text,
  lot_number text,
  status tender_status NOT NULL DEFAULT 'draft',
  published_at timestamptz,
  bid_deadline_at timestamptz,
  awarded_at timestamptz,
  source_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(source_snapshot) = 'object'),
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (bid_deadline_at IS NULL OR published_at IS NULL OR bid_deadline_at >= published_at)
);

CREATE INDEX tenders_status_deadline_idx ON tenders (status, bid_deadline_at);

CREATE TABLE tender_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id uuid NOT NULL REFERENCES tenders(id) ON DELETE CASCADE,
  document_type text NOT NULL CHECK (btrim(document_type) <> ''),
  title text NOT NULL CHECK (btrim(title) <> ''),
  source_url text,
  storage_key text,
  sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-fA-F]{64}$'),
  source_modified_at timestamptz,
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tender_id, document_type, title, sha256)
);

CREATE TABLE contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id uuid REFERENCES tenders(id) ON DELETE RESTRICT,
  contract_number text NOT NULL UNIQUE CHECK (btrim(contract_number) <> ''),
  buyer_organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  contractor_organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (btrim(title) <> ''),
  status contract_status NOT NULL DEFAULT 'draft',
  currency char(3) NOT NULL DEFAULT 'GEL' CHECK (currency ~ '^[A-Z]{3}$'),
  budget numeric(16,2) NOT NULL CHECK (budget > 0),
  discount_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  out_of_catalog_cap_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (out_of_catalog_cap_pct BETWEEN 0 AND 100),
  covers_all_districts boolean NOT NULL DEFAULT false,
  signed_on date,
  starts_on date,
  last_request_on date,
  ends_on date,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on),
  CHECK (last_request_on IS NULL OR starts_on IS NULL OR last_request_on >= starts_on),
  CHECK (ends_on IS NULL OR last_request_on IS NULL OR last_request_on <= ends_on)
);

CREATE INDEX contracts_tender_idx ON contracts (tender_id);
CREATE INDEX contracts_active_dates_idx ON contracts (status, last_request_on, ends_on);

-- -----------------------------------------------------------------------------
-- Geography and asset registry
-- -----------------------------------------------------------------------------

CREATE TABLE districts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ka text NOT NULL UNIQUE CHECK (btrim(name_ka) <> ''),
  external_code text UNIQUE,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE streets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE RESTRICT,
  name_ka text NOT NULL CHECK (btrim(name_ka) <> ''),
  active boolean NOT NULL DEFAULT true,
  UNIQUE (district_id, name_ka)
);

CREATE TABLE contract_districts (
  contract_id uuid NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  district_id uuid NOT NULL REFERENCES districts(id) ON DELETE RESTRICT,
  PRIMARY KEY (contract_id, district_id)
);

CREATE TABLE locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  street_id uuid NOT NULL REFERENCES streets(id) ON DELETE RESTRICT,
  address_ka text NOT NULL CHECK (btrim(address_ka) <> ''),
  nickname_ka text,
  location_order integer CHECK (location_order IS NULL OR location_order > 0),
  latitude double precision CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  coordinates_confirmed boolean NOT NULL DEFAULT false,
  coordinates_confirmed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  coordinates_confirmed_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (
    (coordinates_confirmed = false)
    OR (latitude IS NOT NULL AND longitude IS NOT NULL AND coordinates_confirmed_at IS NOT NULL)
  )
);

CREATE INDEX locations_street_order_idx ON locations (street_id, location_order);
CREATE INDEX locations_coordinates_idx ON locations (latitude, longitude)
  WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

CREATE TABLE systems (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  asset_code text NOT NULL UNIQUE CHECK (btrim(asset_code) <> ''),
  manufacturer_serial text,
  model text,
  system_order integer NOT NULL CHECK (system_order > 0),
  status asset_status NOT NULL DEFAULT 'operational',
  out_of_service_reason text,
  latitude double precision CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  installed_on date,
  decommissioned_on date,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (location_id, system_order),
  CHECK (status <> 'out_of_service' OR btrim(coalesce(out_of_service_reason, '')) <> ''),
  CHECK (decommissioned_on IS NULL OR installed_on IS NULL OR decommissioned_on >= installed_on)
);

CREATE INDEX systems_location_status_idx ON systems (location_id, status);

-- -----------------------------------------------------------------------------
-- Repair catalog, inspections and review decisions
-- -----------------------------------------------------------------------------

CREATE TABLE repair_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_number integer UNIQUE CHECK (catalog_number IS NULL OR catalog_number > 0),
  code text NOT NULL UNIQUE CHECK (btrim(code) <> ''),
  name_ka text NOT NULL CHECK (btrim(name_ka) <> ''),
  unit text NOT NULL CHECK (btrim(unit) <> ''),
  default_ceiling_price numeric(14,2) CHECK (default_ceiling_price IS NULL OR default_ceiling_price >= 0),
  is_out_of_catalog boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE contract_catalog_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  catalog_item_id uuid NOT NULL REFERENCES repair_catalog(id) ON DELETE RESTRICT,
  ceiling_unit_price numeric(14,2) NOT NULL CHECK (ceiling_unit_price >= 0),
  billed_unit_price numeric(14,2) NOT NULL CHECK (billed_unit_price >= 0),
  is_out_of_catalog boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (contract_id, catalog_item_id),
  CHECK (billed_unit_price <= ceiling_unit_price OR is_out_of_catalog)
);

CREATE TABLE inspection_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_number text NOT NULL UNIQUE CHECK (btrim(report_number) <> ''),
  street_id uuid NOT NULL REFERENCES streets(id) ON DELETE RESTRICT,
  inspector_id uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  status inspection_report_status NOT NULL DEFAULT 'draft',
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  submitted_at timestamptz,
  review_locked_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  review_locked_at timestamptz,
  correction_reason text,
  defect_act_due_at timestamptz,
  service_due_at timestamptz,
  imported_historical boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (submitted_at IS NULL OR submitted_at >= started_at)
);

CREATE INDEX inspection_reports_queue_idx ON inspection_reports (status, submitted_at);
CREATE INDEX inspection_reports_street_idx ON inspection_reports (street_id, created_at DESC);

CREATE TABLE inspection_locations (
  report_id uuid NOT NULL REFERENCES inspection_reports(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  visited_at timestamptz,
  notes text,
  PRIMARY KEY (report_id, location_id)
);

CREATE TABLE inspection_faults (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES inspection_reports(id) ON DELETE CASCADE,
  system_id uuid NOT NULL REFERENCES systems(id) ON DELETE RESTRICT,
  catalog_item_id uuid NOT NULL REFERENCES repair_catalog(id) ON DELETE RESTRICT,
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  verification_status verification_status NOT NULL DEFAULT 'pending',
  notes text,
  created_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (report_id, system_id, catalog_item_id)
);

CREATE INDEX inspection_faults_report_verification_idx
  ON inspection_faults (report_id, verification_status);
CREATE INDEX inspection_faults_system_history_idx ON inspection_faults (system_id, created_at DESC);

CREATE TABLE fault_verification_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fault_id uuid NOT NULL REFERENCES inspection_faults(id) ON DELETE CASCADE,
  decision verification_status NOT NULL CHECK (decision <> 'pending'),
  decided_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  reason text,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX fault_verification_events_fault_idx
  ON fault_verification_events (fault_id, decided_at DESC);

-- -----------------------------------------------------------------------------
-- Municipality funding, GT decision, and immutable contract ledger
-- -----------------------------------------------------------------------------

CREATE TABLE funding_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fault_id uuid NOT NULL REFERENCES inspection_faults(id) ON DELETE RESTRICT,
  contract_id uuid NOT NULL REFERENCES contracts(id) ON DELETE RESTRICT,
  contract_catalog_item_id uuid NOT NULL REFERENCES contract_catalog_items(id) ON DELETE RESTRICT,
  quantity_snapshot numeric(12,3) NOT NULL CHECK (quantity_snapshot > 0),
  unit_price_snapshot numeric(14,2) NOT NULL CHECK (unit_price_snapshot >= 0),
  amount numeric(16,2) GENERATED ALWAYS AS (round(quantity_snapshot * unit_price_snapshot, 2)) STORED,
  status funding_allocation_status NOT NULL DEFAULT 'reserved',
  reserved_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  released_at timestamptz,
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (status <> 'released' OR released_at IS NOT NULL)
);

CREATE UNIQUE INDEX funding_allocations_one_live_per_fault_uidx
  ON funding_allocations (fault_id) WHERE status <> 'released';
CREATE UNIQUE INDEX funding_allocations_idempotency_uidx
  ON funding_allocations (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX funding_allocations_contract_status_idx
  ON funding_allocations (contract_id, status);

CREATE TABLE municipality_fault_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fault_id uuid NOT NULL UNIQUE REFERENCES inspection_faults(id) ON DELETE CASCADE,
  decision municipality_decision NOT NULL,
  allocation_id uuid REFERENCES funding_allocations(id) ON DELETE RESTRICT,
  decided_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  reason text,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK ((decision = 'fund') = (allocation_id IS NOT NULL))
);

CREATE TABLE gt_fault_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fault_id uuid NOT NULL UNIQUE REFERENCES inspection_faults(id) ON DELETE CASCADE,
  decision gt_decision NOT NULL,
  decided_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  reason text,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE contract_budget_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES contracts(id) ON DELETE RESTRICT,
  allocation_id uuid REFERENCES funding_allocations(id) ON DELETE RESTRICT,
  kind budget_ledger_kind NOT NULL,
  amount_delta numeric(16,2) NOT NULL CHECK (amount_delta <> 0),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  actor_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (
    (kind = 'reserve' AND amount_delta > 0)
    OR (kind = 'release' AND amount_delta < 0)
    OR kind = 'adjustment'
  )
);

CREATE UNIQUE INDEX contract_budget_ledger_idempotency_uidx
  ON contract_budget_ledger (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX contract_budget_ledger_contract_created_idx
  ON contract_budget_ledger (contract_id, created_at);

-- -----------------------------------------------------------------------------
-- Work orders, repairs, issues and acceptance
-- -----------------------------------------------------------------------------

CREATE SEQUENCE work_order_number_seq;

CREATE TABLE work_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_number text NOT NULL UNIQUE CHECK (btrim(work_order_number) <> ''),
  inspection_report_id uuid NOT NULL REFERENCES inspection_reports(id) ON DELETE RESTRICT,
  status work_order_status NOT NULL DEFAULT 'draft',
  priority smallint NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 4),
  assigned_department_id uuid REFERENCES departments(id) ON DELETE SET NULL,
  planned_start_at timestamptz,
  due_at timestamptz,
  started_at timestamptz,
  submitted_for_acceptance_at timestamptz,
  accepted_at timestamptz,
  cancellation_reason text,
  created_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (due_at IS NULL OR planned_start_at IS NULL OR due_at >= planned_start_at),
  CHECK (accepted_at IS NULL OR submitted_for_acceptance_at IS NULL OR accepted_at >= submitted_for_acceptance_at)
);

CREATE INDEX work_orders_queue_idx ON work_orders (status, priority, due_at);
CREATE INDEX work_orders_report_idx ON work_orders (inspection_report_id);

CREATE TABLE work_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id uuid NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  fault_id uuid NOT NULL REFERENCES inspection_faults(id) ON DELETE RESTRICT,
  funding_allocation_id uuid NOT NULL UNIQUE REFERENCES funding_allocations(id) ON DELETE RESTRICT,
  system_id uuid NOT NULL REFERENCES systems(id) ON DELETE RESTRICT,
  catalog_item_id uuid NOT NULL REFERENCES repair_catalog(id) ON DELETE RESTRICT,
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit_price_snapshot numeric(14,2) NOT NULL CHECK (unit_price_snapshot >= 0),
  line_total numeric(16,2) GENERATED ALWAYS AS (round(quantity * unit_price_snapshot, 2)) STORED,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (work_order_id, fault_id)
);

CREATE INDEX work_order_items_order_system_idx ON work_order_items (work_order_id, system_id);

CREATE TABLE work_order_assignments (
  work_order_id uuid NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  assigned_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (work_order_id, user_id)
);

CREATE TABLE repair_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_item_id uuid NOT NULL UNIQUE REFERENCES work_order_items(id) ON DELETE CASCADE,
  status repair_status NOT NULL DEFAULT 'pending',
  performed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  started_at timestamptz,
  completed_at timestamptz,
  notes text,
  blocked_reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (completed_at IS NULL OR started_at IS NULL OR completed_at >= started_at),
  CHECK (status <> 'blocked' OR btrim(coalesce(blocked_reason, '')) <> ''),
  CHECK (status <> 'completed' OR completed_at IS NOT NULL)
);

CREATE TABLE new_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id uuid NOT NULL REFERENCES work_orders(id) ON DELETE RESTRICT,
  system_id uuid NOT NULL REFERENCES systems(id) ON DELETE RESTRICT,
  catalog_item_id uuid REFERENCES repair_catalog(id) ON DELETE RESTRICT,
  quantity numeric(12,3) CHECK (quantity IS NULL OR quantity > 0),
  description text NOT NULL CHECK (btrim(description) <> ''),
  status issue_status NOT NULL DEFAULT 'pending',
  discovered_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  converted_fault_id uuid REFERENCES inspection_faults(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (status <> 'converted' OR converted_fault_id IS NOT NULL)
);

CREATE INDEX new_issues_queue_idx ON new_issues (status, created_at);

CREATE TABLE work_order_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id uuid NOT NULL REFERENCES work_orders(id) ON DELETE RESTRICT,
  system_id uuid NOT NULL REFERENCES systems(id) ON DELETE RESTRICT,
  decision acceptance_decision NOT NULL,
  decided_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  signature_name text NOT NULL CHECK (btrim(signature_name) <> ''),
  signature_sha256 text CHECK (signature_sha256 IS NULL OR signature_sha256 ~ '^[0-9a-fA-F]{64}$'),
  reason text,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (decision <> 'rejected' OR btrim(coalesce(reason, '')) <> '')
);

CREATE UNIQUE INDEX work_order_acceptances_one_accept_per_system_uidx
  ON work_order_acceptances (work_order_id, system_id) WHERE decision = 'accepted';
CREATE INDEX work_order_acceptances_order_idx
  ON work_order_acceptances (work_order_id, decided_at DESC);

-- -----------------------------------------------------------------------------
-- Private media metadata and typed evidence links
-- -----------------------------------------------------------------------------

CREATE TABLE media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_provider text NOT NULL CHECK (btrim(storage_provider) <> ''),
  bucket text NOT NULL CHECK (btrim(bucket) <> ''),
  object_key text NOT NULL CHECK (btrim(object_key) <> ''),
  upload_status media_upload_status NOT NULL DEFAULT 'initiated',
  mime_type text,
  byte_size bigint CHECK (byte_size IS NULL OR byte_size >= 0),
  sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-fA-F]{64}$'),
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  captured_at timestamptz,
  uploaded_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  upload_completed_at timestamptz,
  retention_until date,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (storage_provider, bucket, object_key),
  CHECK (upload_status <> 'ready' OR (byte_size IS NOT NULL AND sha256 IS NOT NULL AND upload_completed_at IS NOT NULL))
);

CREATE INDEX media_assets_upload_queue_idx ON media_assets (upload_status, created_at);
CREATE INDEX media_assets_retention_idx ON media_assets (retention_until) WHERE retention_until IS NOT NULL;

CREATE TABLE inspection_media (
  report_id uuid NOT NULL REFERENCES inspection_reports(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  evidence_kind inspection_evidence_kind NOT NULL,
  location_id uuid REFERENCES locations(id) ON DELETE RESTRICT,
  system_id uuid REFERENCES systems(id) ON DELETE RESTRICT,
  fault_id uuid REFERENCES inspection_faults(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (report_id, media_id),
  CHECK (evidence_kind <> 'location_video' OR location_id IS NOT NULL),
  CHECK (evidence_kind <> 'system_video' OR system_id IS NOT NULL)
);

CREATE TABLE repair_media (
  repair_id uuid NOT NULL REFERENCES repair_records(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  evidence_kind repair_evidence_kind NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (repair_id, media_id, evidence_kind)
);

CREATE INDEX repair_media_evidence_idx ON repair_media (repair_id, evidence_kind);

CREATE TABLE new_issue_media (
  issue_id uuid NOT NULL REFERENCES new_issues(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  PRIMARY KEY (issue_id, media_id)
);

CREATE TABLE acceptance_media (
  acceptance_id uuid NOT NULL REFERENCES work_order_acceptances(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  PRIMARY KEY (acceptance_id, media_id)
);

-- -----------------------------------------------------------------------------
-- Comments, activity, notifications and audit
-- Generic subjects are deliberate: application services validate entity existence.
-- -----------------------------------------------------------------------------

CREATE TABLE entity_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type subject_kind NOT NULL,
  subject_id uuid NOT NULL,
  author_id uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  parent_comment_id uuid REFERENCES entity_comments(id) ON DELETE RESTRICT,
  body text NOT NULL CHECK (btrim(body) <> ''),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  edited_at timestamptz,
  deleted_at timestamptz
);

CREATE INDEX entity_comments_subject_idx
  ON entity_comments (subject_type, subject_id, created_at);

CREATE TABLE comment_media (
  comment_id uuid NOT NULL REFERENCES entity_comments(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  PRIMARY KEY (comment_id, media_id)
);

CREATE TABLE activity_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type subject_kind NOT NULL,
  subject_id uuid NOT NULL,
  event_type text NOT NULL CHECK (btrim(event_type) <> ''),
  actor_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX activity_events_subject_idx
  ON activity_events (subject_type, subject_id, occurred_at DESC);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  channel notification_channel NOT NULL DEFAULT 'in_app',
  status notification_status NOT NULL DEFAULT 'queued',
  subject_type subject_kind,
  subject_id uuid,
  title text NOT NULL CHECK (btrim(title) <> ''),
  body text NOT NULL CHECK (btrim(body) <> ''),
  dedupe_key text,
  not_before timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at timestamptz,
  read_at timestamptz,
  failure_reason text,
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((subject_type IS NULL) = (subject_id IS NULL))
);

CREATE UNIQUE INDEX notifications_dedupe_uidx
  ON notifications (recipient_id, channel, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX notifications_delivery_queue_idx
  ON notifications (status, not_before) WHERE status IN ('queued', 'failed');
CREATE INDEX notifications_recipient_idx
  ON notifications (recipient_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- Inventory, purchasing and warranties
-- -----------------------------------------------------------------------------

CREATE TABLE inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL UNIQUE CHECK (btrim(sku) <> ''),
  name_ka text NOT NULL CHECK (btrim(name_ka) <> ''),
  unit text NOT NULL CHECK (btrim(unit) <> ''),
  catalog_item_id uuid REFERENCES repair_catalog(id) ON DELETE SET NULL,
  reorder_level numeric(14,3) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE warehouses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  code text NOT NULL UNIQUE CHECK (btrim(code) <> ''),
  name text NOT NULL CHECK (btrim(name) <> ''),
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_number text NOT NULL UNIQUE CHECK (btrim(purchase_order_number) <> ''),
  supplier_organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  destination_warehouse_id uuid NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  tender_id uuid REFERENCES tenders(id) ON DELETE RESTRICT,
  status purchase_order_status NOT NULL DEFAULT 'draft',
  currency char(3) NOT NULL DEFAULT 'GEL' CHECK (currency ~ '^[A-Z]{3}$'),
  ordered_at timestamptz,
  expected_at timestamptz,
  received_at timestamptz,
  created_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (expected_at IS NULL OR ordered_at IS NULL OR expected_at >= ordered_at),
  CHECK (received_at IS NULL OR ordered_at IS NULL OR received_at >= ordered_at)
);

CREATE INDEX purchase_orders_status_expected_idx ON purchase_orders (status, expected_at);

CREATE TABLE purchase_order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  received_quantity numeric(14,3) NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  line_total numeric(16,2) GENERATED ALWAYS AS (round(quantity * unit_price, 2)) STORED,
  UNIQUE (purchase_order_id, inventory_item_id),
  CHECK (received_quantity <= quantity)
);

CREATE TABLE inventory_stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_item_id uuid NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
  warehouse_id uuid NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  quantity_delta numeric(14,3) NOT NULL CHECK (quantity_delta <> 0),
  purchase_order_line_id uuid REFERENCES purchase_order_lines(id) ON DELETE RESTRICT,
  work_order_item_id uuid REFERENCES work_order_items(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  actor_id uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  idempotency_key text,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE UNIQUE INDEX inventory_stock_movements_idempotency_uidx
  ON inventory_stock_movements (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX inventory_stock_movements_balance_idx
  ON inventory_stock_movements (warehouse_id, inventory_item_id, occurred_at);

CREATE TABLE inventory_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_item_id uuid NOT NULL REFERENCES work_order_items(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
  warehouse_id uuid NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  status inventory_reservation_status NOT NULL DEFAULT 'reserved',
  reserved_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (work_order_item_id, inventory_item_id, warehouse_id)
);

CREATE TABLE warranties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_item_id uuid NOT NULL REFERENCES work_order_items(id) ON DELETE RESTRICT,
  system_id uuid NOT NULL REFERENCES systems(id) ON DELETE RESTRICT,
  inventory_item_id uuid REFERENCES inventory_items(id) ON DELETE RESTRICT,
  serial_number text,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  status warranty_status NOT NULL DEFAULT 'active',
  terms text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (ends_on >= starts_on)
);

CREATE INDEX warranties_system_active_idx ON warranties (system_id, status, ends_on);

-- -----------------------------------------------------------------------------
-- Street-first GT Service routes, outings and material readiness
-- -----------------------------------------------------------------------------

-- A route is an ordered street workload. Verification routes originate from an
-- inspection report; repair routes additionally point at the resulting work order.
CREATE TABLE service_routes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_number text NOT NULL UNIQUE CHECK (btrim(route_number) <> ''),
  inspection_report_id uuid NOT NULL REFERENCES inspection_reports(id) ON DELETE RESTRICT,
  work_order_id uuid REFERENCES work_orders(id) ON DELETE RESTRICT,
  street_id uuid NOT NULL REFERENCES streets(id) ON DELETE RESTRICT,
  phase service_route_phase NOT NULL,
  status service_route_status NOT NULL DEFAULT 'ready',
  title_ka text NOT NULL CHECK (btrim(title_ka) <> ''),
  scheduled_for date,
  submitted_at timestamptz,
  accepted_at timestamptz,
  cancelled_reason text,
  created_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (
    (phase = 'verification' AND work_order_id IS NULL)
    OR (phase = 'repair' AND work_order_id IS NOT NULL)
  ),
  CHECK (status <> 'submitted' OR submitted_at IS NOT NULL),
  CHECK (status <> 'accepted' OR accepted_at IS NOT NULL),
  CHECK (status <> 'cancelled' OR btrim(coalesce(cancelled_reason, '')) <> '')
);

CREATE UNIQUE INDEX service_routes_one_verification_per_report_uidx
  ON service_routes (inspection_report_id) WHERE phase = 'verification' AND status <> 'cancelled';
CREATE UNIQUE INDEX service_routes_one_repair_per_order_uidx
  ON service_routes (work_order_id) WHERE phase = 'repair' AND status <> 'cancelled';
CREATE INDEX service_routes_queue_idx ON service_routes (phase, status, scheduled_for);

CREATE TABLE service_route_checkpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id uuid NOT NULL REFERENCES service_routes(id) ON DELETE CASCADE,
  system_id uuid NOT NULL REFERENCES systems(id) ON DELETE RESTRICT,
  route_sequence integer NOT NULL CHECK (route_sequence > 0),
  status service_checkpoint_status NOT NULL DEFAULT 'pending',
  deferred_reason text,
  deferred_note text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (route_id, route_sequence),
  UNIQUE (route_id, system_id),
  CHECK (status <> 'deferred' OR btrim(coalesce(deferred_reason, '')) <> ''),
  CHECK (status <> 'completed' OR completed_at IS NOT NULL)
);

CREATE INDEX service_route_checkpoints_order_idx
  ON service_route_checkpoints (route_id, route_sequence);

-- The same repair type can appear at many ordered checkpoints. A catalog service
-- is not assumed to be an inventory SKU: material allocations are separate below.
CREATE TABLE service_route_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkpoint_id uuid NOT NULL REFERENCES service_route_checkpoints(id) ON DELETE CASCADE,
  inspection_fault_id uuid NOT NULL REFERENCES inspection_faults(id) ON DELETE RESTRICT,
  work_order_item_id uuid REFERENCES work_order_items(id) ON DELETE RESTRICT,
  status service_route_task_status NOT NULL DEFAULT 'pending',
  requested_quantity numeric(12,3) NOT NULL CHECK (requested_quantity > 0),
  completed_quantity numeric(12,3) NOT NULL DEFAULT 0 CHECK (completed_quantity >= 0),
  completion_class service_completion_class NOT NULL DEFAULT 'billable',
  decision_reason text,
  service_note text,
  removed_parts_retained_by_tbilservice boolean NOT NULL DEFAULT false,
  removed_parts_handover_note text,
  completed_by uuid REFERENCES app_users(id) ON DELETE RESTRICT,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (checkpoint_id, inspection_fault_id),
  CHECK (completed_quantity <= requested_quantity),
  CHECK (status <> 'denied' OR btrim(coalesce(decision_reason, '')) <> ''),
  CHECK (status <> 'completed' OR (completed_at IS NOT NULL AND completed_quantity > 0))
);

CREATE INDEX service_route_tasks_checkpoint_status_idx
  ON service_route_tasks (checkpoint_id, status);
CREATE INDEX service_route_tasks_work_order_item_idx
  ON service_route_tasks (work_order_item_id) WHERE work_order_item_id IS NOT NULL;

-- Each calendar-day field visit is its own outing. Ending an outing early never
-- resets completed route tasks; resuming creates the next run_sequence.
CREATE TABLE service_route_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id uuid NOT NULL REFERENCES service_routes(id) ON DELETE CASCADE,
  run_sequence integer NOT NULL CHECK (run_sequence > 0),
  status service_route_run_status NOT NULL DEFAULT 'planned',
  planned_for date NOT NULL,
  started_at timestamptz,
  ended_at timestamptz,
  started_by uuid REFERENCES app_users(id) ON DELETE RESTRICT,
  ended_by uuid REFERENCES app_users(id) ON DELETE RESTRICT,
  device_session_id text,
  completed_task_count_at_start integer NOT NULL DEFAULT 0 CHECK (completed_task_count_at_start >= 0),
  stop_reason service_route_stop_reason,
  stop_note text,
  resume_on date,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (route_id, run_sequence),
  CHECK (ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at),
  CHECK (status <> 'in_progress' OR (started_at IS NOT NULL AND started_by IS NOT NULL)),
  CHECK (status <> 'ended_early' OR (ended_at IS NOT NULL AND stop_reason IS NOT NULL)),
  CHECK (status NOT IN ('completed', 'cancelled') OR ended_at IS NOT NULL)
);

CREATE UNIQUE INDEX service_route_runs_one_active_uidx
  ON service_route_runs (route_id) WHERE status = 'in_progress';
CREATE INDEX service_route_runs_schedule_idx ON service_route_runs (status, planned_for);

CREATE TABLE service_route_run_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES service_route_runs(id) ON DELETE CASCADE,
  checkpoint_id uuid NOT NULL REFERENCES service_route_checkpoints(id) ON DELETE RESTRICT,
  status service_checkpoint_status NOT NULL,
  arrived_at timestamptz,
  departed_at timestamptz,
  completed_task_count integer NOT NULL DEFAULT 0 CHECK (completed_task_count >= 0),
  note text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (run_id, checkpoint_id),
  CHECK (departed_at IS NULL OR arrived_at IS NULL OR departed_at >= arrived_at)
);

-- One post-repair video may cover several completed lines at the same checkpoint.
CREATE TABLE service_route_task_media (
  route_task_id uuid NOT NULL REFERENCES service_route_tasks(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  evidence_kind repair_evidence_kind NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (route_task_id, media_id, evidence_kind)
);

CREATE INDEX service_route_task_media_kind_idx
  ON service_route_task_media (route_task_id, evidence_kind);

CREATE TABLE service_material_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id uuid NOT NULL REFERENCES service_routes(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  status service_material_plan_status NOT NULL DEFAULT 'draft',
  stock_invoice_reference text,
  purchase_order_id uuid REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  prepared_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  submitted_at timestamptz,
  approved_by uuid REFERENCES app_users(id) ON DELETE RESTRICT,
  approved_at timestamptz,
  ready_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (route_id, revision),
  CHECK (status <> 'awaiting_tbilservice' OR submitted_at IS NOT NULL),
  CHECK (status NOT IN ('approved', 'partially_ready', 'ready') OR approved_at IS NOT NULL),
  CHECK (status <> 'ready' OR ready_at IS NOT NULL)
);

CREATE UNIQUE INDEX service_material_plans_one_live_revision_uidx
  ON service_material_plans (route_id)
  WHERE status IN ('draft', 'awaiting_tbilservice', 'approved', 'partially_ready', 'ready');

-- A repair task may require zero, one, or several SKUs. Service-only catalog lines
-- (for example welding or lubrication) simply have no material-allocation rows.
CREATE TABLE service_material_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES service_material_plans(id) ON DELETE CASCADE,
  route_task_id uuid NOT NULL REFERENCES service_route_tasks(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
  source service_material_source NOT NULL,
  required_quantity numeric(14,3) NOT NULL CHECK (required_quantity > 0),
  reservation_id uuid REFERENCES inventory_reservations(id) ON DELETE RESTRICT,
  purchase_order_line_id uuid REFERENCES purchase_order_lines(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (plan_id, route_task_id, inventory_item_id),
  CHECK (NOT (reservation_id IS NOT NULL AND purchase_order_line_id IS NOT NULL)),
  CHECK (source <> 'stock' OR purchase_order_line_id IS NULL),
  CHECK (source <> 'purchase' OR reservation_id IS NULL)
);

CREATE INDEX service_material_allocations_inventory_idx
  ON service_material_allocations (inventory_item_id, source);

-- Tbilservice approval/rejection is append-only evidence around the PO status.
CREATE TABLE purchase_order_confirmation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  decision purchase_order_confirmation_decision NOT NULL,
  decided_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  reason text,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (decision <> 'rejected' OR btrim(coalesce(reason, '')) <> '')
);

CREATE INDEX purchase_order_confirmation_events_order_idx
  ON purchase_order_confirmation_events (purchase_order_id, decided_at DESC);

CREATE TABLE purchase_order_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  warehouse_id uuid NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  document_reference text,
  received_by uuid NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE purchase_order_receipt_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES purchase_order_receipts(id) ON DELETE CASCADE,
  purchase_order_line_id uuid NOT NULL REFERENCES purchase_order_lines(id) ON DELETE RESTRICT,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  UNIQUE (receipt_id, purchase_order_line_id)
);

-- -----------------------------------------------------------------------------
-- Audit trail
-- -----------------------------------------------------------------------------

CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name text NOT NULL,
  record_id uuid,
  operation text NOT NULL CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
  actor_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  request_id text,
  old_row jsonb,
  new_row jsonb,
  source_ip inet,
  user_agent text,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX audit_events_record_idx ON audit_events (table_name, record_id, occurred_at DESC);
CREATE INDEX audit_events_actor_idx ON audit_events (actor_id, occurred_at DESC);

-- -----------------------------------------------------------------------------
-- Shared triggers: row versions, audit and immutable ledgers
-- -----------------------------------------------------------------------------

CREATE FUNCTION touch_updated_at_and_version()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$;

CREATE FUNCTION current_app_user_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  value text;
BEGIN
  value := current_setting('app.user_id', true);
  IF value IS NULL OR value = '' THEN
    RETURN NULL;
  END IF;
  RETURN value::uuid;
EXCEPTION WHEN invalid_text_representation THEN
  RETURN NULL;
END;
$$;

CREATE FUNCTION audit_row_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  old_data jsonb;
  new_data jsonb;
  row_id uuid;
BEGIN
  old_data := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  new_data := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
  row_id := coalesce((new_data ->> 'id')::uuid, (old_data ->> 'id')::uuid);

  INSERT INTO audit_events (
    table_name, record_id, operation, actor_id, request_id,
    old_row, new_row, source_ip, user_agent
  ) VALUES (
    TG_TABLE_NAME,
    row_id,
    TG_OP,
    current_app_user_id(),
    current_setting('app.request_id', true),
    old_data,
    new_data,
    nullif(current_setting('app.source_ip', true), '')::inet,
    current_setting('app.user_agent', true)
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION prevent_update_or_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER contract_budget_ledger_immutable
BEFORE UPDATE OR DELETE ON contract_budget_ledger
FOR EACH ROW EXECUTE FUNCTION prevent_update_or_delete();

CREATE TRIGGER inventory_stock_movements_immutable
BEFORE UPDATE OR DELETE ON inventory_stock_movements
FOR EACH ROW EXECUTE FUNCTION prevent_update_or_delete();

CREATE TRIGGER purchase_order_confirmation_events_immutable
BEFORE UPDATE OR DELETE ON purchase_order_confirmation_events
FOR EACH ROW EXECUTE FUNCTION prevent_update_or_delete();

CREATE TRIGGER audit_events_immutable
BEFORE UPDATE OR DELETE ON audit_events
FOR EACH ROW EXECUTE FUNCTION prevent_update_or_delete();

CREATE FUNCTION validate_funding_allocation_links()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_fault_catalog_id uuid;
  v_price_contract_id uuid;
  v_price_catalog_id uuid;
BEGIN
  SELECT catalog_item_id INTO v_fault_catalog_id
  FROM inspection_faults WHERE id = NEW.fault_id;
  SELECT contract_id, catalog_item_id INTO v_price_contract_id, v_price_catalog_id
  FROM contract_catalog_items WHERE id = NEW.contract_catalog_item_id;

  IF v_price_contract_id IS DISTINCT FROM NEW.contract_id
     OR v_price_catalog_id IS DISTINCT FROM v_fault_catalog_id THEN
    RAISE EXCEPTION 'Funding allocation contract price does not match its fault and contract'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER funding_allocations_validate_links
BEFORE INSERT OR UPDATE OF fault_id, contract_id, contract_catalog_item_id ON funding_allocations
FOR EACH ROW EXECUTE FUNCTION validate_funding_allocation_links();

CREATE FUNCTION validate_municipality_decision_links()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_allocation_fault_id uuid;
BEGIN
  IF NEW.decision <> 'fund' THEN RETURN NEW; END IF;
  SELECT fault_id INTO v_allocation_fault_id
  FROM funding_allocations WHERE id = NEW.allocation_id;
  IF v_allocation_fault_id IS DISTINCT FROM NEW.fault_id THEN
    RAISE EXCEPTION 'Municipality decision allocation does not belong to the fault'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER municipality_fault_decisions_validate_links
BEFORE INSERT OR UPDATE OF fault_id, decision, allocation_id ON municipality_fault_decisions
FOR EACH ROW EXECUTE FUNCTION validate_municipality_decision_links();

CREATE FUNCTION validate_gt_fault_decision()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM funding_allocations
    WHERE fault_id = NEW.fault_id AND status = 'reserved'
  ) THEN
    RAISE EXCEPTION 'GT decisions require a currently reserved municipality allocation'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER gt_fault_decisions_validate_funding
BEFORE INSERT OR UPDATE OF fault_id, decision ON gt_fault_decisions
FOR EACH ROW EXECUTE FUNCTION validate_gt_fault_decision();

CREATE FUNCTION validate_work_order_item_links()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_fault inspection_faults%ROWTYPE;
  v_allocation funding_allocations%ROWTYPE;
BEGIN
  SELECT * INTO v_fault FROM inspection_faults WHERE id = NEW.fault_id;
  SELECT * INTO v_allocation FROM funding_allocations WHERE id = NEW.funding_allocation_id;

  IF v_allocation.fault_id IS DISTINCT FROM NEW.fault_id
     OR v_fault.system_id IS DISTINCT FROM NEW.system_id
     OR v_fault.catalog_item_id IS DISTINCT FROM NEW.catalog_item_id
     OR v_allocation.quantity_snapshot IS DISTINCT FROM NEW.quantity
     OR v_allocation.unit_price_snapshot IS DISTINCT FROM NEW.unit_price_snapshot THEN
    RAISE EXCEPTION 'Work-order item does not match the funded fault snapshot'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER work_order_items_validate_links
BEFORE INSERT OR UPDATE ON work_order_items
FOR EACH ROW EXECUTE FUNCTION validate_work_order_item_links();

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'organizations', 'app_users', 'tenders', 'contracts', 'locations', 'systems',
    'repair_catalog', 'inspection_reports', 'inspection_faults', 'funding_allocations',
    'municipality_fault_decisions', 'gt_fault_decisions', 'work_orders', 'repair_records',
    'new_issues', 'media_assets', 'inventory_items', 'purchase_orders',
    'inventory_reservations', 'warranties', 'service_routes',
    'service_route_checkpoints', 'service_route_tasks', 'service_route_runs',
    'service_material_plans'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I_touch_version BEFORE UPDATE ON %I '
      'FOR EACH ROW EXECUTE FUNCTION touch_updated_at_and_version()',
      table_name, table_name
    );
  END LOOP;
END;
$$;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'tenders', 'contracts', 'locations', 'systems', 'inspection_reports',
    'inspection_faults', 'funding_allocations', 'municipality_fault_decisions',
    'gt_fault_decisions', 'work_orders', 'repair_records', 'new_issues',
    'work_order_acceptances', 'purchase_orders', 'inventory_reservations', 'warranties',
    'service_routes', 'service_route_checkpoints', 'service_route_tasks',
    'service_route_runs', 'service_material_plans',
    'purchase_order_confirmation_events', 'purchase_order_receipts'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I_audit AFTER INSERT OR UPDATE OR DELETE ON %I '
      'FOR EACH ROW EXECUTE FUNCTION audit_row_change()',
      table_name, table_name
    );
  END LOOP;
END;
$$;

-- -----------------------------------------------------------------------------
-- Guarded state machines
-- -----------------------------------------------------------------------------

CREATE FUNCTION guard_inspection_report_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'draft' AND NEW.status IN ('pending_review', 'cancelled'))
    OR (OLD.status = 'pending_review' AND NEW.status IN ('needs_correction', 'at_municipality', 'cancelled'))
    OR (OLD.status = 'needs_correction' AND NEW.status IN ('pending_review', 'cancelled'))
    OR (OLD.status = 'at_municipality' AND NEW.status IN ('funding_returned', 'cancelled'))
    OR (OLD.status = 'funding_returned' AND NEW.status IN ('partially_ordered', 'ordered', 'cancelled'))
    OR (OLD.status = 'partially_ordered' AND NEW.status IN ('ordered', 'cancelled'))
    OR (OLD.status = 'ordered' AND NEW.status = 'closed')
  ) THEN
    RAISE EXCEPTION 'Invalid inspection report transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'at_municipality' AND (
    NOT EXISTS (SELECT 1 FROM inspection_faults f WHERE f.report_id = OLD.id)
    OR EXISTS (
      SELECT 1 FROM inspection_faults f
      WHERE f.report_id = OLD.id AND f.verification_status <> 'verified'
    )
  ) THEN
    RAISE EXCEPTION 'Only a non-empty, fully verified report can be sent to municipality'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'funding_returned' AND EXISTS (
    SELECT 1
    FROM inspection_faults f
    WHERE f.report_id = OLD.id
      AND f.verification_status = 'verified'
      AND NOT EXISTS (
        SELECT 1 FROM municipality_fault_decisions md WHERE md.fault_id = f.id
      )
  ) THEN
    RAISE EXCEPTION 'Every verified fault needs a municipality decision'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER inspection_reports_guard_status
BEFORE UPDATE OF status ON inspection_reports
FOR EACH ROW EXECUTE FUNCTION guard_inspection_report_transition();

CREATE FUNCTION guard_contract_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'draft' AND NEW.status IN ('active', 'cancelled'))
    OR (OLD.status = 'active' AND NEW.status IN ('suspended', 'closed'))
    OR (OLD.status = 'suspended' AND NEW.status IN ('active', 'closed', 'cancelled'))
  ) THEN
    RAISE EXCEPTION 'Invalid contract transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'closed' AND EXISTS (
    SELECT 1 FROM funding_allocations fa
    WHERE fa.contract_id = OLD.id AND fa.status IN ('reserved', 'ordered')
  ) THEN
    RAISE EXCEPTION 'A contract with reserved or ordered funding cannot be closed'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER contracts_guard_status
BEFORE UPDATE OF status ON contracts
FOR EACH ROW EXECUTE FUNCTION guard_contract_transition();

CREATE FUNCTION guard_tender_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'draft' AND NEW.status IN ('published', 'cancelled'))
    OR (OLD.status = 'published' AND NEW.status IN ('awarded', 'cancelled'))
    OR (OLD.status IN ('awarded', 'cancelled') AND NEW.status = 'archived')
  ) THEN
    RAISE EXCEPTION 'Invalid tender transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tenders_guard_status
BEFORE UPDATE OF status ON tenders
FOR EACH ROW EXECUTE FUNCTION guard_tender_transition();

CREATE FUNCTION guard_system_status_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'operational' AND NEW.status IN ('out_of_service', 'decommissioned'))
    OR (OLD.status = 'out_of_service' AND NEW.status IN ('operational', 'decommissioned'))
  ) THEN
    RAISE EXCEPTION 'Invalid system transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER systems_guard_status
BEFORE UPDATE OF status ON systems
FOR EACH ROW EXECUTE FUNCTION guard_system_status_transition();

CREATE FUNCTION guard_funding_allocation_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'reserved' AND NEW.status IN ('ordered', 'released'))
    OR (OLD.status = 'ordered' AND NEW.status IN ('spent', 'released'))
  ) THEN
    RAISE EXCEPTION 'Invalid funding allocation transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'ordered' AND NOT EXISTS (
    SELECT 1 FROM work_order_items wi WHERE wi.funding_allocation_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'An allocation can become ordered only after a work-order item exists'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'spent' AND NOT EXISTS (
    SELECT 1
    FROM work_order_items wi
    JOIN work_order_acceptances a
      ON a.work_order_id = wi.work_order_id
     AND a.system_id = wi.system_id
     AND a.decision = 'accepted'
    WHERE wi.funding_allocation_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'An allocation can become spent only after system acceptance'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'released' AND NOT EXISTS (
    SELECT 1
    FROM contract_budget_ledger l
    WHERE l.allocation_id = OLD.id AND l.kind = 'release'
  ) THEN
    RAISE EXCEPTION 'A release ledger entry is required before releasing an allocation'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER funding_allocations_guard_status
BEFORE UPDATE OF status ON funding_allocations
FOR EACH ROW EXECUTE FUNCTION guard_funding_allocation_transition();

CREATE FUNCTION guard_work_order_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'draft' AND NEW.status IN ('open', 'cancelled'))
    OR (OLD.status = 'open' AND NEW.status IN ('in_progress', 'cancelled'))
    OR (OLD.status = 'in_progress' AND NEW.status IN ('on_hold', 'awaiting_acceptance', 'cancelled'))
    OR (OLD.status = 'on_hold' AND NEW.status IN ('in_progress', 'cancelled'))
    OR (OLD.status = 'awaiting_acceptance' AND NEW.status IN ('in_progress', 'accepted'))
    OR (OLD.status = 'accepted' AND NEW.status = 'closed')
  ) THEN
    RAISE EXCEPTION 'Invalid work order transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'in_progress' AND NEW.started_at IS NULL THEN
    NEW.started_at := clock_timestamp();
  END IF;
  IF NEW.status = 'awaiting_acceptance' AND EXISTS (
    SELECT 1
    FROM work_order_items wi
    LEFT JOIN repair_records rr ON rr.work_order_item_id = wi.id
    WHERE wi.work_order_id = OLD.id
      AND (
        rr.id IS NULL
        OR rr.status <> 'completed'
        OR NOT EXISTS (
          SELECT 1 FROM repair_media rm JOIN media_assets ma ON ma.id = rm.media_id
          WHERE rm.repair_id = rr.id AND rm.evidence_kind = 'pre' AND ma.upload_status = 'ready'
        )
        OR NOT EXISTS (
          SELECT 1 FROM repair_media rm JOIN media_assets ma ON ma.id = rm.media_id
          WHERE rm.repair_id = rr.id AND rm.evidence_kind = 'post' AND ma.upload_status = 'ready'
        )
      )
  ) THEN
    RAISE EXCEPTION 'Completed repairs with ready pre/post evidence are required for acceptance'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER work_orders_guard_status
BEFORE UPDATE OF status ON work_orders
FOR EACH ROW EXECUTE FUNCTION guard_work_order_transition();

CREATE FUNCTION guard_media_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.upload_status = OLD.upload_status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.upload_status = 'initiated' AND NEW.upload_status IN ('uploading', 'failed', 'deleted'))
    OR (OLD.upload_status = 'uploading' AND NEW.upload_status IN ('ready', 'failed', 'deleted'))
    OR (OLD.upload_status = 'failed' AND NEW.upload_status IN ('uploading', 'deleted'))
    OR (OLD.upload_status = 'ready' AND NEW.upload_status = 'deleted')
  ) THEN
    RAISE EXCEPTION 'Invalid media transition: % -> %', OLD.upload_status, NEW.upload_status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER media_assets_guard_status
BEFORE UPDATE OF upload_status ON media_assets
FOR EACH ROW EXECUTE FUNCTION guard_media_transition();

CREATE FUNCTION guard_purchase_order_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'draft' AND NEW.status IN ('submitted', 'cancelled'))
    OR (OLD.status = 'submitted' AND NEW.status IN ('approved', 'cancelled'))
    OR (OLD.status = 'approved' AND NEW.status IN ('ordered', 'cancelled'))
    OR (OLD.status = 'ordered' AND NEW.status IN ('partially_received', 'received', 'cancelled'))
    OR (OLD.status = 'partially_received' AND NEW.status IN ('received', 'cancelled'))
    OR (OLD.status = 'received' AND NEW.status = 'closed')
  ) THEN
    RAISE EXCEPTION 'Invalid purchase order transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER purchase_orders_guard_status
BEFORE UPDATE OF status ON purchase_orders
FOR EACH ROW EXECUTE FUNCTION guard_purchase_order_transition();

CREATE FUNCTION guard_repair_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'pending' AND NEW.status IN ('in_progress', 'blocked'))
    OR (OLD.status = 'in_progress' AND NEW.status IN ('completed', 'blocked', 'rework'))
    OR (OLD.status = 'blocked' AND NEW.status = 'in_progress')
    OR (OLD.status = 'rework' AND NEW.status IN ('in_progress', 'completed', 'blocked'))
    OR (OLD.status = 'completed' AND NEW.status = 'rework')
  ) THEN
    RAISE EXCEPTION 'Invalid repair transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER repair_records_guard_status
BEFORE UPDATE OF status ON repair_records
FOR EACH ROW EXECUTE FUNCTION guard_repair_transition();

CREATE FUNCTION guard_service_route_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'ready' AND NEW.status IN ('scheduled', 'cancelled'))
    OR (OLD.status = 'scheduled' AND NEW.status IN ('ready', 'in_progress', 'cancelled'))
    OR (OLD.status = 'in_progress' AND NEW.status IN ('paused', 'submitted', 'cancelled'))
    OR (OLD.status = 'paused' AND NEW.status IN ('scheduled', 'in_progress', 'cancelled'))
    OR (OLD.status = 'submitted' AND NEW.status IN ('in_progress', 'accepted', 'closed'))
    OR (OLD.status = 'accepted' AND NEW.status = 'closed')
  ) THEN
    RAISE EXCEPTION 'Invalid service-route transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'submitted' AND NEW.submitted_at IS NULL THEN NEW.submitted_at := clock_timestamp(); END IF;
  IF NEW.status = 'accepted' AND NEW.accepted_at IS NULL THEN NEW.accepted_at := clock_timestamp(); END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER service_routes_guard_status
BEFORE UPDATE OF status ON service_routes
FOR EACH ROW EXECUTE FUNCTION guard_service_route_transition();

CREATE FUNCTION guard_service_route_run_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'planned' AND NEW.status IN ('in_progress', 'cancelled'))
    OR (OLD.status = 'in_progress' AND NEW.status IN ('ended_early', 'completed'))
  ) THEN
    RAISE EXCEPTION 'Invalid service-route-run transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'in_progress' AND NEW.started_at IS NULL THEN NEW.started_at := clock_timestamp(); END IF;
  IF NEW.status IN ('ended_early', 'completed', 'cancelled') AND NEW.ended_at IS NULL THEN NEW.ended_at := clock_timestamp(); END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER service_route_runs_guard_status
BEFORE UPDATE OF status ON service_route_runs
FOR EACH ROW EXECUTE FUNCTION guard_service_route_run_transition();

CREATE FUNCTION guard_service_route_task_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'pending' AND NEW.status IN ('confirmed', 'denied', 'completed', 'deferred'))
    OR (OLD.status = 'deferred' AND NEW.status IN ('pending', 'confirmed', 'denied', 'completed'))
    OR (OLD.status IN ('confirmed', 'denied') AND NEW.status = 'pending')
    OR (OLD.status = 'completed' AND NEW.status IN ('pending', 'rework'))
    OR (OLD.status = 'rework' AND NEW.status IN ('pending', 'completed', 'deferred'))
  ) THEN
    RAISE EXCEPTION 'Invalid service-route-task transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'completed' AND NEW.completed_at IS NULL THEN NEW.completed_at := clock_timestamp(); END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER service_route_tasks_guard_status
BEFORE UPDATE OF status ON service_route_tasks
FOR EACH ROW EXECUTE FUNCTION guard_service_route_task_transition();

CREATE FUNCTION guard_issue_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected'))
    OR (OLD.status = 'approved' AND NEW.status IN ('converted', 'closed'))
    OR (OLD.status IN ('converted', 'rejected') AND NEW.status = 'closed')
  ) THEN
    RAISE EXCEPTION 'Invalid new-issue transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER new_issues_guard_status
BEFORE UPDATE OF status ON new_issues
FOR EACH ROW EXECUTE FUNCTION guard_issue_transition();

CREATE FUNCTION guard_inventory_reservation_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (OLD.status = 'reserved' AND NEW.status IN ('issued', 'released')) THEN
    RAISE EXCEPTION 'Invalid inventory reservation transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER inventory_reservations_guard_status
BEFORE UPDATE OF status ON inventory_reservations
FOR EACH ROW EXECUTE FUNCTION guard_inventory_reservation_transition();

CREATE FUNCTION guard_warranty_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'active' AND NEW.status IN ('claimed', 'expired', 'void'))
    OR (OLD.status = 'claimed' AND NEW.status IN ('active', 'expired', 'void'))
  ) THEN
    RAISE EXCEPTION 'Invalid warranty transition: % -> %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER warranties_guard_status
BEFORE UPDATE OF status ON warranties
FOR EACH ROW EXECUTE FUNCTION guard_warranty_transition();

-- -----------------------------------------------------------------------------
-- Transaction-safe domain functions
-- -----------------------------------------------------------------------------

CREATE FUNCTION contract_covers_district(p_contract_id uuid, p_district_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(
    c.covers_all_districts
    OR EXISTS (
      SELECT 1 FROM contract_districts cd
      WHERE cd.contract_id = c.id AND cd.district_id = p_district_id
    ),
    false
  )
  FROM contracts c
  WHERE c.id = p_contract_id;
$$;

CREATE FUNCTION contract_available_budget(p_contract_id uuid)
RETURNS numeric(16,2)
LANGUAGE sql
STABLE
AS $$
  SELECT c.budget - coalesce(sum(l.amount_delta), 0)
  FROM contracts c
  LEFT JOIN contract_budget_ledger l ON l.contract_id = c.id
  WHERE c.id = p_contract_id
  GROUP BY c.id, c.budget;
$$;

CREATE FUNCTION inventory_on_hand(p_inventory_item_id uuid, p_warehouse_id uuid)
RETURNS numeric(14,3)
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(sum(quantity_delta), 0)::numeric(14,3)
  FROM inventory_stock_movements
  WHERE inventory_item_id = p_inventory_item_id
    AND warehouse_id = p_warehouse_id;
$$;

CREATE FUNCTION reserve_fault_funding(
  p_fault_id uuid,
  p_contract_id uuid,
  p_actor_id uuid,
  p_expected_report_version bigint,
  p_idempotency_key text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_fault inspection_faults%ROWTYPE;
  v_report inspection_reports%ROWTYPE;
  v_contract contracts%ROWTYPE;
  v_price contract_catalog_items%ROWTYPE;
  v_district_id uuid;
  v_allocation_id uuid;
  v_amount numeric(16,2);
BEGIN
  IF p_idempotency_key IS NOT NULL THEN
    SELECT id INTO v_allocation_id
    FROM funding_allocations
    WHERE idempotency_key = p_idempotency_key
      AND fault_id = p_fault_id
      AND contract_id = p_contract_id;
    IF v_allocation_id IS NOT NULL THEN RETURN v_allocation_id; END IF;
    IF EXISTS (SELECT 1 FROM funding_allocations WHERE idempotency_key = p_idempotency_key) THEN
      RAISE EXCEPTION 'Idempotency key is already used for another funding request'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  SELECT * INTO v_fault FROM inspection_faults WHERE id = p_fault_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Fault % not found', p_fault_id USING ERRCODE = 'P0002'; END IF;

  SELECT * INTO v_report FROM inspection_reports WHERE id = v_fault.report_id FOR UPDATE;
  IF v_report.version <> p_expected_report_version THEN
    RAISE EXCEPTION 'Inspection report version conflict' USING ERRCODE = '40001';
  END IF;
  IF v_report.status <> 'at_municipality' OR v_fault.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'Only verified faults in an at_municipality report may be funded' USING ERRCODE = '23514';
  END IF;

  SELECT d.id INTO v_district_id
  FROM systems s
  JOIN locations l ON l.id = s.location_id
  JOIN streets st ON st.id = l.street_id
  JOIN districts d ON d.id = st.district_id
  WHERE s.id = v_fault.system_id;

  SELECT * INTO v_contract FROM contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Contract % not found', p_contract_id USING ERRCODE = 'P0002'; END IF;
  IF v_contract.status <> 'active' THEN RAISE EXCEPTION 'Contract is not active' USING ERRCODE = '23514'; END IF;
  IF v_contract.starts_on IS NOT NULL AND current_date < v_contract.starts_on THEN
    RAISE EXCEPTION 'Contract has not started' USING ERRCODE = '23514';
  END IF;
  IF v_contract.last_request_on IS NOT NULL AND current_date > v_contract.last_request_on THEN
    RAISE EXCEPTION 'Contract request deadline has passed' USING ERRCODE = '23514';
  END IF;
  IF v_contract.ends_on IS NOT NULL AND current_date > v_contract.ends_on THEN
    RAISE EXCEPTION 'Contract has ended' USING ERRCODE = '23514';
  END IF;
  IF NOT contract_covers_district(p_contract_id, v_district_id) THEN
    RAISE EXCEPTION 'Contract does not cover the fault district' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_price
  FROM contract_catalog_items
  WHERE contract_id = p_contract_id AND catalog_item_id = v_fault.catalog_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catalog item is not priced on this contract' USING ERRCODE = '23514'; END IF;

  v_amount := round(v_fault.quantity * v_price.billed_unit_price, 2);
  IF coalesce(contract_available_budget(p_contract_id), 0) < v_amount THEN
    RAISE EXCEPTION 'Insufficient contract budget' USING ERRCODE = '23514';
  END IF;
  IF v_price.is_out_of_catalog AND (
    coalesce((
      SELECT sum(fa.amount)
      FROM funding_allocations fa
      JOIN contract_catalog_items ci ON ci.id = fa.contract_catalog_item_id
      WHERE fa.contract_id = p_contract_id
        AND fa.status IN ('reserved', 'ordered', 'spent')
        AND ci.is_out_of_catalog
    ), 0) + v_amount
  ) > round(v_contract.budget * v_contract.out_of_catalog_cap_pct / 100, 2) THEN
    RAISE EXCEPTION 'Out-of-catalog contract cap would be exceeded' USING ERRCODE = '23514';
  END IF;

  INSERT INTO funding_allocations (
    fault_id, contract_id, contract_catalog_item_id, quantity_snapshot,
    unit_price_snapshot, status, reserved_by, idempotency_key
  ) VALUES (
    p_fault_id, p_contract_id, v_price.id, v_fault.quantity,
    v_price.billed_unit_price, 'reserved', p_actor_id, p_idempotency_key
  ) RETURNING id INTO v_allocation_id;

  INSERT INTO municipality_fault_decisions (fault_id, decision, allocation_id, decided_by)
  VALUES (p_fault_id, 'fund', v_allocation_id, p_actor_id)
  ON CONFLICT (fault_id) DO UPDATE SET
    decision = EXCLUDED.decision,
    allocation_id = EXCLUDED.allocation_id,
    decided_by = EXCLUDED.decided_by,
    reason = NULL,
    decided_at = clock_timestamp();

  INSERT INTO contract_budget_ledger (
    contract_id, allocation_id, kind, amount_delta, reason, actor_id, idempotency_key
  ) VALUES (
    p_contract_id,
    v_allocation_id,
    'reserve',
    v_amount,
    'Municipality funding reservation',
    p_actor_id,
    CASE WHEN p_idempotency_key IS NULL THEN NULL ELSE 'reserve:' || p_idempotency_key END
  );

  RETURN v_allocation_id;
END;
$$;

CREATE FUNCTION release_fault_funding(
  p_allocation_id uuid,
  p_actor_id uuid,
  p_reason text,
  p_expected_version bigint
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_allocation funding_allocations%ROWTYPE;
BEGIN
  IF btrim(coalesce(p_reason, '')) = '' THEN RAISE EXCEPTION 'Release reason is required'; END IF;

  SELECT * INTO v_allocation
  FROM funding_allocations
  WHERE id = p_allocation_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Allocation % not found', p_allocation_id USING ERRCODE = 'P0002'; END IF;
  IF v_allocation.version <> p_expected_version THEN RAISE EXCEPTION 'Allocation version conflict' USING ERRCODE = '40001'; END IF;
  IF v_allocation.status <> 'reserved' THEN RAISE EXCEPTION 'Only reserved funding can be released by this function'; END IF;

  PERFORM 1 FROM contracts WHERE id = v_allocation.contract_id FOR UPDATE;

  INSERT INTO contract_budget_ledger (
    contract_id, allocation_id, kind, amount_delta, reason, actor_id
  ) VALUES (
    v_allocation.contract_id, v_allocation.id, 'release', -v_allocation.amount, p_reason, p_actor_id
  );

  UPDATE funding_allocations
  SET status = 'released', released_at = clock_timestamp()
  WHERE id = p_allocation_id;
END;
$$;

CREATE FUNCTION submit_report_funding(
  p_report_id uuid,
  p_actor_id uuid,
  p_expected_version bigint
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_report inspection_reports%ROWTYPE;
BEGIN
  SELECT * INTO v_report FROM inspection_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inspection report % not found', p_report_id USING ERRCODE = 'P0002'; END IF;
  IF v_report.version <> p_expected_version THEN RAISE EXCEPTION 'Inspection report version conflict' USING ERRCODE = '40001'; END IF;
  IF v_report.status <> 'at_municipality' THEN RAISE EXCEPTION 'Report is not at municipality'; END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM inspection_faults f
    JOIN municipality_fault_decisions md ON md.fault_id = f.id
    WHERE f.report_id = p_report_id
  ) THEN
    RAISE EXCEPTION 'At least one municipality decision is required';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM inspection_faults f
    WHERE f.report_id = p_report_id
      AND f.verification_status = 'verified'
      AND NOT EXISTS (SELECT 1 FROM municipality_fault_decisions md WHERE md.fault_id = f.id)
  ) THEN
    RAISE EXCEPTION 'Every verified fault requires a fund, decline, or hold decision';
  END IF;

  UPDATE inspection_reports SET status = 'funding_returned' WHERE id = p_report_id;
  INSERT INTO activity_events (subject_type, subject_id, event_type, actor_id)
  VALUES ('inspection_report', p_report_id, 'funding.submitted', p_actor_id);
END;
$$;

CREATE FUNCTION create_work_order_from_report(
  p_report_id uuid,
  p_actor_id uuid,
  p_expected_report_version bigint,
  p_assigned_department_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_report inspection_reports%ROWTYPE;
  v_work_order_id uuid;
  v_work_order_number text;
  v_accept_count integer;
  v_hold_count integer;
BEGIN
  SELECT * INTO v_report FROM inspection_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inspection report % not found', p_report_id USING ERRCODE = 'P0002'; END IF;
  IF v_report.version <> p_expected_report_version THEN RAISE EXCEPTION 'Inspection report version conflict' USING ERRCODE = '40001'; END IF;
  IF v_report.status NOT IN ('funding_returned', 'partially_ordered') THEN
    RAISE EXCEPTION 'Report is not ready for a work order';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM funding_allocations fa
    JOIN inspection_faults f ON f.id = fa.fault_id
    WHERE f.report_id = p_report_id
      AND fa.status = 'reserved'
      AND NOT EXISTS (SELECT 1 FROM gt_fault_decisions gd WHERE gd.fault_id = f.id)
  ) THEN
    RAISE EXCEPTION 'Every reserved line requires an Accept, Reject, or Hold decision';
  END IF;

  -- Rejected lines release their reservation; held lines remain reserved.
  INSERT INTO contract_budget_ledger (
    contract_id, allocation_id, kind, amount_delta, reason, actor_id
  )
  SELECT fa.contract_id, fa.id, 'release', -fa.amount, 'GT rejected funded line', p_actor_id
  FROM funding_allocations fa
  JOIN inspection_faults f ON f.id = fa.fault_id
  JOIN gt_fault_decisions gd ON gd.fault_id = f.id AND gd.decision = 'reject'
  WHERE f.report_id = p_report_id AND fa.status = 'reserved';

  UPDATE funding_allocations fa
  SET status = 'released', released_at = clock_timestamp()
  FROM inspection_faults f, gt_fault_decisions gd
  WHERE fa.fault_id = f.id
    AND gd.fault_id = f.id
    AND gd.decision = 'reject'
    AND f.report_id = p_report_id
    AND fa.status = 'reserved';

  SELECT count(*) INTO v_accept_count
  FROM funding_allocations fa
  JOIN inspection_faults f ON f.id = fa.fault_id
  JOIN gt_fault_decisions gd ON gd.fault_id = f.id AND gd.decision = 'accept'
  WHERE f.report_id = p_report_id AND fa.status = 'reserved';

  IF v_accept_count > 0 THEN
    v_work_order_number := 'WO-' || to_char(current_date, 'YYYY') || '-' || lpad(nextval('work_order_number_seq')::text, 6, '0');
    INSERT INTO work_orders (
      work_order_number, inspection_report_id, status,
      assigned_department_id, created_by
    ) VALUES (
      v_work_order_number, p_report_id, 'open',
      p_assigned_department_id, p_actor_id
    ) RETURNING id INTO v_work_order_id;

    INSERT INTO work_order_items (
      work_order_id, fault_id, funding_allocation_id, system_id,
      catalog_item_id, quantity, unit_price_snapshot
    )
    SELECT
      v_work_order_id, f.id, fa.id, f.system_id,
      f.catalog_item_id, fa.quantity_snapshot, fa.unit_price_snapshot
    FROM funding_allocations fa
    JOIN inspection_faults f ON f.id = fa.fault_id
    JOIN gt_fault_decisions gd ON gd.fault_id = f.id AND gd.decision = 'accept'
    WHERE f.report_id = p_report_id AND fa.status = 'reserved';

    UPDATE funding_allocations fa
    SET status = 'ordered'
    FROM work_order_items wi
    WHERE wi.work_order_id = v_work_order_id
      AND wi.funding_allocation_id = fa.id;

    INSERT INTO activity_events (subject_type, subject_id, event_type, actor_id, payload)
    VALUES (
      'work_order', v_work_order_id, 'work_order.created', p_actor_id,
      jsonb_build_object('inspection_report_id', p_report_id)
    );
  END IF;

  SELECT count(*) INTO v_hold_count
  FROM funding_allocations fa
  JOIN inspection_faults f ON f.id = fa.fault_id
  JOIN gt_fault_decisions gd ON gd.fault_id = f.id AND gd.decision = 'hold'
  WHERE f.report_id = p_report_id AND fa.status = 'reserved';

  UPDATE inspection_reports
  SET status = CASE
    WHEN v_hold_count > 0 THEN 'partially_ordered'::inspection_report_status
    ELSE 'ordered'::inspection_report_status
  END
  WHERE id = p_report_id;

  RETURN v_work_order_id;
END;
$$;

CREATE FUNCTION submit_work_order_for_acceptance(
  p_work_order_id uuid,
  p_actor_id uuid,
  p_expected_version bigint
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order work_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM work_orders WHERE id = p_work_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Work order % not found', p_work_order_id USING ERRCODE = 'P0002'; END IF;
  IF v_order.version <> p_expected_version THEN RAISE EXCEPTION 'Work order version conflict' USING ERRCODE = '40001'; END IF;
  IF v_order.status <> 'in_progress' THEN RAISE EXCEPTION 'Work order is not in progress'; END IF;

  IF EXISTS (
    SELECT 1
    FROM work_order_items wi
    LEFT JOIN repair_records rr ON rr.work_order_item_id = wi.id
    WHERE wi.work_order_id = p_work_order_id
      AND (rr.id IS NULL OR rr.status <> 'completed')
  ) THEN
    RAISE EXCEPTION 'Every work-order item must have a completed repair record';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM work_order_items wi
    JOIN repair_records rr ON rr.work_order_item_id = wi.id
    WHERE wi.work_order_id = p_work_order_id
      AND (
        NOT EXISTS (SELECT 1 FROM repair_media rm JOIN media_assets ma ON ma.id = rm.media_id WHERE rm.repair_id = rr.id AND rm.evidence_kind = 'pre' AND ma.upload_status = 'ready')
        OR NOT EXISTS (SELECT 1 FROM repair_media rm JOIN media_assets ma ON ma.id = rm.media_id WHERE rm.repair_id = rr.id AND rm.evidence_kind = 'post' AND ma.upload_status = 'ready')
      )
  ) THEN
    RAISE EXCEPTION 'Every completed repair requires ready pre- and post-repair evidence';
  END IF;

  UPDATE work_orders
  SET status = 'awaiting_acceptance', submitted_for_acceptance_at = clock_timestamp()
  WHERE id = p_work_order_id;

  INSERT INTO activity_events (subject_type, subject_id, event_type, actor_id)
  VALUES ('work_order', p_work_order_id, 'work_order.submitted_for_acceptance', p_actor_id);
END;
$$;

CREATE FUNCTION accept_work_order_system(
  p_work_order_id uuid,
  p_system_id uuid,
  p_actor_id uuid,
  p_signature_name text,
  p_signature_sha256 text,
  p_expected_work_order_version bigint
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order work_orders%ROWTYPE;
  v_acceptance_id uuid;
BEGIN
  IF btrim(coalesce(p_signature_name, '')) = '' THEN RAISE EXCEPTION 'Signature name is required'; END IF;

  SELECT * INTO v_order FROM work_orders WHERE id = p_work_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Work order % not found', p_work_order_id USING ERRCODE = 'P0002'; END IF;
  IF v_order.version <> p_expected_work_order_version THEN RAISE EXCEPTION 'Work order version conflict' USING ERRCODE = '40001'; END IF;
  IF v_order.status <> 'awaiting_acceptance' THEN RAISE EXCEPTION 'Work order is not awaiting acceptance'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM work_order_items WHERE work_order_id = p_work_order_id AND system_id = p_system_id
  ) THEN
    RAISE EXCEPTION 'System is not part of the work order';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM work_order_items wi
    LEFT JOIN repair_records rr ON rr.work_order_item_id = wi.id
    WHERE wi.work_order_id = p_work_order_id
      AND wi.system_id = p_system_id
      AND (rr.id IS NULL OR rr.status <> 'completed')
  ) THEN
    RAISE EXCEPTION 'System repairs are not complete';
  END IF;

  INSERT INTO work_order_acceptances (
    work_order_id, system_id, decision, decided_by, signature_name, signature_sha256
  ) VALUES (
    p_work_order_id, p_system_id, 'accepted', p_actor_id, btrim(p_signature_name), p_signature_sha256
  ) RETURNING id INTO v_acceptance_id;

  UPDATE funding_allocations fa
  SET status = 'spent'
  FROM work_order_items wi
  WHERE wi.work_order_id = p_work_order_id
    AND wi.system_id = p_system_id
    AND wi.funding_allocation_id = fa.id
    AND fa.status = 'ordered';

  UPDATE systems SET status = 'operational', out_of_service_reason = NULL WHERE id = p_system_id;

  IF NOT EXISTS (
    SELECT 1
    FROM (SELECT DISTINCT system_id FROM work_order_items WHERE work_order_id = p_work_order_id) required
    WHERE NOT EXISTS (
      SELECT 1 FROM work_order_acceptances a
      WHERE a.work_order_id = p_work_order_id
        AND a.system_id = required.system_id
        AND a.decision = 'accepted'
    )
  ) THEN
    UPDATE work_orders
    SET status = 'accepted', accepted_at = clock_timestamp()
    WHERE id = p_work_order_id;
  END IF;

  INSERT INTO activity_events (subject_type, subject_id, event_type, actor_id, payload)
  VALUES (
    'acceptance', v_acceptance_id, 'work_order.system_accepted', p_actor_id,
    jsonb_build_object('work_order_id', p_work_order_id, 'system_id', p_system_id)
  );

  RETURN v_acceptance_id;
END;
$$;

-- The deployment must GRANT these functions explicitly to its runtime role.
REVOKE EXECUTE ON FUNCTION reserve_fault_funding(uuid, uuid, uuid, bigint, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION release_fault_funding(uuid, uuid, text, bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION submit_report_funding(uuid, uuid, bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION create_work_order_from_report(uuid, uuid, bigint, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION submit_work_order_for_acceptance(uuid, uuid, bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION accept_work_order_system(uuid, uuid, uuid, text, text, bigint) FROM PUBLIC;

COMMIT;
