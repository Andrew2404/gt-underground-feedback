import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import legacySeedJson from "../../../data/legacy-gt-seed.json";
import type {
  AppState,
  CatalogItem,
  EvidenceItem,
  FaultLine,
  Perspective,
  RouteStopReason,
  ServiceRoute,
  ServiceRouteCheckpoint,
  ServiceRouteLine,
  SystemCheck,
  SystemOutcome,
  TimelineEvent,
  UserAccount,
  WorkTask,
} from "@/lib/app-types";
import { feedbackDatabase } from "@/lib/server/platform-storage";

type LegacySeed = {
  repair_catalog: Array<{ id: number; name_ka: string; unit: string; ceiling_price: number }>;
  districts: Array<{
    name_ka: string;
    streets: Array<{
      name_ka: string;
      locations: Array<{
        address_ka: string;
        nickname_ka: string;
        total_systems: number;
        repairs: Array<{ repair_catalog_id: number; quantity: number }>;
      }>;
    }>;
  }>;
};

export type TaskAction =
  | { type: "claim"; deviceId?: string }
  | {
      type: "update_system";
      systemId: string;
      outcome: SystemOutcome;
      blockedReason?: string;
      faults: FaultLine[];
      expectedVersion: number;
    }
  | { type: "attach_evidence"; evidence: EvidenceItem }
  | { type: "comment"; message: string }
  | { type: "submit"; expectedVersion: number }
  | { type: "review"; decision: "approve" | "return"; comment?: string }
  | { type: "office_decision"; decision: "approve" | "return"; comment?: string }
  | { type: "acceptance"; decision: "accept" | "return"; comment?: string }
  | { type: "start_repair"; deviceId?: string }
  | { type: "complete_system"; systemId: string; expectedVersion: number }
  | { type: "schedule_route"; scheduledFor: string; expectedVersion: number }
  | { type: "start_route"; deviceId?: string; expectedVersion: number }
  | {
      type: "update_route_line";
      checkpointId: string;
      lineId: string;
      status: "confirmed" | "denied" | "completed";
      reason?: string;
      expectedVersion: number;
    }
  | { type: "complete_route_checkpoint"; checkpointId: string; expectedVersion: number }
  | {
      type: "defer_route_line";
      checkpointId: string;
      lineId: string;
      reason: string;
      note?: string;
      expectedVersion: number;
    }
  | { type: "reopen_route_line"; checkpointId: string; lineId: string; expectedVersion: number }
  | {
      type: "defer_checkpoint";
      checkpointId: string;
      reason: string;
      note?: string;
      expectedVersion: number;
    }
  | {
      type: "pause_route";
      reason: RouteStopReason;
      note?: string;
      resumeOn?: string;
      expectedVersion: number;
    }
  | { type: "resume_route"; deviceId?: string; expectedVersion: number }
  | { type: "submit_route"; expectedVersion: number };

export interface LocationOption {
  id: string;
  district: string;
  street: string;
  address: string;
  landmark?: string;
  totalSystems: number;
}

const dataDirectory = path.join(process.cwd(), ".local");
const statePath = path.join(dataDirectory, "state.json");
let writeQueue = Promise.resolve();

function event(
  actor: UserAccount,
  type: TimelineEvent["type"],
  message: string,
  detail?: string,
): TimelineEvent {
  return {
    id: randomUUID(),
    type,
    message,
    detail,
    actor: actor.displayName,
    perspective: actor.perspective,
    createdAt: new Date().toISOString(),
  };
}

function systems(count: number, presets: Partial<SystemCheck>[] = []): SystemCheck[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `system-${index + 1}`,
    number: index + 1,
    label: `სისტემა №${index + 1}`,
    positionHint: `${index + 1}-ე მარცხნიდან, ემბლემისკენ დგომისას`,
    outcome: "pending",
    faults: [],
    ...presets[index],
  }));
}

const REPAIR_ROUTE_STOPS = [
  "ჭავჭავაძის გამზ. 74",
  "ჭავჭავაძის გამზ. 66",
  "ჭავჭავაძის გამზ. 62",
  "ჭავჭავაძის გამზ. 58",
  "ჭავჭავაძის გამზ. 54",
  "ჭავჭავაძის გამზ. 46",
  "ჭავჭავაძის გამზ. 42",
  "ჭავჭავაძის გამზ. 34",
] as const;

const VERIFICATION_ROUTE_STOPS = [
  "მიქელაძის ქ. 9",
  "მიქელაძის ქ. 19",
  "ყიფშიძის ქ. 13",
  "ყიფშიძის ქ. 9ბ",
  "ყიფშიძის ქ. 7",
] as const;

function requireCatalogItem(catalog: CatalogItem[], id: number): CatalogItem {
  const item = catalog.find((candidate) => candidate.id === id);
  if (!item) throw new Error(`კატალოგის პოზიცია ${id} ვერ მოიძებნა`);
  return item;
}

function routeLine(
  item: CatalogItem,
  checkpointId: string,
  sourceEvidenceLabel: string,
): ServiceRouteLine {
  return {
    id: `${checkpointId}-line-${item.id}`,
    partId: `part-${item.id}`,
    catalogId: item.id,
    name: item.name,
    unit: item.unit,
    requestedQuantity: 1,
    completedQuantity: 0,
    status: "pending",
    evidenceIds: [],
    sourceEvidenceLabel,
  };
}

function routeCheckpoint(
  routeId: string,
  order: number,
  address: string,
  items: CatalogItem[],
): ServiceRouteCheckpoint {
  const id = `${routeId}-checkpoint-${order}`;
  return {
    id,
    order,
    address,
    systemId: `${routeId}-system-${order}`,
    systemNumber: 1,
    positionHint: `${order}-ე გაჩერება ქუჩის დასაწყისიდან`,
    lines: items.map((item) =>
      routeLine(item, id, `თბილსერვისის ინსპექციის ვიდეო · სისტემა ${order}`),
    ),
  };
}

function demoRepairRoute(catalog: CatalogItem[]): ServiceRoute {
  const shockAbsorbers = requireCatalogItem(catalog, 14);
  const pedalBolt = requireCatalogItem(catalog, 8);
  const checkpoints = REPAIR_ROUTE_STOPS.map((address, index) =>
    routeCheckpoint(
      "route-rep-018",
      index + 1,
      address,
      index === 1 || index === 5 ? [shockAbsorbers, pedalBolt] : [shockAbsorbers],
    ),
  );
  return {
    id: "route-rep-018",
    workOrderReference: "WO-026",
    sourceReference: "INS-TBS-041",
    phase: "repair",
    status: "ready",
    street: "ჭავჭავაძის გამზირი",
    title: shockAbsorbers.name,
    parts: [
      {
        id: `part-${shockAbsorbers.id}`,
        catalogId: shockAbsorbers.id,
        name: shockAbsorbers.name,
        unit: shockAbsorbers.unit,
        targetCount: checkpoints.length,
        source: "purchase",
        readiness: "received",
        reference: "PO-TS-014 · თბილსერვისის მიერ დადასტურებულია",
      },
      {
        id: `part-${pedalBolt.id}`,
        catalogId: pedalBolt.id,
        name: pedalBolt.name,
        unit: pedalBolt.unit,
        targetCount: 2,
        source: "stock",
        readiness: "stock_invoiced",
        reference: "INV-GT-026 · მარაგიდან გამოყოფილია",
      },
    ],
    checkpoints,
    outings: [],
  };
}

function demoVerificationRoute(catalog: CatalogItem[]): ServiceRoute {
  const lock = requireCatalogItem(catalog, 24);
  const mechanism = requireCatalogItem(catalog, 9);
  const checkpoints = VERIFICATION_ROUTE_STOPS.map((address, index) =>
    routeCheckpoint(
      "route-ver-026",
      index + 1,
      address,
      index === 2 ? [mechanism, lock] : [mechanism],
    ),
  );
  return {
    id: "route-ver-026",
    workOrderReference: "VER-026",
    sourceReference: "TBS-INS-052",
    phase: "verification",
    status: "ready",
    street: "ყიფშიძის ქუჩა",
    title: "ინსპექციის მოთხოვნების ადგილზე გადამოწმება",
    parts: [],
    checkpoints,
    outings: [],
  };
}

function normalizeServiceRoutes(state: AppState): AppState {
  const repair = state.tasks.find((task) => task.id === "task-kip-19");
  if (repair && !repair.serviceRoute) {
    repair.serviceRoute = demoRepairRoute(state.catalog);
    repair.kind = "repair";
    repair.status = "work_order";
    repair.locked = false;
    repair.crew = undefined;
    if (!repair.timeline.some((item) => item.id === "service-route-migration-repair")) {
      repair.timeline.unshift({
        id: "service-route-migration-repair",
        type: "state",
        message: "ქუჩის სამუშაო პაკეტი სერვისისთვის მზადაა",
        detail: "ნაწილები მიღებულია; გასვლის თარიღი სერვისის გუნდმა უნდა დაგეგმოს.",
        actor: "გიორგი — GT ადმინისტრატორი",
        perspective: "admin",
        createdAt: repair.updatedAt,
      });
    }
  }

  const verification = state.tasks.find((task) => task.id === "task-kip-09");
  if (verification && !verification.serviceRoute) {
    verification.serviceRoute = demoVerificationRoute(state.catalog);
    verification.kind = "inspection";
    verification.status = "assigned";
    verification.locked = false;
    verification.crew = undefined;
    if (!verification.timeline.some((item) => item.id === "service-route-migration-verification")) {
      verification.timeline.unshift({
        id: "service-route-migration-verification",
        type: "state",
        message: "თბილსერვისის მოთხოვნა ადგილზე გადასამოწმებლად მოვიდა",
        actor: "თბილსერვისის ინსპექცია",
        perspective: "inspection",
        createdAt: verification.updatedAt,
      });
    }
  }
  if (verification?.serviceRoute?.phase === "verification") {
    verification.serviceRoute.parts = [];
  }
  return state;
}

async function initialState(): Promise<AppState> {
  const seed = legacySeedJson as LegacySeed;
  const catalog: CatalogItem[] = seed.repair_catalog.map((item, index) => ({
    id: item.id,
    name: item.name_ka,
    unit: item.unit,
    ceilingPrice: item.ceiling_price,
    frequent: [8, 9, 14, 19, 22, 24].includes(item.id) || index < 2,
  }));
  const firstStreet = seed.districts[0].streets[0];
  const [first, second, third] = firstStreet.locations;
  const now = new Date();
  const due = (days: number) => new Date(now.getTime() + days * 86400000).toISOString();
  const createdAt = now.toISOString();
  const systemFault: FaultLine = {
    id: "fault-demo-1",
    catalogId: catalog[8].id,
    name: catalog[8].name,
    unit: catalog[8].unit,
    quantity: 1,
    ceilingPrice: catalog[8].ceilingPrice,
    note: "ადგილზე ხელახლა შესამოწმებელია",
    evidenceIds: [],
  };

  const base = (
    id: string,
    reference: string,
    location: typeof first,
    extra: Partial<WorkTask>,
  ): WorkTask => ({
    id,
    reference,
    tenderReference: "NAT260013171",
    kind: "inspection",
    status: "assigned",
    priority: "normal",
    dueAt: due(4),
    location: {
      district: seed.districts[0].name_ka,
      street: firstStreet.name_ka,
      address: location.address_ka,
      landmark: location.nickname_ka,
    },
    systems: systems(location.total_systems),
    evidence: [],
    timeline: [],
    revision: 1,
    version: 1,
    locked: false,
    cachedOffline: false,
    createdAt,
    updatedAt: createdAt,
    ...extra,
  });

  const state: AppState = {
    version: 1,
    catalog,
    tasks: [
      base("task-kip-09", "INS-026", first, {
        priority: "high",
        dueAt: due(1),
        timeline: [
          {
            id: randomUUID(),
            type: "state",
            message: "შემოწმება დაენიშნა GT სერვისს",
            actor: "გიორგი — GT ადმინისტრატორი",
            perspective: "admin",
            createdAt,
          },
        ],
      }),
      base("task-kip-19", "REP-018", second, {
        kind: "repair",
        status: "returned",
        priority: "urgent",
        dueAt: due(0),
        revision: 2,
        systems: systems(second.total_systems, [
          { outcome: "faulty", faults: [systemFault] },
          { outcome: "healthy" },
        ]),
        timeline: [
          {
            id: randomUUID(),
            type: "review",
            message: "სამუშაო დაბრუნებულია დასაზუსტებლად",
            detail: "სისტემა №1-ის შემდეგი ვიდეო თავიდან გადაიღეთ — დაზიანებული ნაწილი სრულად არ ჩანს.",
            actor: "თბილსერვისის ინსპექცია",
            perspective: "inspection",
            createdAt,
          },
        ],
      }),
      base("task-kip-13", "INS-024", third, {
        status: "submitted",
        dueAt: due(2),
        locked: true,
        crew: "ეკიპაჟი 2",
        submittedAt: createdAt,
        systems: systems(third.total_systems, [
          { outcome: "healthy" },
          { outcome: "healthy" },
          { outcome: "faulty", faults: [{ ...systemFault, id: "fault-demo-2" }] },
          { outcome: "healthy" },
          { outcome: "healthy" },
        ]),
        evidence: [
          {
            id: "evidence-demo-overview",
            taskId: "task-kip-13",
            faultIds: ["fault-demo-2"],
            kind: "video",
            context: "overview",
            fileName: "location-overview.mp4",
            mimeType: "video/mp4",
            size: 4820000,
            storageKey: "demo/not-present.mp4",
            state: "uploaded",
            createdAt,
            createdBy: "ეკიპაჟი 2",
          },
        ],
        timeline: [
          {
            id: randomUUID(),
            type: "state",
            message: "რეპორტი გაგზავნილია GT ოფისში",
            actor: "GT სერვისის დეპარტამენტი · ეკიპაჟი 2",
            perspective: "service",
            createdAt,
          },
        ],
      }),
    ],
  };
  return normalizeServiceRoutes(state);
}

async function ensureState() {
  await mkdir(dataDirectory, { recursive: true });
  try {
    await readFile(statePath, "utf8");
  } catch {
    const state = await initialState();
    await writeFile(statePath, JSON.stringify(state, null, 2), "utf8");
  }
}

async function ensureFeedbackStateTable(db: D1Database) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS feedback_app_state (
    id TEXT PRIMARY KEY NOT NULL,
    payload TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  )`).run();
}

export async function readState(): Promise<AppState> {
  const db = feedbackDatabase();
  if (db) {
    await ensureFeedbackStateTable(db);
    const row = await db.prepare("SELECT payload FROM feedback_app_state WHERE id = ?")
      .bind("primary")
      .first<{ payload: string }>();
    if (row?.payload) return normalizeServiceRoutes(JSON.parse(row.payload) as AppState);
    const state = await initialState();
    await db.prepare("INSERT INTO feedback_app_state (id, payload, revision, updated_at) VALUES (?, ?, ?, ?)")
      .bind("primary", JSON.stringify(state), state.version, Date.now())
      .run();
    return state;
  }
  await ensureState();
  return normalizeServiceRoutes(JSON.parse(await readFile(statePath, "utf8")) as AppState);
}

async function writeState(state: AppState) {
  const db = feedbackDatabase();
  if (db) {
    await ensureFeedbackStateTable(db);
    const previousRevision = state.version - 1;
    const result = await db.prepare(`UPDATE feedback_app_state
      SET payload = ?, revision = ?, updated_at = ?
      WHERE id = ? AND revision = ?`)
      .bind(JSON.stringify(state), state.version, Date.now(), "primary", previousRevision)
      .run();
    if (result.meta.changes !== 1) {
      throw new Error("მონაცემები სხვა მოწყობილობაზე შეიცვალა. განაახლეთ გვერდი და სცადეთ თავიდან.");
    }
    return;
  }
  const temporary = `${statePath}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(state, null, 2), "utf8");
  await rename(temporary, statePath);
}

export async function listLocations(): Promise<LocationOption[]> {
  const seed = legacySeedJson as LegacySeed;
  return seed.districts.flatMap((district) =>
    district.streets.flatMap((street) =>
      street.locations.map((location, index) => ({
        id: `${district.name_ka}-${street.name_ka}-${index + 1}`,
        district: district.name_ka,
        street: street.name_ka,
        address: location.address_ka,
        landmark: location.nickname_ka || undefined,
        totalSystems: location.total_systems,
      })),
    ),
  );
}

export async function createInspectionTask(
  locationId: string,
  actor: UserAccount,
): Promise<WorkTask> {
  requirePerspective(actor, ["service"]);
  let result: WorkTask | undefined;
  let failure: Error | undefined;
  writeQueue = writeQueue.then(async () => {
    try {
      const location = (await listLocations()).find((candidate) => candidate.id === locationId);
      if (!location) throw new Error("ლოკაცია ვერ მოიძებნა");
      const state = await readState();
      const duplicate = state.tasks.find(
        (task) => task.location.district === location.district && task.location.street === location.street && task.location.address === location.address && !["accepted"].includes(task.status),
      );
      if (duplicate) throw new Error(`ამ ლოკაციაზე უკვე არსებობს აქტიური სამუშაო ${duplicate.reference}`);
      const now = new Date();
      const sequence = Math.max(0, ...state.tasks.map((task) => Number(task.reference.split("-").at(-1)) || 0)) + 1;
      const task: WorkTask = {
        id: randomUUID(),
        reference: `INS-${String(sequence).padStart(3, "0")}`,
        tenderReference: "NAT260013171",
        kind: "inspection",
        status: "assigned",
        priority: "normal",
        dueAt: new Date(now.getTime() + 3 * 86400000).toISOString(),
        location: {
          district: location.district,
          street: location.street,
          address: location.address,
          landmark: location.landmark,
        },
        systems: systems(location.totalSystems),
        evidence: [],
        timeline: [event(actor, "state", "ახალი საველე შემოწმება შეიქმნა")],
        revision: 1,
        version: 1,
        locked: false,
        cachedOffline: false,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      state.tasks.unshift(task);
      state.version += 1;
      await writeState(state);
      result = structuredClone(task);
    } catch (error) {
      failure = error instanceof Error ? error : new Error("შემოწმება ვერ შეიქმნა");
    }
  });
  await writeQueue;
  if (failure) throw failure;
  if (!result) throw new Error("შემოწმება ვერ შეიქმნა");
  return result;
}

export async function mutateTask(
  taskId: string,
  action: TaskAction,
  actor: UserAccount,
): Promise<WorkTask> {
  let result: WorkTask | undefined;
  let failure: Error | undefined;
  writeQueue = writeQueue.then(async () => {
    try {
      const state = await readState();
      const task = state.tasks.find((candidate) => candidate.id === taskId);
      if (!task) throw new Error("სამუშაო ვერ მოიძებნა");
      applyAction(task, action, actor);
      task.updatedAt = new Date().toISOString();
      task.version += 1;
      state.version += 1;
      await writeState(state);
      result = structuredClone(task);
    } catch (error) {
      failure = error instanceof Error ? error : new Error("ცვლილება ვერ შეინახა");
    }
  });
  await writeQueue;
  if (failure) throw failure;
  if (!result) throw new Error("ცვლილება ვერ შეინახა");
  return result;
}

function requirePerspective(actor: UserAccount, allowed: Perspective[]) {
  if (!allowed.includes(actor.perspective)) throw new Error("ამ მოქმედების უფლება არ გაქვთ");
}

function requireVersion(task: WorkTask, expectedVersion: number) {
  if (task.version !== expectedVersion) {
    throw new Error("ეს სამუშაო სხვა მოწყობილობაზე შეიცვალა. განაახლეთ მონაცემები.");
  }
}

function requireServiceRoute(task: WorkTask): ServiceRoute {
  if (!task.serviceRoute) throw new Error("ქუჩის მარშრუტი ვერ მოიძებნა");
  return task.serviceRoute;
}

function routeCheckpointIsResolved(route: ServiceRoute, checkpoint: ServiceRouteCheckpoint) {
  return checkpoint.lines.every((line) =>
    route.phase === "verification"
      ? line.status === "confirmed" || line.status === "denied"
      : line.status === "completed",
  );
}

function nextRouteCheckpoint(route: ServiceRoute): ServiceRouteCheckpoint | undefined {
  return [...route.checkpoints]
    .sort((left, right) => left.order - right.order)
    .find((checkpoint) => !routeCheckpointIsResolved(route, checkpoint));
}

function resolvedRouteLineCount(route: ServiceRoute) {
  return route.checkpoints.reduce(
    (total, checkpoint) =>
      total + checkpoint.lines.filter((line) =>
        route.phase === "verification"
          ? line.status === "confirmed" || line.status === "denied"
          : line.status === "completed",
      ).length,
    0,
  );
}

function routeMaterialsReady(route: ServiceRoute) {
  if (route.phase !== "repair") return true;
  return route.parts.every((part) =>
    part.source === "stock"
      ? part.readiness === "stock_invoiced" || part.readiness === "received"
      : part.readiness === "received",
  );
}

function stopReasonLabel(reason: RouteStopReason) {
  return {
    weather: "წვიმა / ცუდი ამინდი",
    workday_end: "სამუშაო დრო დასრულდა",
    safety: "უსაფრთხოების საკითხი",
    vehicle_tools: "მანქანა ან ხელსაწყო",
    materials: "მასალა ამოიწურა",
    wrong_materials: "მასალა აკლია ან არასწორია",
    access: "ადგილზე წვდომა ვერ მოხერხდა",
    tbilservice_instruction: "თბილსერვისის მითითება",
    time_daylight: "დრო / დღის სინათლე დასრულდა",
    emergency: "გადაუდებელი შემთხვევა",
    other: "სხვა მიზეზი",
  }[reason];
}

function applyAction(task: WorkTask, action: TaskAction, actor: UserAccount) {
  const now = new Date().toISOString();
  switch (action.type) {
    case "claim": {
      requirePerspective(actor, ["service"]);
      if (task.locked) throw new Error("გაგზავნილი სამუშაო დაბლოკილია");
      if (task.crew && task.claimedDevice && action.deviceId && task.claimedDevice !== action.deviceId) {
        throw new Error(`სამუშაოს უკვე ასრულებს ${task.crew}`);
      }
      task.crew = "GT სერვისის გუნდი";
      task.claimedDevice = action.deviceId;
      task.claimedAt = now;
      task.status = task.kind === "repair" ? "repair_in_progress" : "in_progress";
      task.timeline.unshift(event(actor, "state", `სამუშაო დაიწყო · ${task.crew}`));
      return;
    }
    case "start_repair": {
      requirePerspective(actor, ["service"]);
      if (task.kind !== "repair" || task.locked) throw new Error("რემონტის დაწყება შეუძლებელია");
      task.crew = "GT სერვისის გუნდი";
      task.claimedDevice = action.deviceId;
      task.claimedAt = now;
      task.status = "repair_in_progress";
      task.timeline.unshift(event(actor, "state", `რემონტი დაიწყო · ${task.crew}`));
      return;
    }
    case "update_system": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      if (task.locked) throw new Error("გაგზავნილი სამუშაო დაბლოკილია");
      if (action.outcome === "blocked" && !action.blockedReason?.trim()) {
        throw new Error("მიუთითეთ, რატომ ვერ შემოწმდა სისტემა");
      }
      const system = task.systems.find((candidate) => candidate.id === action.systemId);
      if (!system) throw new Error("სისტემა ვერ მოიძებნა");
      system.outcome = action.outcome;
      system.blockedReason = action.outcome === "blocked" ? action.blockedReason?.trim() : undefined;
      system.faults = action.outcome === "faulty" ? action.faults : [];
      task.timeline.unshift(event(actor, "system", `${system.label} განახლდა`, task.crew));
      return;
    }
    case "attach_evidence": {
      requirePerspective(actor, ["service"]);
      if (task.locked) throw new Error("გაგზავნილ სამუშაოზე ფაილის დამატება შეუძლებელია");
      task.evidence.push(action.evidence);
      const routeCheckpoint = task.serviceRoute?.checkpoints.find(
        (checkpoint) => checkpoint.systemId === action.evidence.systemId,
      );
      if (routeCheckpoint && action.evidence.context === "after") {
        routeCheckpoint.lines.forEach((line) => {
          if (!line.evidenceIds.includes(action.evidence.id)) line.evidenceIds.push(action.evidence.id);
        });
      }
      task.timeline.unshift(
        event(actor, "evidence", "მტკიცებულება ატვირთულია", action.evidence.fileName),
      );
      return;
    }
    case "comment": {
      const message = action.message.trim();
      if (!message) throw new Error("კომენტარი ცარიელია");
      task.timeline.unshift(event(actor, "comment", message));
      return;
    }
    case "submit": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      if (task.locked) throw new Error("სამუშაო უკვე გაგზავნილია");
      const pending = task.systems.filter((system) => system.outcome === "pending");
      if (pending.length) throw new Error(`${pending.length} სისტემა ჯერ არ არის შემოწმებული`);
      const hasFault = task.systems.some((system) => system.faults.length > 0);
      const hasOverview = task.evidence.some(
        (item) => item.context === "overview" && item.state === "uploaded",
      );
      if (hasFault && !hasOverview) throw new Error("ხარვეზიან ლოკაციას მიმოხილვის ფოტო ან ვიდეო აკლია");
      if (task.evidence.some((item) => item.state !== "uploaded")) {
        throw new Error("დაელოდეთ ყველა მტკიცებულების ატვირთვას");
      }
      if (task.kind === "repair") {
        const incomplete = task.systems.filter(
          (system) => system.faults.length > 0 && !system.repairComplete,
        );
        if (incomplete.length) throw new Error(`${incomplete.length} სისტემის რემონტი ჯერ არ დასრულებულა`);
      }
      task.status = task.kind === "repair" ? "acceptance_pending" : "submitted";
      task.submittedAt = now;
      task.locked = true;
      task.timeline.unshift(event(actor, "state", "რეპორტი გაგზავნილია და დაიბლოკა", task.crew));
      return;
    }
    case "review": {
      requirePerspective(actor, ["admin"]);
      if (task.status !== "submitted") throw new Error("ეს რეპორტი GT-ის განხილვას არ ელოდება");
      if (action.decision === "return") {
        if (!action.comment?.trim()) throw new Error("დაბრუნების მიზეზი აუცილებელია");
        task.status = "returned";
        task.locked = false;
        task.revision += 1;
        task.timeline.unshift(event(actor, "review", "რეპორტი დაბრუნდა ახალ რევიზიად", action.comment));
      } else {
        task.status = "office_approved";
        task.locked = true;
        task.timeline.unshift(event(actor, "review", "GT-ის შემოწმება დასრულდა", action.comment));
      }
      return;
    }
    case "office_decision": {
      requirePerspective(actor, ["office"]);
      if (task.status !== "office_approved") throw new Error("სამუშაო ოფისის გადაწყვეტილებას არ ელოდება");
      if (action.decision === "return") {
        if (!action.comment?.trim()) throw new Error("დაბრუნების მიზეზი აუცილებელია");
        task.status = "returned";
        task.locked = false;
        task.revision += 1;
        task.timeline.unshift(event(actor, "review", "თბილსერვისის ოფისმა დააბრუნა", action.comment));
      } else {
        task.status = "work_order";
        task.locked = false;
        task.kind = "repair";
        task.timeline.unshift(event(actor, "review", "სამუშაო შეკვეთა დამტკიცდა", action.comment));
      }
      return;
    }
    case "acceptance": {
      requirePerspective(actor, ["inspection"]);
      if (task.status !== "acceptance_pending") throw new Error("სამუშაო მიღებას არ ელოდება");
      if (action.decision === "return") {
        if (!action.comment?.trim()) throw new Error("დაბრუნების მიზეზი აუცილებელია");
        task.status = "returned";
        task.locked = false;
        task.revision += 1;
        task.timeline.unshift(event(actor, "review", "ინსპექციამ სამუშაო დააბრუნა", action.comment));
      } else {
        task.status = "accepted";
        task.locked = true;
        task.timeline.unshift(event(actor, "review", "სამუშაო მიღებულია", action.comment));
      }
      return;
    }
    case "schedule_route": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      const route = requireServiceRoute(task);
      if (task.locked || !["ready", "paused", "scheduled"].includes(route.status)) {
        throw new Error("ამ მარშრუტის დაგეგმვა ახლა შეუძლებელია");
      }
      if (!routeMaterialsReady(route)) {
        throw new Error("გასვლამდე მარაგი უნდა იყოს გამოყოფილი და შესყიდული ნაწილები მიღებული");
      }
      route.scheduledFor = action.scheduledFor;
      route.status = "scheduled";
      task.status = "scheduled";
      task.crew = "GT სერვისის გუნდი";
      task.timeline.unshift(event(actor, "state", `გასვლა დაიგეგმა · ${action.scheduledFor}`));
      return;
    }
    case "start_route": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      const route = requireServiceRoute(task);
      if (task.locked || route.status !== "scheduled") {
        throw new Error("ჯერ დაგეგმეთ გასვლის დღე");
      }
      if (!routeMaterialsReady(route)) {
        throw new Error("გასვლამდე მარაგი უნდა იყოს გამოყოფილი და შესყიდული ნაწილები მიღებული");
      }
      const first = nextRouteCheckpoint(route);
      if (!first) throw new Error("მარშრუტზე დარჩენილი სამუშაო არ არის");
      task.crew = "GT სერვისის გუნდი";
      task.claimedDevice = action.deviceId;
      task.claimedAt = now;
      route.status = "in_progress";
      route.currentCheckpointId = first.id;
      route.outings.push({
        id: randomUUID(),
        plannedFor: route.scheduledFor,
        startedAt: now,
        completedLineCountAtStart: resolvedRouteLineCount(route),
      });
      task.status = route.phase === "repair" ? "repair_in_progress" : "in_progress";
      task.timeline.unshift(event(actor, "state", `გასვლა დაიწყო · ${route.street}`, first.address));
      return;
    }
    case "update_route_line": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      const route = requireServiceRoute(task);
      if (task.locked || route.status !== "in_progress") {
        throw new Error("მარშრუტი აქტიური არ არის");
      }
      const checkpoint = route.checkpoints.find((candidate) => candidate.id === action.checkpointId);
      const line = checkpoint?.lines.find((candidate) => candidate.id === action.lineId);
      if (!checkpoint || !line) throw new Error("სამუშაო ხაზი ვერ მოიძებნა");
      if (route.phase === "verification" && action.status === "completed") {
        throw new Error("გადამოწმებისას დაადასტურეთ ან უარყავით მოთხოვნა");
      }
      if (route.phase === "repair" && action.status !== "completed") {
        throw new Error("რემონტის ხაზზე დასრულება უნდა აღინიშნოს");
      }
      if (action.status === "denied" && !action.reason?.trim()) {
        throw new Error("უარყოფის მიზეზი აუცილებელია");
      }
      if (action.status === "completed") {
        const evidence = task.evidence.filter(
          (item) => item.systemId === checkpoint.systemId && item.context === "after" && item.state === "uploaded",
        );
        if (!evidence.length) throw new Error("ჯერ გადაიღეთ სამუშაოს შემდეგი ვიდეო ან ფოტო");
        line.evidenceIds = evidence.map((item) => item.id);
        line.completedQuantity = line.requestedQuantity;
      }
      line.status = action.status;
      line.decisionReason = action.reason?.trim() || undefined;
      line.note = action.reason?.trim() || line.note;
      if (routeCheckpointIsResolved(route, checkpoint)) {
        route.currentCheckpointId = nextRouteCheckpoint(route)?.id;
      } else {
        route.currentCheckpointId = checkpoint.id;
      }
      const actionLabel = action.status === "completed" ? "შესრულდა" : action.status === "confirmed" ? "დადასტურდა" : "არ დადასტურდა";
      task.timeline.unshift(event(actor, "system", `${checkpoint.address} · ${line.name} · ${actionLabel}`, action.reason));
      return;
    }
    case "complete_route_checkpoint": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      const route = requireServiceRoute(task);
      if (task.locked || route.phase !== "repair" || route.status !== "in_progress") {
        throw new Error("ამ სისტემის დასრულება ახლა შეუძლებელია");
      }
      const checkpoint = route.checkpoints.find((candidate) => candidate.id === action.checkpointId);
      if (!checkpoint) throw new Error("სისტემა ვერ მოიძებნა");
      const evidence = task.evidence.filter(
        (item) => item.systemId === checkpoint.systemId && item.context === "after" && item.state === "uploaded",
      );
      if (!evidence.length) throw new Error("ჯერ გადაიღეთ სამუშაოს შემდეგი ვიდეო ან ფოტო");
      checkpoint.lines.forEach((line) => {
        line.status = "completed";
        line.completedQuantity = line.requestedQuantity;
        line.evidenceIds = evidence.map((item) => item.id);
        line.decisionReason = undefined;
      });
      route.currentCheckpointId = nextRouteCheckpoint(route)?.id;
      task.timeline.unshift(event(actor, "system", `${checkpoint.address} · ყველა სამუშაო შესრულდა`));
      return;
    }
    case "defer_route_line": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      const route = requireServiceRoute(task);
      if (task.locked || route.phase !== "repair" || route.status !== "in_progress") {
        throw new Error("ამ სამუშაო ხაზის გადადება ახლა შეუძლებელია");
      }
      const checkpoint = route.checkpoints.find((candidate) => candidate.id === action.checkpointId);
      const line = checkpoint?.lines.find((candidate) => candidate.id === action.lineId);
      if (!checkpoint || !line) throw new Error("სამუშაო ხაზი ვერ მოიძებნა");
      if (line.status === "completed") throw new Error("შესრულებული ხაზის გადასადებად ჯერ შეცვლა აირჩიეთ");
      line.status = "deferred";
      line.decisionReason = action.reason;
      line.note = action.note?.trim() || undefined;
      const hasPendingLine = checkpoint.lines.some((candidate) => candidate.status === "pending");
      const later = [...route.checkpoints]
        .sort((left, right) => left.order - right.order)
        .find((candidate) => candidate.order > checkpoint.order && !routeCheckpointIsResolved(route, candidate));
      route.currentCheckpointId = hasPendingLine ? checkpoint.id : later?.id ?? checkpoint.id;
      task.timeline.unshift(event(actor, "system", `${checkpoint.address} · ${line.name} შემდეგ გასვლაზე დარჩა`, `${action.reason}${action.note ? ` · ${action.note}` : ""}`));
      return;
    }
    case "reopen_route_line": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      const route = requireServiceRoute(task);
      if (task.locked || route.status !== "in_progress") {
        throw new Error("გაგზავნილ მარშრუტში გადაწყვეტილების შეცვლა შეუძლებელია");
      }
      const checkpoint = route.checkpoints.find((candidate) => candidate.id === action.checkpointId);
      const line = checkpoint?.lines.find((candidate) => candidate.id === action.lineId);
      if (!checkpoint || !line) throw new Error("სამუშაო ხაზი ვერ მოიძებნა");
      if (line.status === "pending") return;
      line.status = "pending";
      line.completedQuantity = 0;
      line.decisionReason = undefined;
      line.note = undefined;
      line.evidenceIds = [];
      route.currentCheckpointId = checkpoint.id;
      task.timeline.unshift(event(actor, "system", `${checkpoint.address} · ${line.name} გადაწყვეტილება გასასწორებლად გაიხსნა`));
      return;
    }
    case "defer_checkpoint": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      const route = requireServiceRoute(task);
      if (task.locked || route.phase !== "repair" || route.status !== "in_progress") {
        throw new Error("ამ სისტემის გადადება ახლა შეუძლებელია");
      }
      const checkpoint = route.checkpoints.find((candidate) => candidate.id === action.checkpointId);
      if (!checkpoint) throw new Error("სისტემა ვერ მოიძებნა");
      checkpoint.lines.forEach((line) => {
        if (line.status !== "completed") {
          line.status = "deferred";
          line.decisionReason = action.reason;
          line.note = action.note?.trim() || undefined;
        }
      });
      const later = [...route.checkpoints]
        .sort((left, right) => left.order - right.order)
        .find((candidate) => candidate.order > checkpoint.order && !routeCheckpointIsResolved(route, candidate));
      route.currentCheckpointId = later?.id ?? checkpoint.id;
      task.timeline.unshift(event(actor, "system", `${checkpoint.address} შემდეგ გასვლაზე გადაიდო`, `${action.reason}${action.note ? ` · ${action.note}` : ""}`));
      return;
    }
    case "pause_route": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      const route = requireServiceRoute(task);
      if (task.locked || route.status !== "in_progress") {
        throw new Error("აქტიური გასვლა ვერ მოიძებნა");
      }
      if (action.reason === "other" && !action.note?.trim()) {
        throw new Error("სხვა მიზეზის შემთხვევაში მოკლე განმარტება დაამატეთ");
      }
      const outing = [...route.outings].reverse().find((candidate) => !candidate.endedAt);
      if (!outing) throw new Error("აქტიური გასვლა ვერ მოიძებნა");
      outing.endedAt = now;
      outing.endedReason = action.reason;
      outing.note = action.note?.trim() || undefined;
      outing.resumeOn = action.resumeOn;
      route.status = "paused";
      route.currentCheckpointId = nextRouteCheckpoint(route)?.id;
      task.status = "paused";
      task.timeline.unshift(event(actor, "state", `დღევანდელი გასვლა დასრულდა · ${stopReasonLabel(action.reason)}`, action.note));
      return;
    }
    case "resume_route": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      const route = requireServiceRoute(task);
      if (task.locked || route.status !== "paused") {
        throw new Error("ეს მარშრუტი გასაგრძელებელი არ არის");
      }
      const next = nextRouteCheckpoint(route);
      if (!next) throw new Error("მარშრუტზე დარჩენილი სამუშაო არ არის");
      task.crew = "GT სერვისის გუნდი";
      task.claimedDevice = action.deviceId;
      task.claimedAt = now;
      route.status = "in_progress";
      route.currentCheckpointId = next.id;
      route.outings.push({
        id: randomUUID(),
        plannedFor: route.outings.at(-1)?.resumeOn,
        startedAt: now,
        completedLineCountAtStart: resolvedRouteLineCount(route),
      });
      task.status = route.phase === "repair" ? "repair_in_progress" : "in_progress";
      task.timeline.unshift(event(actor, "state", `გასვლა გაგრძელდა · ${next.address}`));
      return;
    }
    case "submit_route": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      const route = requireServiceRoute(task);
      if (task.locked || route.status !== "in_progress") {
        throw new Error("მარშრუტი აქტიური არ არის");
      }
      const unresolved = route.checkpoints.flatMap((checkpoint) =>
        checkpoint.lines.filter((line) =>
          route.phase === "verification"
            ? line.status !== "confirmed" && line.status !== "denied"
            : line.status !== "completed",
        ),
      );
      if (unresolved.length) throw new Error(`${unresolved.length} სამუშაო ხაზი ჯერ დასრულებული არ არის`);
      if (task.evidence.some((item) => item.state !== "uploaded")) {
        throw new Error("დაელოდეთ ყველა ვიდეოს ატვირთვას");
      }
      const outing = [...route.outings].reverse().find((candidate) => !candidate.endedAt);
      if (outing) outing.endedAt = now;
      route.status = "submitted";
      route.currentCheckpointId = undefined;
      task.status = route.phase === "repair" ? "acceptance_pending" : "submitted";
      task.submittedAt = now;
      task.locked = true;
      task.timeline.unshift(event(actor, "state", route.phase === "repair" ? "ქუჩის სამუშაო მიღებაზე გაიგზავნა" : "გადამოწმება Gio-სთან გაიგზავნა"));
      return;
    }
    case "complete_system": {
      requirePerspective(actor, ["service"]);
      requireVersion(task, action.expectedVersion);
      if (task.locked || task.kind !== "repair") throw new Error("სისტემის დასრულება შეუძლებელია");
      const system = task.systems.find((candidate) => candidate.id === action.systemId);
      if (!system) throw new Error("სისტემა ვერ მოიძებნა");
      const afterEvidence = task.evidence.some(
        (item) => item.systemId === system.id && item.context === "after" && item.state === "uploaded",
      );
      if (!afterEvidence) throw new Error("დასრულებამდე გადაიღეთ სამუშაოს შემდეგი მტკიცებულება");
      system.repairComplete = true;
      task.timeline.unshift(event(actor, "system", `${system.label} დასრულებულად მოინიშნა`));
    }
  }
}

export function taskForClient(task: WorkTask) {
  return task;
}
