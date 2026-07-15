"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock3,
  CloudOff,
  FileImage,
  FileVideo,
  History,
  MapPin,
  PackageCheck,
  PauseCircle,
  PlayCircle,
  RefreshCcw,
  Route,
  Send,
  ShieldCheck,
  TriangleAlert,
  UploadCloud,
  Video,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import { Brand } from "@/components/brand";
import {
  PERSPECTIVE_LABELS,
  type CatalogItem,
  type Perspective,
  type RouteStopReason,
  type ServiceRoute,
  type ServiceRouteCheckpoint,
  type ServiceRouteLine,
  type UserAccount,
  type WorkTask,
} from "@/lib/app-types";
import { OfflineActionQueue, type JsonObject } from "@/lib/client/offline-queue";

type ActionBody = JsonObject & { type: string };
type QueuedMutation = JsonObject & { taskId: string; body: ActionBody };
type Toast = { tone: "success" | "error" | "offline"; message: string };
type RouteTab = "route" | "parts" | "evidence" | "history";
type Sheet = "schedule" | "pause" | "defer" | "deny" | null;

const EMPTY_QUEUE: readonly never[] = Object.freeze([]);
const EMPTY_SUBSCRIBE = () => () => undefined;

const PAUSE_REASONS: Array<{ id: RouteStopReason; label: string }> = [
  { id: "weather", label: "წვიმა / ცუდი ამინდი" },
  { id: "workday_end", label: "სამუშაო დრო დასრულდა" },
  { id: "safety", label: "უსაფრთხოების საკითხი" },
  { id: "vehicle_tools", label: "მანქანა ან ხელსაწყო" },
  { id: "materials", label: "მასალა ამოიწურა" },
  { id: "wrong_materials", label: "მასალა აკლია ან არასწორია" },
  { id: "access", label: "ადგილზე წვდომა ვერ მოხერხდა" },
  { id: "tbilservice_instruction", label: "თბილსერვისის მითითება" },
  { id: "time_daylight", label: "დრო / დღის სინათლე დასრულდა" },
  { id: "emergency", label: "გადაუდებელი შემთხვევა" },
  { id: "other", label: "სხვა მიზეზი" },
];

const DEFER_REASONS = [
  "ადგილზე წვდომა ვერ მოხერხდა",
  "სისტემა სავსეა / გამოყენებაშია",
  "დაზიანება მოთხოვნას არ ემთხვევა",
  "საჭირო ნაწილი არ გვქონდა",
  "დამატებითი სამუშაოა საჭირო",
  "უსაფრთხოების მიზეზი",
  "სხვა",
] as const;

const DENY_REASONS = [
  "სისტემა გამართულია",
  "სხვა ნაწილი არის დაზიანებული",
  "მოთხოვნა დუბლირებულია",
  "ადგილზე ვერ შემოწმდა",
  "სხვა მიზეზი",
] as const;

export function ServiceRouteWorkspace({
  user,
  perspective,
  initialTask,
  catalog: _catalog,
}: {
  user: UserAccount;
  perspective: Perspective;
  initialTask: WorkTask;
  catalog: CatalogItem[];
}) {
  const [task, setTask] = useState(initialTask);
  const [tab, setTab] = useState<RouteTab>("route");
  const [selectedId, setSelectedId] = useState(initialTask.serviceRoute?.currentCheckpointId ?? initialTask.serviceRoute?.checkpoints[0]?.id);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [sheetCheckpointId, setSheetCheckpointId] = useState<string>();
  const [sheetLineId, setSheetLineId] = useState<string>();
  const [scheduledFor, setScheduledFor] = useState(todayInput(0));
  const [pauseReason, setPauseReason] = useState<RouteStopReason>("weather");
  const [pauseNote, setPauseNote] = useState("");
  const [resumeOn, setResumeOn] = useState("");
  const [exceptionReason, setExceptionReason] = useState("");
  const [exceptionNote, setExceptionNote] = useState("");
  const [breakMode, setBreakMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast>();
  const queueRef = useRef<OfflineActionQueue<QueuedMutation> | null>(null);
  const [queue, setQueue] = useState<OfflineActionQueue<QueuedMutation> | null>(null);

  const route = task.serviceRoute as ServiceRoute;
  if (!route) throw new Error("Service route is missing from the task.");

  useEffect(() => {
    const instance = new OfflineActionQueue<QueuedMutation>({ storage: window.localStorage });
    queueRef.current = instance;
    setQueue(instance);
  }, []);

  const queuedActions = useSyncExternalStore(
    queue ? queue.subscribe : EMPTY_SUBSCRIBE,
    queue ? queue.getSnapshot : () => EMPTY_QUEUE,
    () => EMPTY_QUEUE,
  );

  const replay = useCallback(async () => {
    const current = queueRef.current;
    if (!current || !navigator.onLine || current.size === 0) return;
    const summary = await current.replay(async (queued) => {
      const updated = await postAction(queued.taskId, queued.body);
      if (queued.taskId === task.id) setTask(updated);
    });
    if (summary.failedId) setToast({ tone: "error", message: "ერთი შენახული ნაბიჯი ვერ დასინქრონდა. მონაცემები მოწყობილობაზე დარჩა." });
    else if (summary.succeededIds.length) setToast({ tone: "success", message: `${summary.succeededIds.length} ოფლაინ ნაბიჯი დასინქრონდა.` });
  }, [task.id]);

  useEffect(() => {
    window.addEventListener("online", replay);
    if (navigator.onLine) void replay();
    return () => window.removeEventListener("online", replay);
  }, [replay]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(undefined), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (route.currentCheckpointId) setSelectedId(route.currentCheckpointId);
  }, [route.currentCheckpointId]);

  const canEdit = user.perspective === "service" && perspective === "service" && !task.locked;
  const selected = route.checkpoints.find((checkpoint) => checkpoint.id === selectedId) ?? route.checkpoints[0];
  const totals = routeTotals(route);

  async function action(body: ActionBody, optimistic?: (current: WorkTask) => WorkTask) {
    setBusy(true);
    try {
      if (!navigator.onLine) throw new TypeError("offline");
      const updated = await postAction(task.id, body);
      setTask(updated);
      setToast({ tone: "success", message: "ცვლილება შენახულია" });
      return updated;
    } catch (error) {
      const isNetwork = error instanceof TypeError || !navigator.onLine;
      if (isNetwork && optimistic && queueRef.current) {
        queueRef.current.enqueue({ taskId: task.id, body });
        const updated = optimistic(task);
        setTask(updated);
        setToast({ tone: "offline", message: "ნაბიჯი მოწყობილობაზე შეინახა და კავშირის დაბრუნებისას გაიგზავნება." });
        return updated;
      }
      setToast({ tone: "error", message: error instanceof Error ? error.message : "ცვლილება ვერ შეინახა" });
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function scheduleRoute() {
    const updated = await action(
      { type: "schedule_route", scheduledFor, expectedVersion: task.version },
      (current) => updateRoute(current, (next) => {
        next.status = "scheduled";
        next.scheduledFor = scheduledFor;
      }, "scheduled"),
    );
    if (updated) setSheet(null);
  }

  async function startRoute() {
    const updated = await action(
      { type: "start_route", deviceId: getDeviceId(), expectedVersion: task.version },
      (current) => updateRoute(current, (next) => {
        next.status = "in_progress";
        next.currentCheckpointId = nextUnresolvedCheckpoint(next)?.id;
        next.outings.push({ id: `offline-${Date.now()}`, plannedFor: next.scheduledFor, startedAt: new Date().toISOString(), completedLineCountAtStart: routeTotals(next).resolvedLines });
      }, route.phase === "repair" ? "repair_in_progress" : "in_progress"),
    );
    if (updated?.serviceRoute?.currentCheckpointId) setSelectedId(updated.serviceRoute.currentCheckpointId);
  }

  async function resumeRoute() {
    const updated = await action(
      { type: "resume_route", deviceId: getDeviceId(), expectedVersion: task.version },
      (current) => updateRoute(current, (next) => {
        next.status = "in_progress";
        next.currentCheckpointId = nextUnresolvedCheckpoint(next)?.id;
        next.outings.push({ id: `offline-${Date.now()}`, startedAt: new Date().toISOString(), completedLineCountAtStart: routeTotals(next).resolvedLines });
      }, route.phase === "repair" ? "repair_in_progress" : "in_progress"),
    );
    if (updated?.serviceRoute?.currentCheckpointId) setSelectedId(updated.serviceRoute.currentCheckpointId);
  }

  async function completeCheckpoint(checkpoint: ServiceRouteCheckpoint) {
    const updated = await action(
      { type: "complete_route_checkpoint", checkpointId: checkpoint.id, expectedVersion: task.version },
      (current) => updateRoute(current, (next) => {
        const target = next.checkpoints.find((candidate) => candidate.id === checkpoint.id);
        target?.lines.forEach((line) => {
          line.status = "completed";
          line.completedQuantity = line.requestedQuantity;
        });
        next.currentCheckpointId = nextUnresolvedCheckpoint(next)?.id;
      }),
    );
    if (updated?.serviceRoute?.currentCheckpointId) setSelectedId(updated.serviceRoute.currentCheckpointId);
  }

  async function completeLine(checkpoint: ServiceRouteCheckpoint, line: ServiceRouteLine) {
    const updated = await action(
      { type: "update_route_line", checkpointId: checkpoint.id, lineId: line.id, status: "completed", expectedVersion: task.version },
      (current) => updateRoute(current, (next) => {
        const target = next.checkpoints.find((candidate) => candidate.id === checkpoint.id)?.lines.find((candidate) => candidate.id === line.id);
        if (target) {
          target.status = "completed";
          target.completedQuantity = target.requestedQuantity;
        }
        next.currentCheckpointId = isCheckpointResolved(next, next.checkpoints.find((candidate) => candidate.id === checkpoint.id) as ServiceRouteCheckpoint)
          ? nextUnresolvedCheckpoint(next)?.id
          : checkpoint.id;
      }),
    );
    if (updated?.serviceRoute?.currentCheckpointId && checkpointResolved(updated.serviceRoute, checkpoint.id)) {
      setSelectedId(updated.serviceRoute.currentCheckpointId);
    }
  }

  async function reopenLine(checkpoint: ServiceRouteCheckpoint, line: ServiceRouteLine) {
    await action(
      { type: "reopen_route_line", checkpointId: checkpoint.id, lineId: line.id, expectedVersion: task.version },
      (current) => updateRoute(current, (next) => {
        const target = next.checkpoints.find((candidate) => candidate.id === checkpoint.id)?.lines.find((candidate) => candidate.id === line.id);
        if (target) {
          target.status = "pending";
          target.completedQuantity = 0;
          target.decisionReason = undefined;
          target.note = undefined;
          target.evidenceIds = [];
        }
        next.currentCheckpointId = checkpoint.id;
      }),
    );
    setSelectedId(checkpoint.id);
  }

  async function decideVerification(checkpoint: ServiceRouteCheckpoint, line: ServiceRouteLine, status: "confirmed" | "denied", reason?: string) {
    const updated = await action(
      { type: "update_route_line", checkpointId: checkpoint.id, lineId: line.id, status, ...(reason ? { reason } : {}), expectedVersion: task.version },
      (current) => updateRoute(current, (next) => {
        const target = next.checkpoints.find((candidate) => candidate.id === checkpoint.id)?.lines.find((candidate) => candidate.id === line.id);
        if (target) {
          target.status = status;
          target.decisionReason = reason;
        }
        next.currentCheckpointId = nextUnresolvedCheckpoint(next)?.id;
      }),
    );
    if (updated && status === "denied") closeSheet();
    if (updated?.serviceRoute?.currentCheckpointId && checkpointResolved(updated.serviceRoute, checkpoint.id)) {
      setSelectedId(updated.serviceRoute.currentCheckpointId);
    }
  }

  async function deferCheckpoint() {
    if (!sheetCheckpointId || !exceptionReason) return;
    const body: ActionBody = sheetLineId
      ? { type: "defer_route_line", checkpointId: sheetCheckpointId, lineId: sheetLineId, reason: exceptionReason, ...(exceptionNote ? { note: exceptionNote } : {}), expectedVersion: task.version }
      : { type: "defer_checkpoint", checkpointId: sheetCheckpointId, reason: exceptionReason, ...(exceptionNote ? { note: exceptionNote } : {}), expectedVersion: task.version };
    const updated = await action(
      body,
      (current) => updateRoute(current, (next) => {
        const target = next.checkpoints.find((candidate) => candidate.id === sheetCheckpointId);
        target?.lines.forEach((line) => {
          if (line.status !== "completed" && (!sheetLineId || line.id === sheetLineId)) {
            line.status = "deferred";
            line.decisionReason = exceptionReason;
            line.note = exceptionNote;
          }
        });
        const hasPendingLine = target?.lines.some((line) => line.status === "pending");
        const later = next.checkpoints.find((candidate) => candidate.order > (target?.order ?? 0) && !isCheckpointResolved(next, candidate));
        next.currentCheckpointId = hasPendingLine ? target?.id : later?.id ?? target?.id;
      }),
    );
    if (updated) {
      closeSheet();
      if (updated.serviceRoute?.currentCheckpointId) setSelectedId(updated.serviceRoute.currentCheckpointId);
    }
  }

  async function pauseRoute() {
    const updated = await action(
      { type: "pause_route", reason: pauseReason, ...(pauseNote ? { note: pauseNote } : {}), ...(resumeOn ? { resumeOn } : {}), expectedVersion: task.version },
      (current) => updateRoute(current, (next) => {
        next.status = "paused";
        next.currentCheckpointId = nextUnresolvedCheckpoint(next)?.id;
        const outing = [...next.outings].reverse().find((candidate) => !candidate.endedAt);
        if (outing) {
          outing.endedAt = new Date().toISOString();
          outing.endedReason = pauseReason;
          outing.note = pauseNote || undefined;
          outing.resumeOn = resumeOn || undefined;
        }
      }, "paused"),
    );
    if (updated) closeSheet();
  }

  async function submitRoute() {
    if (!window.confirm(route.phase === "repair" ? "დასრულებული ქუჩის სამუშაო გავაგზავნოთ თბილსერვისის ინსპექციასთან მისაღებად?" : "გადამოწმებული მოთხოვნები გავაგზავნოთ Gio-სთან?")) return;
    await action(
      { type: "submit_route", expectedVersion: task.version },
      (current) => updateRoute(current, (next) => {
        next.status = "submitted";
        next.currentCheckpointId = undefined;
      }, route.phase === "repair" ? "acceptance_pending" : "submitted", true),
    );
  }

  function openDefer(checkpointId: string, lineId?: string) {
    setSheetCheckpointId(checkpointId);
    setSheetLineId(lineId);
    setExceptionReason("");
    setExceptionNote("");
    setSheet("defer");
  }

  function openDeny(checkpointId: string, lineId: string) {
    setSheetCheckpointId(checkpointId);
    setSheetLineId(lineId);
    setExceptionReason("");
    setExceptionNote("");
    setSheet("deny");
  }

  function closeSheet() {
    setSheet(null);
    setSheetCheckpointId(undefined);
    setSheetLineId(undefined);
    setExceptionReason("");
    setExceptionNote("");
  }

  const tabs: Array<{ id: RouteTab; label: string; icon: typeof Route; count?: number }> = [
    { id: "route", label: "მარშრუტი", icon: Route, count: totals.resolvedCheckpoints },
    { id: "parts", label: route.phase === "repair" ? "ნაწილები" : "მოთხოვნები", icon: PackageCheck, count: route.phase === "repair" ? route.parts.length : requestGroups(route).length },
    { id: "evidence", label: "ვიდეოები", icon: Camera, count: task.evidence.length },
    { id: "history", label: "ისტორია", icon: History, count: task.timeline.length + route.outings.length },
  ];

  return (
    <div className="task-page service-route-page">
      <header className="task-topbar">
        <Link className="task-back" href={perspective === "admin" ? "/app" : `/app?view=${perspective}`} aria-label="სამუშაოებზე დაბრუნება"><ArrowLeft size={21} /><span>სამუშაოები</span></Link>
        <Brand compact />
        <div className="task-sync-state">
          {queuedActions.length ? <><CloudOff size={16} /><span>გასაგზავნია: {queuedActions.length}</span></> : <><span className="status-orb status-orb--ok" /><span>შენახულია</span></>}
        </div>
      </header>

      <main className="service-route-layout">
        <header className="service-route-hero">
          <div className="service-route-hero-copy">
            <div className="service-route-badges">
              <span className={`task-type task-type--${route.phase === "repair" ? "repair" : "inspection"}`}>{route.phase === "repair" ? <Wrench size={15} /> : <ShieldCheck size={15} />}{route.phase === "repair" ? "რემონტის პაკეტი" : "GT გადამოწმება"}</span>
              <span className={`route-status route-status--${route.status}`}>{routeStatusLabel(route)}</span>
            </div>
            <span className="eyebrow">{route.workOrderReference} · {route.sourceReference}</span>
            <h1>{route.street}</h1>
            <p>{route.title}</p>
          </div>
          <div className="service-route-score"><strong>{totals.resolvedLines}/{totals.totalLines}</strong><span>{route.phase === "repair" ? "სამუშაო" : "გადაწყვეტილება"}</span><small>{totals.resolvedCheckpoints}/{totals.totalCheckpoints} სისტემა</small></div>
        </header>

        {user.perspective === "admin" && perspective === "service" ? <div className="read-only-callout"><ShieldCheck size={19} /><span>Gio-ს სანახავი რეჟიმი — საველე ღილაკები მხოლოდ GT Service-ის ანგარიშით მუშაობს.</span></div> : null}

        <nav className="service-route-tabs" aria-label="სამუშაოს განყოფილებები">
          {tabs.map(({ id, label, icon: Icon, count }) => <button key={id} className={tab === id ? "is-active" : ""} onClick={() => setTab(id)}><Icon size={19} /><span>{label}</span>{count !== undefined ? <small>{count}</small> : null}</button>)}
        </nav>

        {tab === "route" ? (
          <section className="service-route-content">
            <RouteCommandCard
              route={route}
              totals={totals}
              canEdit={canEdit}
              busy={busy}
              breakMode={breakMode}
              onBreak={() => setBreakMode(true)}
              onContinue={() => setBreakMode(false)}
              onSchedule={() => { setScheduledFor(route.scheduledFor || todayInput(0)); setSheet("schedule"); }}
              onStart={() => void startRoute()}
              onResume={() => void resumeRoute()}
              onPause={() => setSheet("pause")}
              onSubmit={() => void submitRoute()}
            />
            <RouteProgress route={route} totals={totals} />
            <div className="service-route-split">
              <CheckpointRail route={route} selectedId={selected?.id} onSelect={setSelectedId} />
              {selected ? (
                <CheckpointWorkspace
                  task={task}
                  route={route}
                  checkpoint={selected}
                  canEdit={canEdit && route.status === "in_progress" && !breakMode}
                  busy={busy}
                  onTask={setTask}
                  onToast={setToast}
                  onConfirm={(line) => void decideVerification(selected, line, "confirmed")}
                  onDeny={(line) => openDeny(selected.id, line.id)}
                  onCompleteLine={(line) => void completeLine(selected, line)}
                  onReopenLine={(line) => void reopenLine(selected, line)}
                  onCompleteAll={() => void completeCheckpoint(selected)}
                  onDefer={() => openDefer(selected.id)}
                  onDeferLine={(line) => openDefer(selected.id, line.id)}
                  onNext={() => {
                    const next = nextUnresolvedCheckpoint(route, selected.order);
                    if (next) setSelectedId(next.id);
                  }}
                />
              ) : null}
            </div>
          </section>
        ) : null}

        {tab === "parts" ? <PartsPanel route={route} /> : null}
        {tab === "evidence" ? <RouteEvidencePanel task={task} route={route} /> : null}
        {tab === "history" ? <RouteHistoryPanel task={task} route={route} /> : null}
      </main>

      {sheet === "schedule" ? (
        <ModalSheet title="როდის გავიდეთ?" subtitle="ერთი ფიქსირებული GT Service გუნდი ავტომატურად მიებმება გასვლას." onClose={closeSheet}>
          <div className="date-preset-grid"><button className={scheduledFor === todayInput(0) ? "is-active" : ""} onClick={() => setScheduledFor(todayInput(0))}>დღეს</button><button className={scheduledFor === todayInput(1) ? "is-active" : ""} onClick={() => setScheduledFor(todayInput(1))}>ხვალ</button></div>
          <label className="route-field"><span>სხვა თარიღი</span><input type="date" value={scheduledFor} onChange={(event) => setScheduledFor(event.target.value)} /></label>
          <button className="button button--primary button--large route-sheet-primary" disabled={busy || !scheduledFor} onClick={() => void scheduleRoute()}><CalendarDays size={19} /> გასვლის დაგეგმვა</button>
        </ModalSheet>
      ) : null}

      {sheet === "pause" ? (
        <ModalSheet title="დღეს აქ ვჩერდებით" subtitle="უკვე შესრულებული სამუშაო შენახულია. დარჩენილი ნაწილი გაგრძელდება შემდეგ გასვლაზე — მიზეზი გუნდის შეფასება არ არის." onClose={closeSheet}>
          <div className="reason-grid">{PAUSE_REASONS.map((reason) => <button key={reason.id} className={pauseReason === reason.id ? "is-active" : ""} onClick={() => setPauseReason(reason.id)}>{reason.label}</button>)}</div>
          <label className="route-field"><span>შენიშვნა {pauseReason === "other" ? "(აუცილებელია)" : "(არასავალდებულო)"}</span><textarea value={pauseNote} onChange={(event) => setPauseNote(event.target.value)} placeholder="რაც შემდეგ გასვლას დაეხმარება" /></label>
          <label className="route-field"><span>გაგრძელების თარიღი, თუ უკვე იცით</span><input type="date" value={resumeOn} onChange={(event) => setResumeOn(event.target.value)} /></label>
          <button className="button button--primary button--large route-sheet-primary" disabled={busy || (pauseReason === "other" && !pauseNote.trim())} onClick={() => void pauseRoute()}><PauseCircle size={19} /> შენახვა და დღეს დასრულება</button>
        </ModalSheet>
      ) : null}

      {sheet === "defer" ? (
        <ModalSheet title={sheetLineId ? "ეს სამუშაო ვერ შესრულდა" : "ამ სისტემაზე ვერ შესრულდა"} subtitle={sheetLineId ? "სხვა სამუშაოები შეგიძლიათ ახლავე გააგრძელოთ; მხოლოდ ეს ხაზი დარჩება შემდეგ გასვლაში." : "ეს ქუჩის დანარჩენ მარშრუტს არ აჩერებს. სისტემა შემდეგ გასვლაში დარჩება."} onClose={closeSheet}>
          <div className="reason-grid">{DEFER_REASONS.map((reason) => <button key={reason} className={exceptionReason === reason ? "is-active" : ""} onClick={() => setExceptionReason(reason)}>{reason}</button>)}</div>
          <label className="route-field"><span>შენიშვნა {exceptionReason === "სხვა" ? "(აუცილებელია)" : "(არასავალდებულო)"}</span><textarea value={exceptionNote} onChange={(event) => setExceptionNote(event.target.value)} /></label>
          <button className="button button--primary button--large route-sheet-primary" disabled={busy || !exceptionReason || (exceptionReason === "სხვა" && !exceptionNote.trim())} onClick={() => void deferCheckpoint()}>შენახვა და შემდეგ სისტემაზე გადასვლა <ArrowRight size={19} /></button>
        </ModalSheet>
      ) : null}

      {sheet === "deny" ? (
        <ModalSheet title="რატომ არ დასტურდება?" subtitle="ინსპექციის საწყისი მოთხოვნა ისტორიაში უცვლელად დარჩება; თქვენი გადაწყვეტილება ცალკე დაემატება." onClose={closeSheet}>
          <div className="reason-grid">{DENY_REASONS.map((reason) => <button key={reason} className={exceptionReason === reason ? "is-active" : ""} onClick={() => setExceptionReason(reason)}>{reason}</button>)}</div>
          <label className="route-field"><span>დამატებითი შენიშვნა</span><textarea value={exceptionNote} onChange={(event) => setExceptionNote(event.target.value)} /></label>
          <button className="button button--primary button--large route-sheet-primary" disabled={busy || !exceptionReason || !sheetCheckpointId || !sheetLineId} onClick={() => {
            const checkpoint = route.checkpoints.find((candidate) => candidate.id === sheetCheckpointId);
            const line = checkpoint?.lines.find((candidate) => candidate.id === sheetLineId);
            if (checkpoint && line) void decideVerification(checkpoint, line, "denied", `${exceptionReason}${exceptionNote ? ` · ${exceptionNote}` : ""}`);
          }}><XCircle size={19} /> გადაწყვეტილების შენახვა</button>
        </ModalSheet>
      ) : null}

      {toast ? <div className={`toast toast--${toast.tone}`}>{toast.tone === "success" ? <CheckCircle2 size={19} /> : toast.tone === "offline" ? <CloudOff size={19} /> : <TriangleAlert size={19} />}<span>{toast.message}</span><button onClick={() => setToast(undefined)}><X size={17} /></button></div> : null}
    </div>
  );
}

function RouteCommandCard({ route, totals, canEdit, busy, breakMode, onBreak, onContinue, onSchedule, onStart, onResume, onPause, onSubmit }: {
  route: ServiceRoute;
  totals: ReturnType<typeof routeTotals>;
  canEdit: boolean;
  busy: boolean;
  breakMode: boolean;
  onBreak: () => void;
  onContinue: () => void;
  onSchedule: () => void;
  onStart: () => void;
  onResume: () => void;
  onPause: () => void;
  onSubmit: () => void;
}) {
  const dispatchReady = routeMaterialsReady(route);
  if (breakMode) return <div className="route-command route-command--break"><span className="route-command-icon"><PauseCircle size={25} /></span><div><span className="eyebrow">მოკლე შესვენება</span><h2>ყველაფერი შენახულია</h2><p>როცა მზად იქნებით, ზუსტად ამ სისტემიდან გააგრძელეთ.</p></div><button className="button button--primary" onClick={onContinue}><PlayCircle size={18} /> სამუშაოს გაგრძელება</button></div>;
  if (route.status === "ready") return <div className="route-command"><span className="route-command-icon route-command-icon--ready">{dispatchReady ? <PackageCheck size={25} /> : <Clock3 size={25} />}</span><div><span className="eyebrow">{route.phase === "repair" ? dispatchReady ? "ნაწილები და შეკვეთა მზადაა" : "ნაწილების მიღებას ველოდებით" : "ინსპექციის მასალა მიღებულია"}</span><h2>{route.phase === "repair" ? dispatchReady ? "მარშრუტი მზადაა" : "გასვლა ჯერ ვერ დაიგეგმება" : "გადამოწმების მარშრუტი მზადაა"}</h2><p>{dispatchReady ? `დაწყება: ${route.checkpoints[0]?.address} · ${totals.totalCheckpoints} სისტემა` : "მარაგი უნდა გამოიყოს და შესყიდული ნაწილები GT Service-მა უნდა მიიღოს."}</p></div>{canEdit ? <button className="button button--primary" disabled={busy || !dispatchReady} onClick={onSchedule}><CalendarDays size={18} /> გასვლის დაგეგმვა</button> : null}</div>;
  if (route.status === "scheduled") return <div className="route-command route-command--scheduled"><span className="route-command-icon"><CalendarDays size={25} /></span><div><span className="eyebrow">დაგეგმილი გასვლა</span><h2>{route.scheduledFor ? formatDate(route.scheduledFor) : "თარიღი არჩეულია"}</h2><p>GT Service-ის გუნდი · პირველი გაჩერება {route.checkpoints[0]?.address}</p></div>{canEdit ? <div className="route-command-actions"><button className="button button--secondary" disabled={busy} onClick={onSchedule}>შეცვლა</button><button className="button button--primary" disabled={busy} onClick={onStart}><PlayCircle size={18} /> გასვლის დაწყება</button></div> : null}</div>;
  if (route.status === "paused") {
    const last = route.outings.at(-1);
    return <div className="route-command route-command--paused"><span className="route-command-icon"><PauseCircle size={25} /></span><div><span className="eyebrow">გასაგრძელებელი სამუშაო</span><h2>{last?.endedReason ? stopReasonText(last.endedReason) : "გასვლა დასრულებულია"}</h2><p>შესრულებული ნაწილი შენახულია · გაგრძელება {nextUnresolvedCheckpoint(route)?.address || "შემდეგი სისტემიდან"}</p></div>{canEdit ? <div className="route-command-actions"><button className="button button--secondary" onClick={onSchedule}>სხვა დღე</button><button className="button button--primary" disabled={busy} onClick={onResume}><RefreshCcw size={18} /> გასვლის გაგრძელება</button></div> : null}</div>;
  }
  if (route.status === "submitted") return <div className="route-command route-command--done"><span className="route-command-icon"><CheckCircle2 size={25} /></span><div><span className="eyebrow">მარშრუტი დახურულია</span><h2>{route.phase === "repair" ? "მიღებაზე გაგზავნილია" : "Gio-სთან გაგზავნილია"}</h2><p>{totals.resolvedLines} სამუშაო ხაზი · სრული ვიდეო და გადაწყვეტილების ისტორია შენახულია.</p></div></div>;
  const complete = totals.resolvedLines === totals.totalLines;
  return <div className="route-command route-command--active"><span className="route-command-icon"><Route size={25} /></span><div><span className="eyebrow">გასვლა მიმდინარეობს</span><h2>{complete ? "მარშრუტი დასრულებულია" : `${totals.resolvedLines}/${totals.totalLines} სამუშაო შესრულდა`}</h2><p>{complete ? "ყველა ვიდეო და მონიშვნა მზადაა გასაგზავნად." : `შემდეგი: ${nextUnresolvedCheckpoint(route)?.address || "მარშრუტის შეჯამება"}`}</p></div>{canEdit ? complete ? <button className="button button--primary" disabled={busy} onClick={onSubmit}><Send size={18} /> {route.phase === "repair" ? "მიღებაზე გაგზავნა" : "Gio-სთან გაგზავნა"}</button> : <div className="route-command-actions"><button className="button button--secondary" onClick={onBreak}>შესვენება</button><button className="button button--light-danger" onClick={onPause}>დღეს აქ გავჩერდეთ</button></div> : null}</div>;
}

function RouteProgress({ route, totals }: { route: ServiceRoute; totals: ReturnType<typeof routeTotals> }) {
  const percent = totals.totalLines ? Math.round((totals.resolvedLines / totals.totalLines) * 100) : 0;
  return <section className="route-progress-card"><div className="route-progress-head"><div><span className="eyebrow">ქუჩის პროგრესი</span><strong>სისტემები {totals.resolvedCheckpoints}/{totals.totalCheckpoints} · სამუშაოები {totals.resolvedLines}/{totals.totalLines}</strong></div><span>{percent}%</span></div><div className="route-progress-track"><i style={{ width: `${Math.max(2, percent)}%` }} /></div>{route.phase === "repair" ? <p>ერთ სისტემაზე ყველა მოთხოვნილი ნაწილი უნდა შესრულდეს ან შემდეგ გასვლაში დარჩეს.</p> : <p>ინსპექციის საწყისი მოთხოვნა არ იშლება — GT Service-ის პასუხი ცალკე ინახება.</p>}</section>;
}

function CheckpointRail({ route, selectedId, onSelect }: { route: ServiceRoute; selectedId?: string; onSelect: (id: string) => void }) {
  return <aside className="checkpoint-rail"><header><span className="eyebrow">ქუჩის რიგითობა</span><h2>{route.checkpoints.length} გაჩერება</h2></header><div className="checkpoint-list">{[...route.checkpoints].sort((a, b) => a.order - b.order).map((checkpoint) => {
    const state = checkpointState(route, checkpoint);
    return <button key={checkpoint.id} className={`checkpoint-link checkpoint-link--${state}${selectedId === checkpoint.id ? " is-active" : ""}`} onClick={() => onSelect(checkpoint.id)}><span className="checkpoint-index">{state === "done" ? <Check size={16} /> : checkpoint.order}</span><div><strong>{checkpoint.address}</strong><p>სისტემა №{checkpoint.systemNumber} · {checkpoint.lines.length} სამუშაო</p><small>{checkpointStateLabel(route, checkpoint)}</small></div><ChevronRight size={18} /></button>;
  })}</div></aside>;
}

function CheckpointWorkspace({ task, route, checkpoint, canEdit, busy, onTask, onToast, onConfirm, onDeny, onCompleteLine, onReopenLine, onCompleteAll, onDefer, onDeferLine, onNext }: {
  task: WorkTask;
  route: ServiceRoute;
  checkpoint: ServiceRouteCheckpoint;
  canEdit: boolean;
  busy: boolean;
  onTask: (task: WorkTask) => void;
  onToast: (toast: Toast) => void;
  onConfirm: (line: ServiceRouteLine) => void;
  onDeny: (line: ServiceRouteLine) => void;
  onCompleteLine: (line: ServiceRouteLine) => void;
  onReopenLine: (line: ServiceRouteLine) => void;
  onCompleteAll: () => void;
  onDefer: () => void;
  onDeferLine: (line: ServiceRouteLine) => void;
  onNext: () => void;
}) {
  const evidence = task.evidence.filter((item) => item.systemId === checkpoint.systemId && item.context === "after" && item.state === "uploaded");
  const resolved = isCheckpointResolved(route, checkpoint);
  const next = nextUnresolvedCheckpoint(route, checkpoint.order);
  return <article className="checkpoint-workspace">
    <header className="checkpoint-workspace-head"><div><span className="eyebrow">სისტემა {checkpoint.order} / {route.checkpoints.length}</span><h2>{checkpoint.address}</h2><p><MapPin size={15} /> სისტემა №{checkpoint.systemNumber} · {checkpoint.positionHint}</p></div><span className={`checkpoint-state checkpoint-state--${checkpointState(route, checkpoint)}`}>{checkpointStateLabel(route, checkpoint)}</span></header>
    {next ? <div className="next-stop-line"><ArrowRight size={16} /><span>შემდეგი: {next.address}</span></div> : null}
    <section className="source-evidence"><span className="source-evidence-icon"><Video size={22} /></span><div><span className="eyebrow">საწყისი მასალა</span><strong>{checkpoint.lines[0]?.sourceEvidenceLabel}</strong><p>{route.phase === "repair" ? "ინსპექციისა და GT გადამოწმების ჩანაწერი" : "თბილსერვისის ინსპექციის უცვლელი ჩანაწერი"} · დემო ფაილი ჯერ არ არის მიბმული</p></div><span className="source-evidence-demo">დემო</span></section>
    <section className="checkpoint-lines"><div className="checkpoint-section-title"><div><span className="eyebrow">{route.phase === "repair" ? "შესასრულებელი სამუშაოები" : "ინსპექციის მოთხოვნა"}</span><h3>{checkpoint.lines.length} ხაზი</h3></div>{resolved ? <span className="resolved-pill"><CheckCircle2 size={15} /> მზადაა</span> : null}</div>{checkpoint.lines.map((line) => <RouteLineCard key={line.id} route={route} line={line} canEdit={canEdit} busy={busy} hasEvidence={evidence.length > 0} onConfirm={() => onConfirm(line)} onDeny={() => onDeny(line)} onComplete={() => onCompleteLine(line)} onDefer={() => onDeferLine(line)} onReopen={() => onReopenLine(line)} />)}</section>
    {route.phase === "repair" && canEdit && !resolved ? <section className="checkpoint-capture"><div><span className="eyebrow">სამუშაოს შემდეგ</span><h3>{evidence.length ? "ვიდეო მიბმულია" : "ერთი ვიდეო საკმარისია"}</h3><p>კადრი ავტომატურად მიებმება ამ სისტემის ყველა სამუშაო ხაზს.</p></div><RouteEvidenceUpload task={task} checkpoint={checkpoint} onTask={onTask} onToast={onToast} /></section> : null}
    {route.phase === "repair" && canEdit ? <footer className="checkpoint-actions">{resolved ? <button className="button button--primary button--large" disabled={!next} onClick={onNext}>{next ? <>შემდეგი სისტემა <ArrowRight size={19} /></> : <><CheckCircle2 size={19} /> მარშრუტის შეჯამება</>}</button> : <><button className="button button--secondary" disabled={busy} onClick={onDefer}>ამ სისტემაზე ვერ შესრულდა</button><button className="button button--primary button--large" disabled={busy || evidence.length === 0} title={evidence.length ? undefined : "ჯერ გადაიღეთ სამუშაოს შემდეგი ვიდეო"} onClick={onCompleteAll}><CheckCircle2 size={19} /> ყველა შესრულდა</button></>}</footer> : null}
  </article>;
}

function RouteLineCard({ route, line, canEdit, busy, hasEvidence, onConfirm, onDeny, onComplete, onDefer, onReopen }: { route: ServiceRoute; line: ServiceRouteLine; canEdit: boolean; busy: boolean; hasEvidence: boolean; onConfirm: () => void; onDeny: () => void; onComplete: () => void; onDefer: () => void; onReopen: () => void }) {
  const resolved = route.phase === "repair" ? line.status === "completed" : line.status === "confirmed" || line.status === "denied";
  const repairPending = route.phase === "repair" && line.status !== "completed";
  return <article className={`route-line route-line--${line.status}`}><div className="route-line-icon">{resolved ? line.status === "denied" ? <XCircle size={19} /> : <Check size={19} /> : <Circle size={18} />}</div><div className="route-line-copy"><strong>{line.name}</strong><p>{line.requestedQuantity} {line.unit}{line.status === "deferred" && line.decisionReason ? ` · ${line.decisionReason}` : ""}</p>{line.decisionReason && line.status === "denied" ? <small>{line.decisionReason}</small> : null}</div>{route.phase === "verification" && canEdit && !resolved ? <div className="verification-actions"><button className="button button--confirm" disabled={busy} onClick={onConfirm}><Check size={17} /> დასტურდება</button><button className="button button--secondary" disabled={busy} onClick={onDeny}><X size={17} /> არ დასტურდება</button></div> : repairPending && canEdit ? <div className="repair-line-actions"><button className="button button--secondary" disabled={busy} onClick={onDefer}>მოგვიანებით</button><button className="button button--confirm" disabled={busy || !hasEvidence} title={hasEvidence ? undefined : "ჯერ გადაიღეთ სამუშაოს შემდეგი ვიდეო"} onClick={onComplete}><Check size={17} /> შესრულდა</button></div> : <div className="line-status-wrap"><span className={`line-status line-status--${line.status}`}>{lineStatusLabel(line.status)}</span>{canEdit && resolved ? <button className="line-reopen" disabled={busy} onClick={onReopen}><RefreshCcw size={13} /> შეცვლა</button> : null}</div>}</article>;
}

function RouteEvidenceUpload({ task, checkpoint, onTask, onToast }: { task: WorkTask; checkpoint: ServiceRouteCheckpoint; onTask: (task: WorkTask) => void; onToast: (toast: Toast) => void }) {
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const uploaded = task.evidence.filter((item) => item.systemId === checkpoint.systemId && item.context === "after" && item.state === "uploaded");
  async function upload(file?: File) {
    if (!file) return;
    if (!navigator.onLine) {
      onToast({ tone: "offline", message: "ვიდეოს ატვირთვას ინტერნეტი სჭირდება. გადაიღეთ კამერაში და ატვირთეთ კავშირის დაბრუნებისას." });
      return;
    }
    setUploading(true);
    const form = new FormData();
    form.set("file", file);
    form.set("taskId", task.id);
    form.set("context", "after");
    form.set("systemId", checkpoint.systemId);
    try {
      const response = await fetch("/api/evidence", { method: "POST", body: form });
      const result = await response.json() as { task?: WorkTask; error?: string };
      if (!response.ok || !result.task) throw new Error(result.error || "ატვირთვა ვერ მოხერხდა");
      onTask(result.task);
      onToast({ tone: "success", message: "ვიდეო სისტემასა და სამუშაო ხაზებს ავტომატურად მიება" });
    } catch (error) {
      onToast({ tone: "error", message: error instanceof Error ? error.message : "ატვირთვა ვერ მოხერხდა" });
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  }
  return <><input ref={input} className="visually-hidden" type="file" accept="video/*" capture="environment" onChange={(event) => void upload(event.target.files?.[0])} /><button className={`route-camera-button${uploaded.length ? " is-uploaded" : ""}`} disabled={uploading} onClick={() => input.current?.click()}>{uploading ? <><span className="dark-spinner" /> იტვირთება…</> : uploaded.length ? <><CheckCircle2 size={21} /> {uploaded.length} ვიდეო ატვირთულია</> : <><Camera size={21} /> ვიდეოს გადაღება <UploadCloud size={18} /></>}</button></>;
}

function PartsPanel({ route }: { route: ServiceRoute }) {
  if (route.phase === "verification") {
    const requests = requestGroups(route);
    return <section className="service-route-panel"><div className="parts-ready-banner parts-ready-banner--requests"><span><ShieldCheck size={24} /></span><div><span className="eyebrow">საწყისი მოთხოვნები</span><h2>ჯერ შესყიდვა არ დაწყებულა</h2><p>ეს მხოლოდ თბილსერვისის ინსპექციის მოთხოვნებია. ადგილზე დადასტურების შემდეგ Gio ცალკე მოამზადებს მარაგის ინვოისსა და საჭირო შესყიდვას.</p></div></div><div className="route-parts-grid">{requests.map((request) => <article className="route-part-card route-part-card--request" key={request.catalogId}><div className="route-part-top"><span className="catalog-id">{request.catalogId}</span><span className="part-source part-source--request">გადასამოწმებელი</span></div><h3>{request.name}</h3><p>{request.systemCount} სისტემა · სულ {request.quantity} {request.unit}</p><div className="part-readiness part-readiness--pending"><Circle size={17} /><div><strong>GT Service-ის პასუხს ელოდება</strong><small>შესყიდვის სტატუსი ჯერ არ არსებობს</small></div></div></article>)}</div></section>;
  }
  const ready = routeMaterialsReady(route);
  const hasPurchase = route.parts.some((part) => part.source === "purchase");
  const purchaseApproved = route.parts.filter((part) => part.source === "purchase").every((part) => part.readiness === "purchase_approved" || part.readiness === "received");
  return <section className="service-route-panel"><div className={`parts-ready-banner${ready ? "" : " parts-ready-banner--waiting"}`}><span>{ready ? <PackageCheck size={24} /> : <Clock3 size={24} />}</span><div><span className="eyebrow">პაკეტის მზადყოფნა</span><h2>{ready ? "ყველაფერი სამუშაოდ მზადაა" : "პაკეტი ჯერ მზადდება"}</h2><p>{ready ? "მარაგიდან გამოყოფილი და შესყიდული მასალები მიღებულია. სერვისს დამატებითი დადასტურება არ სჭირდება." : "გასვლის დაგეგმვა ჩაირთვება მხოლოდ მარაგის გამოყოფისა და შესყიდული ნაწილების მიღების შემდეგ."}</p></div></div><div className="route-parts-grid">{route.parts.map((part) => <article className="route-part-card" key={part.id}><div className="route-part-top"><span className="catalog-id">{part.catalogId}</span><span className={`part-source part-source--${part.source}`}>{part.source === "stock" ? "მარაგი" : "შესყიდვა"}</span></div><h3>{part.name}</h3><p>{part.targetCount} სისტემა · {part.unit}</p><div className="part-readiness"><CheckCircle2 size={17} /><div><strong>{partReadinessLabel(part.readiness)}</strong><small>{part.reference}</small></div></div></article>)}</div><div className="procurement-flow"><FlowStep done label="GT Service-მა მოთხოვნა დაადასტურა" /><FlowStep done={route.parts.length > 0} label="Gio-მ მარაგის ინვოისი / შესყიდვის ორდერი მოამზადა" /><FlowStep done={!hasPurchase || purchaseApproved} label="თბილსერვისმა შესყიდვა დაადასტურა" /><FlowStep done={ready} label="ნაწილები GT Service-მა მიიღო" /></div></section>;
}

function FlowStep({ done, label }: { done: boolean; label: string }) { return <div className={done ? "flow-step is-done" : "flow-step"}><span>{done ? <Check size={15} /> : <Circle size={14} />}</span><strong>{label}</strong></div>; }

function RouteEvidencePanel({ task, route }: { task: WorkTask; route: ServiceRoute }) {
  const sourceCount = route.checkpoints.reduce((sum, checkpoint) => sum + checkpoint.lines.filter((line) => line.sourceEvidenceLabel).length, 0);
  return <section className="service-route-panel"><header className="panel-heading"><div><span className="eyebrow">ვიდეოს ჯაჭვი</span><h2>საწყისი და შესრულების მასალა</h2><p>სისტემა, სამუშაო ხაზი, ავტორი და დრო ავტომატურად ინახება.</p></div><span className="panel-count">{sourceCount + task.evidence.length}</span></header><div className="evidence-group"><h3>თბილსერვისის საწყისი მასალა</h3><div className="route-evidence-grid">{route.checkpoints.map((checkpoint) => <article className="route-evidence-card route-evidence-card--source" key={checkpoint.id}><span><FileVideo size={24} /></span><div><strong>{checkpoint.address}</strong><p>{checkpoint.lines.length} მოთხოვნა · უცვლელი ჩანაწერი</p><small>თბილსერვისის ინსპექცია</small></div></article>)}</div></div><div className="evidence-group"><h3>GT Service-ის გასვლის მასალა</h3>{task.evidence.length ? <div className="route-evidence-grid">{task.evidence.map((item) => <a className="route-evidence-card" href={`/api/evidence/${item.id}`} target="_blank" key={item.id}><span>{item.kind === "video" ? <FileVideo size={24} /> : <FileImage size={24} />}</span><div><strong>{item.fileName}</strong><p>{route.checkpoints.find((checkpoint) => checkpoint.systemId === item.systemId)?.address || "მარშრუტის მიმოხილვა"}</p><small>{item.state === "uploaded" ? "ატვირთულია" : "იტვირთება"} · {formatBytes(item.size)}</small></div></a>)}</div> : <div className="wide-empty"><Camera size={29} /><strong>გასვლის ვიდეო ჯერ არ დამატებულა</strong><p>სამუშაოს დროს ვიდეო თითო სისტემას ავტომატურად მიებმება.</p></div>}</div></section>;
}

function RouteHistoryPanel({ task, route }: { task: WorkTask; route: ServiceRoute }) {
  return <section className="service-route-panel"><header className="panel-heading"><div><span className="eyebrow">აუდიტის ისტორია</span><h2>გასვლები და გადაწყვეტილებები</h2><p>თითო გასვლა ცალკეა; სამუშაო პაკეტი დასრულებამდე ერთიანად რჩება.</p></div></header>{route.outings.length ? <div className="outing-list">{[...route.outings].reverse().map((outing, index) => <article className="outing-card" key={outing.id}><span className={`outing-icon${outing.endedReason ? " is-paused" : ""}`}>{outing.endedReason ? <PauseCircle size={20} /> : <Route size={20} />}</span><div><span className="eyebrow">გასვლა {route.outings.length - index}</span><h3>{outing.endedReason ? stopReasonText(outing.endedReason) : outing.endedAt ? "გასვლა დასრულდა" : "გასვლა მიმდინარეობს"}</h3><p>{formatDateTime(outing.startedAt)}{outing.endedAt ? ` — ${formatDateTime(outing.endedAt)}` : ""}</p>{outing.note ? <blockquote>{outing.note}</blockquote> : null}{outing.resumeOn ? <small>დაგეგმილი გაგრძელება: {formatDate(outing.resumeOn)}</small> : null}</div></article>)}</div> : null}<div className="route-history-list">{task.timeline.map((item) => <article key={item.id}><span className={`event-avatar event-avatar--${item.perspective}`}>{item.actor.slice(0, 1)}</span><div><header><strong>{item.actor}</strong><span>{PERSPECTIVE_LABELS[item.perspective]}</span><time>{formatDateTime(item.createdAt)}</time></header><p>{item.message}</p>{item.detail ? <blockquote>{item.detail}</blockquote> : null}</div></article>)}</div></section>;
}

function ModalSheet({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="route-sheet-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="route-sheet" role="dialog" aria-modal="true" aria-labelledby="route-sheet-title"><header><div><h2 id="route-sheet-title">{title}</h2><p>{subtitle}</p></div><button onClick={onClose} aria-label="დახურვა"><X size={21} /></button></header><div className="route-sheet-body">{children}</div></section></div>;
}

function updateRoute(current: WorkTask, mutate: (route: ServiceRoute) => void, status?: WorkTask["status"], locked = false) {
  const next = structuredClone(current);
  if (!next.serviceRoute) return next;
  mutate(next.serviceRoute);
  if (status) next.status = status;
  next.locked = locked;
  next.version += 1;
  next.updatedAt = new Date().toISOString();
  return next;
}

function routeTotals(route: ServiceRoute) {
  const totalLines = route.checkpoints.reduce((sum, checkpoint) => sum + checkpoint.lines.length, 0);
  const resolvedLines = route.checkpoints.reduce((sum, checkpoint) => sum + checkpoint.lines.filter((line) => isLineResolved(route, line)).length, 0);
  const resolvedCheckpoints = route.checkpoints.filter((checkpoint) => isCheckpointResolved(route, checkpoint)).length;
  return { totalLines, resolvedLines, totalCheckpoints: route.checkpoints.length, resolvedCheckpoints };
}

function routeMaterialsReady(route: ServiceRoute) {
  if (route.phase !== "repair") return true;
  return route.parts.every((part) => part.source === "stock" ? part.readiness === "stock_invoiced" || part.readiness === "received" : part.readiness === "received");
}

function requestGroups(route: ServiceRoute) {
  const grouped = new Map<number, { catalogId: number; name: string; unit: string; quantity: number; systems: Set<string> }>();
  route.checkpoints.forEach((checkpoint) => checkpoint.lines.forEach((line) => {
    const current = grouped.get(line.catalogId) ?? { catalogId: line.catalogId, name: line.name, unit: line.unit, quantity: 0, systems: new Set<string>() };
    current.quantity += line.requestedQuantity;
    current.systems.add(checkpoint.systemId);
    grouped.set(line.catalogId, current);
  }));
  return [...grouped.values()].map(({ systems, ...request }) => ({ ...request, systemCount: systems.size }));
}

function isLineResolved(route: ServiceRoute, line: ServiceRouteLine) { return route.phase === "repair" ? line.status === "completed" : line.status === "confirmed" || line.status === "denied"; }
function isCheckpointResolved(route: ServiceRoute, checkpoint: ServiceRouteCheckpoint) { return checkpoint.lines.every((line) => isLineResolved(route, line)); }
function checkpointResolved(route: ServiceRoute, checkpointId: string) { const checkpoint = route.checkpoints.find((candidate) => candidate.id === checkpointId); return Boolean(checkpoint && isCheckpointResolved(route, checkpoint)); }
function nextUnresolvedCheckpoint(route: ServiceRoute, afterOrder = 0) { const sorted = [...route.checkpoints].sort((a, b) => a.order - b.order); return sorted.find((checkpoint) => checkpoint.order > afterOrder && !isCheckpointResolved(route, checkpoint)) ?? sorted.find((checkpoint) => !isCheckpointResolved(route, checkpoint)); }
function checkpointState(route: ServiceRoute, checkpoint: ServiceRouteCheckpoint) { if (isCheckpointResolved(route, checkpoint)) return "done"; if (checkpoint.lines.some((line) => line.status === "deferred")) return "deferred"; if (route.currentCheckpointId === checkpoint.id && route.status === "in_progress") return "current"; return "pending"; }
function checkpointStateLabel(route: ServiceRoute, checkpoint: ServiceRouteCheckpoint) { const state = checkpointState(route, checkpoint); return state === "done" ? route.phase === "repair" ? "შესრულდა" : "გადამოწმდა" : state === "deferred" ? "შემდეგ გასვლაში რჩება" : state === "current" ? "ახლა აქ ხართ" : "მომდევნო"; }
function routeStatusLabel(route: ServiceRoute) { return ({ ready: route.phase === "repair" ? "სამუშაოდ მზადაა" : "დასადასტურებელია", scheduled: "დაგეგმილია", in_progress: "გასვლა მიმდინარეობს", paused: "გასაგრძელებელია", submitted: route.phase === "repair" ? "მიღებას ელოდება" : "Gio-სთან გაგზავნილია" } as const)[route.status]; }
function lineStatusLabel(status: ServiceRouteLine["status"]) { return ({ pending: "მოლოდინში", confirmed: "დადასტურდა", denied: "არ დასტურდება", completed: "შესრულდა", deferred: "გადადებულია" } as const)[status]; }
function partReadinessLabel(status: ServiceRoute["parts"][number]["readiness"]) { return ({ stock_invoiced: "მარაგშია · ინვოისი მომზადებულია", purchase_approved: "შესყიდვა დადასტურებულია", received: "ნაწილები მიღებულია" } as const)[status]; }
function stopReasonText(reason: RouteStopReason) { return PAUSE_REASONS.find((candidate) => candidate.id === reason)?.label || reason; }

async function postAction(taskId: string, body: ActionBody) {
  const response = await fetch(`/api/tasks/${taskId}/actions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json() as { task?: WorkTask; error?: string };
  if (!response.ok || !result.task) throw new Error(result.error || "ცვლილება ვერ შეინახა");
  return result.task;
}

function getDeviceId() { const key = "gt:device-id"; let value = localStorage.getItem(key); if (!value) { value = crypto.randomUUID(); localStorage.setItem(key, value); } return value; }
function todayInput(offset: number) { const date = new Date(); date.setDate(date.getDate() + offset); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
const KA_MONTHS = ["იანვარი", "თებერვალი", "მარტი", "აპრილი", "მაისი", "ივნისი", "ივლისი", "აგვისტო", "სექტემბერი", "ოქტომბერი", "ნოემბერი", "დეკემბერი"];
function formatDate(value: string) { const date = value.length === 10 ? new Date(`${value}T12:00:00`) : new Date(value); return `${date.getDate()} ${KA_MONTHS[date.getMonth()]}, ${date.getFullYear()}`; }
function formatDateTime(value: string) { const date = new Date(value); return `${date.getDate()} ${KA_MONTHS[date.getMonth()].slice(0, 3)} · ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`; }
function formatBytes(bytes: number) { if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`; return `${(bytes / 1024 / 1024).toFixed(1)} MB`; }
