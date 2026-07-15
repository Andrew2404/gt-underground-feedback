export type Perspective = "admin" | "service" | "office" | "inspection";

export type TaskKind = "inspection" | "repair";
export type TaskStatus =
  | "assigned"
  | "in_progress"
  | "scheduled"
  | "paused"
  | "submitted"
  | "office_approved"
  | "work_order"
  | "repair_in_progress"
  | "acceptance_pending"
  | "accepted"
  | "returned";

export type SystemOutcome = "pending" | "healthy" | "faulty" | "blocked";
export type EvidenceState = "uploaded" | "processing" | "failed";

export type ServiceRoutePhase = "verification" | "repair";
export type ServiceRouteStatus = "ready" | "scheduled" | "in_progress" | "paused" | "submitted";
export type ServiceLineStatus = "pending" | "confirmed" | "denied" | "completed" | "deferred";
export type ProcurementReadiness = "stock_invoiced" | "purchase_approved" | "received";
export type RouteStopReason =
  | "weather"
  | "workday_end"
  | "safety"
  | "vehicle_tools"
  | "materials"
  | "wrong_materials"
  | "access"
  | "tbilservice_instruction"
  | "time_daylight"
  | "emergency"
  | "other";

export interface CatalogItem {
  id: number;
  name: string;
  unit: string;
  ceilingPrice: number;
  frequent?: boolean;
}

export interface FaultLine {
  id: string;
  catalogId: number;
  name: string;
  unit: string;
  quantity: number;
  ceilingPrice: number;
  note?: string;
  evidenceIds: string[];
}

export interface EvidenceItem {
  id: string;
  taskId: string;
  systemId?: string;
  faultIds: string[];
  kind: "photo" | "video";
  context: "overview" | "fault" | "before" | "after" | "comment";
  fileName: string;
  mimeType: string;
  size: number;
  storageKey: string;
  state: EvidenceState;
  createdAt: string;
  createdBy: string;
}

export interface SystemCheck {
  id: string;
  number: number;
  label: string;
  positionHint: string;
  outcome: SystemOutcome;
  blockedReason?: string;
  faults: FaultLine[];
  repairComplete?: boolean;
}

export interface TimelineEvent {
  id: string;
  type: "state" | "comment" | "evidence" | "system" | "review";
  message: string;
  detail?: string;
  actor: string;
  perspective: Perspective;
  createdAt: string;
}

export interface LocationSummary {
  district: string;
  street: string;
  address: string;
  landmark?: string;
  latitude?: number;
  longitude?: number;
}

export interface ServiceRoutePart {
  id: string;
  catalogId: number;
  name: string;
  unit: string;
  targetCount: number;
  source: "stock" | "purchase";
  readiness: ProcurementReadiness;
  reference: string;
}

export interface ServiceRouteLine {
  id: string;
  partId: string;
  catalogId: number;
  name: string;
  unit: string;
  requestedQuantity: number;
  completedQuantity: number;
  status: ServiceLineStatus;
  decisionReason?: string;
  note?: string;
  evidenceIds: string[];
  sourceEvidenceLabel?: string;
}

export interface ServiceRouteCheckpoint {
  id: string;
  order: number;
  address: string;
  landmark?: string;
  systemId: string;
  systemNumber: number;
  positionHint: string;
  lines: ServiceRouteLine[];
}

export interface ServiceOuting {
  id: string;
  plannedFor?: string;
  startedAt: string;
  endedAt?: string;
  endedReason?: RouteStopReason;
  note?: string;
  resumeOn?: string;
  completedLineCountAtStart: number;
}

export interface ServiceRoute {
  id: string;
  workOrderReference: string;
  sourceReference: string;
  phase: ServiceRoutePhase;
  status: ServiceRouteStatus;
  street: string;
  title: string;
  scheduledFor?: string;
  currentCheckpointId?: string;
  parts: ServiceRoutePart[];
  checkpoints: ServiceRouteCheckpoint[];
  outings: ServiceOuting[];
}

export interface WorkTask {
  id: string;
  reference: string;
  tenderReference: string;
  kind: TaskKind;
  status: TaskStatus;
  priority: "normal" | "high" | "urgent";
  dueAt: string;
  location: LocationSummary;
  systems: SystemCheck[];
  evidence: EvidenceItem[];
  timeline: TimelineEvent[];
  serviceRoute?: ServiceRoute;
  crew?: string;
  claimedDevice?: string;
  claimedAt?: string;
  submittedAt?: string;
  revision: number;
  version: number;
  locked: boolean;
  cachedOffline: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserAccount {
  id: string;
  username: string;
  displayName: string;
  shortName: string;
  perspective: Perspective;
}

export interface AppState {
  version: number;
  catalog: CatalogItem[];
  tasks: WorkTask[];
}

export const PERSPECTIVE_LABELS: Record<Perspective, string> = {
  admin: "GT ადმინისტრაცია",
  service: "GT სერვისი",
  office: "თბილსერვისის ოფისი",
  inspection: "თბილსერვისის ინსპექცია",
};

export const STATUS_LABELS: Record<TaskStatus, string> = {
  assigned: "დანიშნულია",
  in_progress: "მიმდინარეობს",
  scheduled: "დაგეგმილია",
  paused: "შემდეგ გასვლამდე შეჩერებულია",
  submitted: "GT ოფისში გაგზავნილია",
  office_approved: "დამტკიცებულია",
  work_order: "სამუშაო შეკვეთა",
  repair_in_progress: "რემონტი მიმდინარეობს",
  acceptance_pending: "მიღებას ელოდება",
  accepted: "მიღებულია",
  returned: "დაბრუნებულია",
};
