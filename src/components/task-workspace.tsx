"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  CircleAlert,
  Clock3,
  CloudOff,
  FileImage,
  FileVideo,
  History,
  Image as ImageIcon,
  LockKeyhole,
  MapPin,
  MessageSquare,
  Minus,
  PackageCheck,
  Plus,
  RefreshCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  TriangleAlert,
  UploadCloud,
  Video,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import { Brand } from "@/components/brand";
import { ServiceRouteWorkspace } from "@/components/service-route-workspace";
import {
  PERSPECTIVE_LABELS,
  STATUS_LABELS,
  type CatalogItem,
  type FaultLine,
  type Perspective,
  type SystemCheck,
  type SystemOutcome,
  type UserAccount,
  type WorkTask,
} from "@/lib/app-types";
import { OfflineActionQueue, type JsonObject } from "@/lib/client/offline-queue";
import { formatNumber } from "@/lib/format";

type TaskActionBody = JsonObject & { type: string };
type QueuedMutation = JsonObject & { taskId: string; body: TaskActionBody };
type Toast = { tone: "success" | "error" | "offline"; message: string };
const EMPTY_QUEUE: readonly never[] = Object.freeze([]);
const EMPTY_SUBSCRIBE = () => () => undefined;

export function TaskWorkspace(props: {
  user: UserAccount;
  perspective: Perspective;
  initialTask: WorkTask;
  catalog: CatalogItem[];
}) {
  if (props.initialTask.serviceRoute) return <ServiceRouteWorkspace {...props} />;
  return <SystemTaskWorkspace {...props} />;
}

function SystemTaskWorkspace({
  user,
  perspective,
  initialTask,
  catalog,
}: {
  user: UserAccount;
  perspective: Perspective;
  initialTask: WorkTask;
  catalog: CatalogItem[];
}) {
  const [task, setTask] = useState(initialTask);
  const [tab, setTab] = useState<"systems" | "evidence" | "timeline">("systems");
  const [selectedId, setSelectedId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast>();
  const queueRef = useRef<OfflineActionQueue<QueuedMutation> | null>(null);
  const [queue, setQueue] = useState<OfflineActionQueue<QueuedMutation> | null>(null);
  const selected = task.systems.find((system) => system.id === selectedId);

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
    if (summary.failedId) {
      setToast({ tone: "error", message: "ერთი შენახული ცვლილება ვერ დასინქრონდა. მონაცემები არ წაშლილა." });
    } else if (summary.succeededIds.length) {
      setToast({ tone: "success", message: `${summary.succeededIds.length} ოფლაინ ცვლილება დასინქრონდა.` });
    }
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

  const canEdit = user.perspective === "service" && perspective === "service" && !task.locked;
  const canReview =
    (user.perspective === "admin" && task.status === "submitted") ||
    (user.perspective === "office" && task.status === "office_approved") ||
    (user.perspective === "inspection" && task.status === "acceptance_pending");
  const done = task.systems.filter((system) => system.outcome !== "pending").length;
  const faulty = task.systems.filter((system) => system.outcome === "faulty").length;
  const blocked = task.systems.filter((system) => system.outcome === "blocked").length;
  const estimate = task.systems.flatMap((system) => system.faults).reduce((sum, item) => sum + item.ceilingPrice * item.quantity, 0);

  async function action(body: TaskActionBody, optimistic?: (current: WorkTask) => WorkTask) {
    setBusy(true);
    try {
      if (!navigator.onLine) throw new TypeError("offline");
      const updated = await postAction(task.id, body);
      setTask(updated);
      setToast({ tone: "success", message: "ცვლილება შენახულია" });
      return true;
    } catch (error) {
      const isNetwork = error instanceof TypeError || !navigator.onLine;
      if (isNetwork && optimistic && queueRef.current) {
        queueRef.current.enqueue({ taskId: task.id, body });
        setTask((current) => optimistic(current));
        setToast({ tone: "offline", message: "ცვლილება მოწყობილობაზე შეინახა და ინტერნეტის დაბრუნებისას გაიგზავნება." });
        return true;
      }
      setToast({ tone: "error", message: error instanceof Error ? error.message : "ცვლილება ვერ შეინახა" });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function claim() {
    const deviceId = getDeviceId();
    await action({ type: task.kind === "repair" ? "start_repair" : "claim", deviceId });
  }

  async function saveSystem(systemId: string, outcome: SystemOutcome, blockedReason: string | undefined, faults: FaultLine[]) {
    const expectedVersion = task.version;
    const body = { type: "update_system", systemId, outcome, ...(blockedReason ? { blockedReason } : {}), faults: faults as unknown as JsonObject[], expectedVersion } as unknown as TaskActionBody;
    const succeeded = await action(body, (current) => ({
      ...current,
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
      systems: current.systems.map((system) => system.id === systemId ? { ...system, outcome, blockedReason, faults } : system),
    }));
    if (succeeded) setSelectedId(undefined);
  }

  async function completeRepair(systemId: string) {
    const succeeded = await action({ type: "complete_system", systemId, expectedVersion: task.version });
    if (succeeded) setSelectedId(undefined);
  }

  async function submit() {
    if (!window.confirm(task.kind === "repair" ? "გავაგზავნოთ დასრულებული სამუშაო მისაღებად? გაგზავნის შემდეგ რედაქტირება დაიბლოკება." : "გავაგზავნოთ რეპორტი GT ოფისში? გაგზავნის შემდეგ რედაქტირება დაიბლოკება.")) return;
    const expectedVersion = task.version;
    await action({ type: "submit", expectedVersion }, (current) => ({ ...current, status: current.kind === "repair" ? "acceptance_pending" : "submitted", locked: true, submittedAt: new Date().toISOString(), version: current.version + 1 }));
  }

  return (
    <div className="task-page">
      <header className="task-topbar">
        <Link className="task-back" href={perspective === "admin" ? "/app" : `/app?view=${perspective}`} aria-label="სამუშაოებზე დაბრუნება"><ArrowLeft size={21} /><span>სამუშაოები</span></Link>
        <Brand compact />
        <div className="task-sync-state">
          {queuedActions.length ? <><CloudOff size={16} /><span>გასაგზავნია: {queuedActions.length}</span></> : <><span className="status-orb status-orb--ok" /><span>შენახულია</span></>}
        </div>
      </header>

      <main className="task-layout">
        <section className="task-primary">
          <div className="task-breadcrumb"><Link href="/app">სამუშაოები</Link><ChevronRight size={14} /><span>{task.reference}</span></div>
          <header className="task-hero">
            <div className="task-hero-title">
              <div className="task-hero-badges"><span className={`task-type task-type--${task.kind}`}>{task.kind === "inspection" ? <CheckCircle2 size={15} /> : <Wrench size={15} />}{task.kind === "inspection" ? "შემოწმება" : "რემონტი"}</span><span className={`status-badge status-badge--${task.status}`}>{STATUS_LABELS[task.status]}</span><span className="revision-badge">რევიზია {task.revision}</span></div>
              <h1>{task.location.address}</h1>
              <p><MapPin size={17} /> {task.location.district} · {task.location.street}{task.location.landmark ? ` · ${task.location.landmark}` : ""}</p>
            </div>
            <div className="task-reference"><span>სამუშაო</span><strong>{task.reference}</strong><small>{task.tenderReference}</small></div>
          </header>

          {task.status === "returned" && task.timeline.find((item) => item.type === "review") ? (
            <div className="return-callout"><span><TriangleAlert size={22} /></span><div><strong>სამუშაო დაბრუნებულია დასაზუსტებლად</strong><p>{task.timeline.find((item) => item.type === "review")?.detail || "გაეცანით ისტორიაში დატოვებულ შენიშვნას."}</p></div></div>
          ) : null}

          {!canEdit && user.perspective === "admin" && perspective !== "admin" ? (
            <div className="read-only-callout"><ShieldCheck size={19} /><span>გიოს სანახავი რეჟიმი — სერვისის სახელით ცვლილებები გამორთულია.</span></div>
          ) : null}

          {canEdit && !task.crew ? (
            <div className="crew-card">
              <span className="crew-card-icon"><Smartphone size={24} /></span>
              <div><span className="eyebrow">სამუშაოს დაწყება</span><h2>GT Service-ის გუნდი მზადაა</h2><p>ცალკე თანამშრომლის ან ეკიპაჟის არჩევა აღარ არის საჭირო — ამ ანგარიშს ერთი ფიქსირებული ორკაციანი გუნდი იყენებს.</p><div className="crew-form"><button className="button button--primary" disabled={busy} onClick={() => void claim()}>დაწყება <ArrowRight size={18} /></button></div></div>
            </div>
          ) : null}

          <div className="task-tabs" role="tablist">
            <button className={tab === "systems" ? "is-active" : ""} onClick={() => setTab("systems")}><PackageCheck size={19} /> სისტემები <span>{done}/{task.systems.length}</span></button>
            <button className={tab === "evidence" ? "is-active" : ""} onClick={() => setTab("evidence")}><Camera size={19} /> მტკიცებულება <span>{task.evidence.length}</span></button>
            <button className={tab === "timeline" ? "is-active" : ""} onClick={() => setTab("timeline")}><History size={19} /> განახლებები <span>{task.timeline.length}</span></button>
          </div>

          {tab === "systems" ? (
            <div className="task-tab-content">
              <section className="progress-summary">
                <div className="progress-donut" style={{ "--progress": `${Math.round((done / task.systems.length) * 360)}deg` } as React.CSSProperties}><span><strong>{done}</strong><small>/{task.systems.length}</small></span></div>
                <div className="progress-summary-copy"><span className="eyebrow">ლოკაციის პროგრესი</span><h2>{done === task.systems.length ? "ყველა სისტემა მონიშნულია" : `${task.systems.length - done} სისტემა დარჩა`}</h2><p>ცარიელი სისტემა რეპორტში შეუმჩნევლად ვერ დარჩება.</p></div>
                <div className="outcome-counters"><span className="counter counter--healthy"><Check size={16} /><strong>{task.systems.filter((system) => system.outcome === "healthy").length}</strong><small>გამართული</small></span><span className="counter counter--fault"><Wrench size={16} /><strong>{faulty}</strong><small>ხარვეზით</small></span><span className="counter counter--blocked"><CircleAlert size={16} /><strong>{blocked}</strong><small>ვერ შემოწმდა</small></span></div>
              </section>

              <div className="system-section-heading"><div><h2>სისტემები</h2><p>გახსენით სისტემა და აირჩიეთ ერთი მკაფიო შედეგი.</p></div>{task.locked ? <span className="locked-label"><LockKeyhole size={15} /> რედაქტირება დაბლოკილია</span> : null}</div>
              <div className="system-grid">
                {task.systems.map((system) => <SystemCard key={system.id} system={system} editable={canEdit && Boolean(task.crew)} onOpen={() => setSelectedId(system.id)} repair={task.kind === "repair"} />)}
              </div>

              {canEdit && task.crew ? (
                <div className="task-submit-card">
                  <div className="submit-checklist"><h3>რეპორტის მზადყოფნა</h3><CheckRow ok={done === task.systems.length} label={`ყველა სისტემა მონიშნულია (${done}/${task.systems.length})`} /><CheckRow ok={!faulty || task.evidence.some((item) => item.context === "overview" && item.state === "uploaded")} label="ხარვეზიანი ლოკაციის მიმოხილვა ატვირთულია" /><CheckRow ok={!task.evidence.some((item) => item.state !== "uploaded")} label="ყველა ფაილი ატვირთულია" /></div>
                  <button className="button button--primary button--large" disabled={busy || done !== task.systems.length} onClick={submit}>{task.kind === "repair" ? "მისაღებად გაგზავნა" : "GT ოფისში გაგზავნა"} <Send size={19} /></button>
                </div>
              ) : null}
            </div>
          ) : null}

          {tab === "evidence" ? <EvidencePanel task={task} editable={canEdit && Boolean(task.crew)} onTask={setTask} onToast={setToast} /> : null}
          {tab === "timeline" ? <TimelinePanel task={task} user={user} action={action} busy={busy} /> : null}
        </section>

        <aside className="task-aside">
          <div className="aside-card"><div className="aside-card-head"><h2>სამუშაოს მოკლე სურათი</h2><span className={`priority priority--${task.priority}`}>{task.priority === "urgent" ? "სასწრაფო" : task.priority === "high" ? "მაღალი პრიორიტეტი" : "ჩვეულებრივი"}</span></div><dl className="task-facts"><div><dt>ბოლო ვადა</dt><dd><Clock3 size={16} /> {formatKaDate(task.dueAt)}</dd></div><div><dt>ეკიპაჟი</dt><dd>{task.crew || "ჯერ არ არის მითითებული"}</dd></div><div><dt>ხარვეზები</dt><dd>{task.systems.flatMap((system) => system.faults).length} სამუშაო ხაზი</dd></div><div><dt>ზღვრული შეფასება</dt><dd className="money-value">{formatNumber(estimate, 2)} ₾</dd></div></dl></div>
          <EvidenceQuickCard task={task} onOpen={() => setTab("evidence")} />
          {canReview ? <DecisionCard task={task} user={user} action={action} busy={busy} /> : null}
          {task.locked && !canReview ? <div className="locked-card"><LockKeyhole size={22} /><div><strong>რევიზია დაბლოკილია</strong><p>ახალი ცვლილება მხოლოდ დაბრუნებული რევიზიის სახით დაემატება. არსებული ჩანაწერი უცვლელია.</p></div></div> : null}
        </aside>
      </main>

      {selected ? <SystemEditor key={`${selected.id}-${task.version}`} system={selected} catalog={catalog} task={task} busy={busy} onClose={() => setSelectedId(undefined)} onSave={saveSystem} onComplete={completeRepair} onEvidenceTask={setTask} onToast={setToast} /> : null}
      {toast ? <div className={`toast toast--${toast.tone}`} role="status">{toast.tone === "success" ? <CheckCircle2 size={19} /> : toast.tone === "offline" ? <CloudOff size={19} /> : <CircleAlert size={19} />}<span>{toast.message}</span><button onClick={() => setToast(undefined)} aria-label="დახურვა"><X size={17} /></button></div> : null}
    </div>
  );
}

function SystemCard({ system, editable, onOpen, repair }: { system: SystemCheck; editable: boolean; onOpen: () => void; repair: boolean }) {
  const labels: Record<SystemOutcome, string> = { pending: "შესამოწმებელია", healthy: "გამართულია", faulty: `${system.faults.length} ხარვეზი`, blocked: "ვერ შემოწმდა" };
  const icons: Record<SystemOutcome, React.ReactNode> = { pending: <Circle size={19} />, healthy: <CheckCircle2 size={20} />, faulty: <Wrench size={19} />, blocked: <CircleAlert size={19} /> };
  return <button className={`system-card system-card--${system.outcome}`} onClick={onOpen} disabled={!editable}><span className="system-number">{system.number}</span><div className="system-card-copy"><strong>{system.label}</strong><p>{system.positionHint}</p><span className={`system-outcome system-outcome--${system.outcome}`}>{icons[system.outcome]} {labels[system.outcome]}</span>{repair && system.repairComplete ? <span className="repair-done"><Check size={14} /> რემონტი დასრულებულია</span> : null}</div><ChevronRight size={20} className="system-chevron" /></button>;
}

function SystemEditor({ system, catalog, task, busy, onClose, onSave, onComplete, onEvidenceTask, onToast }: { system: SystemCheck; catalog: CatalogItem[]; task: WorkTask; busy: boolean; onClose: () => void; onSave: (id: string, outcome: SystemOutcome, reason: string | undefined, faults: FaultLine[]) => Promise<void>; onComplete: (id: string) => Promise<void>; onEvidenceTask: (task: WorkTask) => void; onToast: (toast: Toast) => void }) {
  const [outcome, setOutcome] = useState<SystemOutcome>(system.outcome);
  const [reason, setReason] = useState(system.blockedReason || "");
  const [faults, setFaults] = useState<FaultLine[]>(system.faults);
  const [picker, setPicker] = useState(false);
  const [search, setSearch] = useState("");
  const filtered = catalog.filter((item) => item.name.toLowerCase().includes(search.toLowerCase())).sort((a, b) => Number(Boolean(b.frequent)) - Number(Boolean(a.frequent)));
  const unchanged = outcome === system.outcome && reason === (system.blockedReason || "") && JSON.stringify(faults) === JSON.stringify(system.faults);
  const hasAfterEvidence = task.evidence.some((item) => item.systemId === system.id && item.context === "after" && item.state === "uploaded");

  function addFault(item: CatalogItem) {
    if (faults.some((fault) => fault.catalogId === item.id)) return;
    setFaults((current) => [...current, { id: crypto.randomUUID(), catalogId: item.id, name: item.name, unit: item.unit, quantity: 1, ceilingPrice: item.ceilingPrice, evidenceIds: [] }]);
    setOutcome("faulty");
    setPicker(false);
    setSearch("");
  }

  return (
    <div className="sheet-layer" role="dialog" aria-modal="true" aria-label={`${system.label} რედაქტირება`}>
      <button className="sheet-scrim" onClick={onClose} aria-label="დახურვა" />
      <section className="system-sheet">
        <header className="sheet-header"><div><span className="eyebrow">სისტემის შედეგი</span><h2>{system.label}</h2><p>{system.positionHint}</p></div><button className="icon-button" onClick={onClose} aria-label="დახურვა"><X size={22} /></button></header>
        <div className="sheet-scroll">
          <div className="outcome-picker" role="radiogroup" aria-label="შემოწმების შედეგი">
            <button className={outcome === "healthy" ? "is-active is-healthy" : ""} onClick={() => { setOutcome("healthy"); setFaults([]); setReason(""); }}><CheckCircle2 size={25} /><span><strong>გამართულია</strong><small>ხარვეზი არ არის</small></span></button>
            <button className={outcome === "faulty" ? "is-active is-faulty" : ""} onClick={() => { setOutcome("faulty"); setReason(""); }}><Wrench size={24} /><span><strong>ხარვეზი აქვს</strong><small>დაამატეთ სამუშაო</small></span></button>
            <button className={outcome === "blocked" ? "is-active is-blocked" : ""} onClick={() => { setOutcome("blocked"); setFaults([]); }}><CircleAlert size={24} /><span><strong>ვერ შემოწმდა</strong><small>მიზეზი აუცილებელია</small></span></button>
          </div>

          {outcome === "faulty" ? (
            <section className="fault-section"><div className="subsection-heading"><div><h3>აღმოჩენილი ხარვეზები</h3><p>დაამატეთ მხოლოდ ამ სისტემაზე საჭირო სამუშაო.</p></div><button className="button button--secondary" onClick={() => setPicker(true)}><Plus size={18} /> ხარვეზი</button></div>{faults.length ? <div className="fault-list">{faults.map((fault) => <FaultEditor key={fault.id} fault={fault} onChange={(next) => setFaults((items) => items.map((item) => item.id === fault.id ? next : item))} onRemove={() => setFaults((items) => items.filter((item) => item.id !== fault.id))} />)}</div> : <div className="fault-empty"><Wrench size={23} /><strong>ხარვეზი ჯერ არ დამატებულა</strong><p>მოძებნეთ სამუშაო კატალოგში — კონტექსტი ამ სისტემას ავტომატურად მიებმება.</p><button className="button button--primary" onClick={() => setPicker(true)}><Plus size={18} /> ხარვეზის დამატება</button></div>}
            {task.kind === "repair" ? <div className="repair-evidence-pair"><EvidenceUploader task={task} systemId={system.id} context="before" label="სამუშაომდე" compact onTask={onEvidenceTask} onToast={onToast} /><EvidenceUploader task={task} systemId={system.id} context="after" label="სამუშაოს შემდეგ" compact onTask={onEvidenceTask} onToast={onToast} /></div> : <EvidenceUploader task={task} systemId={system.id} context="fault" label="სისტემის მტკიცებულება" compact onTask={onEvidenceTask} onToast={onToast} />}
            </section>
          ) : null}

          {outcome === "blocked" ? <section className="blocked-reason"><label>რატომ ვერ შემოწმდა?</label><select value={reason} onChange={(event) => setReason(event.target.value)}><option value="">აირჩიეთ მიზეზი</option><option>მისადგომი დაბლოკილია</option><option>სახიფათო მდგომარეობაა</option><option>სისტემა ადგილზე ვერ მოიძებნა</option><option>სხვა მიზეზი</option></select><textarea value={reason.startsWith("სხვა:") ? reason.slice(5) : ""} onChange={(event) => setReason(`სხვა: ${event.target.value}`)} placeholder="სხვა მიზეზის აღწერა" /></section> : null}
        </div>
        <footer className="sheet-footer"><button className="button button--secondary" onClick={onClose}>გაუქმება</button>{task.kind === "repair" && system.outcome === "faulty" && !system.repairComplete ? <button className="button button--complete button--large" disabled={busy || !unchanged || !hasAfterEvidence} title={!unchanged ? "ჯერ შეინახეთ ცვლილებები" : !hasAfterEvidence ? "დაამატეთ სამუშაოს შემდეგი მტკიცებულება" : undefined} onClick={() => void onComplete(system.id)}><CheckCircle2 size={19} /> რემონტის დასრულება</button> : null}<button className="button button--primary button--large" disabled={busy || outcome === "pending" || (outcome === "faulty" && faults.length === 0) || (outcome === "blocked" && !reason.trim())} onClick={() => onSave(system.id, outcome, reason || undefined, faults)}><Save size={19} /> სისტემის შენახვა</button></footer>
      </section>

      {picker ? <div className="picker-layer"><button className="picker-scrim" onClick={() => setPicker(false)} aria-label="კატალოგის დახურვა" /><section className="catalog-picker"><header><div><span className="eyebrow">სამუშაოების კატალოგი</span><h2>ხარვეზის არჩევა</h2></div><button className="icon-button" onClick={() => setPicker(false)}><X size={21} /></button></header><div className="catalog-search"><Search size={19} /><input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ძებნა სამუშაოებში" /></div><div className="catalog-list">{filtered.map((item) => <button key={item.id} onClick={() => addFault(item)} disabled={faults.some((fault) => fault.catalogId === item.id)}><span className="catalog-id">{item.id}</span><span><strong>{item.name}</strong><small>{item.unit} · ზღვარი {formatNumber(item.ceilingPrice)} ₾</small></span>{item.frequent ? <em>ხშირი</em> : null}<Plus size={18} /></button>)}</div></section></div> : null}
    </div>
  );
}

function FaultEditor({ fault, onChange, onRemove }: { fault: FaultLine; onChange: (fault: FaultLine) => void; onRemove: () => void }) {
  const step = fault.unit.includes("მ") && !fault.unit.includes("ცალი") ? .1 : 1;
  return <article className="fault-row"><div className="fault-row-head"><span className="catalog-id">{fault.catalogId}</span><div><strong>{fault.name}</strong><small>{fault.unit} · {formatNumber(fault.ceilingPrice)} ₾</small></div><button onClick={onRemove} aria-label="ხარვეზის წაშლა"><X size={18} /></button></div><div className="fault-controls"><label>რაოდენობა</label><div className="quantity-stepper"><button onClick={() => onChange({ ...fault, quantity: Math.max(step, Number((fault.quantity - step).toFixed(2))) })}><Minus size={17} /></button><input type="number" min={step} step={step} value={fault.quantity} onChange={(event) => onChange({ ...fault, quantity: Math.max(step, Number(event.target.value)) })} /><span>{fault.unit}</span><button onClick={() => onChange({ ...fault, quantity: Number((fault.quantity + step).toFixed(2)) })}><Plus size={17} /></button></div><strong className="fault-total">{formatNumber(fault.quantity * fault.ceilingPrice)} ₾</strong></div><textarea value={fault.note || ""} onChange={(event) => onChange({ ...fault, note: event.target.value })} placeholder="შენიშვნა (არასავალდებულო)" /></article>;
}

function EvidencePanel({ task, editable, onTask, onToast }: { task: WorkTask; editable: boolean; onTask: (task: WorkTask) => void; onToast: (toast: Toast) => void }) {
  return <div className="task-tab-content evidence-tab"><div className="evidence-intro"><div><span className="eyebrow">კონტექსტი ავტომატურად ინახება</span><h2>ლოკაციის მტკიცებულება</h2><p>გადაიღეთ ლოკაცია და სისტემები ერთ კადრში. ხარვეზის აღმოჩენისას მიმოხილვა გაგზავნამდე აუცილებელია.</p></div>{editable ? <EvidenceUploader task={task} context="overview" label="მიმოხილვის გადაღება" onTask={onTask} onToast={onToast} /> : null}</div><div className="evidence-grid">{task.evidence.length ? task.evidence.map((item) => <a className="evidence-card" href={`/api/evidence/${item.id}`} target="_blank" key={item.id}><span className="evidence-preview">{item.kind === "video" ? <FileVideo size={29} /> : <FileImage size={29} />}</span><div><strong>{item.fileName}</strong><p>{evidenceContext(item.context)}{item.systemId ? ` · ${task.systems.find((system) => system.id === item.systemId)?.label}` : ""}</p><span className={`upload-state upload-state--${item.state}`}><CheckCircle2 size={14} /> {item.state === "uploaded" ? "ატვირთულია" : item.state === "processing" ? "მუშავდება" : "შეცდომა"}</span></div><small>{formatBytes(item.size)}</small></a>) : <div className="wide-empty"><Camera size={30} /><strong>მტკიცებულება ჯერ არ დამატებულა</strong><p>ფოტო და ვიდეო ამ სამუშაოს ისტორიაში უცვლელად შეინახება.</p></div>}</div></div>;
}

function EvidenceUploader({ task, systemId, context, label, compact = false, onTask, onToast }: { task: WorkTask; systemId?: string; context: "overview" | "fault" | "before" | "after"; label: string; compact?: boolean; onTask: (task: WorkTask) => void; onToast: (toast: Toast) => void }) {
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function upload(file?: File) {
    if (!file) return;
    if (!navigator.onLine) { onToast({ tone: "offline", message: "ფაილის ატვირთვას ინტერნეტი სჭირდება. გადაიღეთ მასალა კამერაში და სცადეთ კავშირის დაბრუნებისას." }); return; }
    setUploading(true);
    const form = new FormData(); form.set("file", file); form.set("taskId", task.id); form.set("context", context); if (systemId) form.set("systemId", systemId);
    try { const response = await fetch("/api/evidence", { method: "POST", body: form }); const result = await response.json() as { task?: WorkTask; error?: string }; if (!response.ok || !result.task) throw new Error(result.error || "ატვირთვა ვერ მოხერხდა"); onTask(result.task); onToast({ tone: "success", message: "მტკიცებულება ატვირთულია და კონტექსტს მიება" }); }
    catch (error) { onToast({ tone: "error", message: error instanceof Error ? error.message : "ატვირთვა ვერ მოხერხდა" }); }
    finally { setUploading(false); if (input.current) input.current.value = ""; }
  }
  return <><input ref={input} className="visually-hidden" type="file" accept="image/*,video/*" capture="environment" onChange={(event) => void upload(event.target.files?.[0])} /><button className={`evidence-upload${compact ? " evidence-upload--compact" : ""}`} onClick={() => input.current?.click()} disabled={uploading}>{uploading ? <><span className="dark-spinner" /><span><strong>იტვირთება…</strong><small>არ დახუროთ სამუშაო</small></span></> : <><span className="upload-icon">{context === "overview" ? <Video size={23} /> : <Camera size={22} />}</span><span><strong>{label}</strong><small>ფოტო ან ვიდეო · მაქს. 75 MB</small></span><UploadCloud size={20} /></>}</button></>;
}

function TimelinePanel({ task, user, action, busy }: { task: WorkTask; user: UserAccount; action: (body: TaskActionBody) => Promise<boolean>; busy: boolean }) {
  const [message, setMessage] = useState("");
  async function submit(event: React.FormEvent) { event.preventDefault(); if (await action({ type: "comment", message })) setMessage(""); }
  return <div className="task-tab-content timeline-tab"><form className="comment-form" onSubmit={submit}><span className="avatar">{user.shortName.slice(0, 1)}</span><div><textarea value={message} onChange={(event) => setMessage(event.target.value)} placeholder="დაწერეთ განახლება ან შეკითხვა…" /><button className="button button--primary" disabled={busy || !message.trim()}><MessageSquare size={18} /> კომენტარის დამატება</button></div></form><div className="full-timeline">{task.timeline.map((item) => <article key={item.id}><span className={`event-avatar event-avatar--${item.perspective}`}>{item.actor.slice(0, 1)}</span><div><header><strong>{item.actor}</strong><span>{PERSPECTIVE_LABELS[item.perspective]}</span><time>{formatKaDateTime(item.createdAt)}</time></header><p>{item.message}</p>{item.detail ? <blockquote>{item.detail}</blockquote> : null}</div></article>)}</div></div>;
}

function EvidenceQuickCard({ task, onOpen }: { task: WorkTask; onOpen: () => void }) { return <button className="aside-card evidence-quick" onClick={onOpen}><span className="evidence-quick-icon"><Camera size={21} /></span><div><strong>მტკიცებულება</strong><p>{task.evidence.length ? `${task.evidence.length} ფაილი ატვირთულია` : "ჯერ არ დამატებულა"}</p></div><ChevronRight size={19} /></button>; }

function DecisionCard({ task, user, action, busy }: { task: WorkTask; user: UserAccount; action: (body: TaskActionBody) => Promise<boolean>; busy: boolean }) {
  const [comment, setComment] = useState("");
  const [returning, setReturning] = useState(false);
  const config = user.perspective === "admin" ? { title: "GT-ის გადაწყვეტილება", approve: "თბილსერვისში გაგზავნა", type: "review", approveValue: "approve" } : user.perspective === "office" ? { title: "ოფისის გადაწყვეტილება", approve: "სამუშაო შეკვეთის შექმნა", type: "office_decision", approveValue: "approve" } : { title: "მიღების გადაწყვეტილება", approve: "სამუშაოს მიღება", type: "acceptance", approveValue: "accept" };
  async function decide(decision: string) { const ok = await action({ type: config.type, decision, comment }); if (ok) { setComment(""); setReturning(false); } }
  return <div className="decision-card"><span className="eyebrow">პროცესის შემდეგი ნაბიჯი</span><h2>{config.title}</h2><p>გადაწყვეტილება, ავტორი და დრო აუდიტის ისტორიაში ჩაიწერება.</p><textarea value={comment} onChange={(event) => setComment(event.target.value)} placeholder={returning ? "დაბრუნების მიზეზი აუცილებელია" : "შენიშვნა (არასავალდებულო)"} />{returning ? <div className="decision-actions"><button className="button button--secondary" onClick={() => setReturning(false)}>გაუქმება</button><button className="button button--danger" disabled={busy || !comment.trim()} onClick={() => void decide("return")}><XCircle size={18} /> დაბრუნება</button></div> : <div className="decision-actions decision-actions--stack"><button className="button button--primary" disabled={busy} onClick={() => void decide(config.approveValue)}><CheckCircle2 size={18} /> {config.approve}</button><button className="text-button text-button--danger" onClick={() => setReturning(true)}>რევიზიის დაბრუნება</button></div>}</div>;
}

function CheckRow({ ok, label }: { ok: boolean; label: string }) { return <div className={ok ? "check-row is-ok" : "check-row"}>{ok ? <CheckCircle2 size={17} /> : <Circle size={17} />}<span>{label}</span></div>; }

async function postAction(taskId: string, body: TaskActionBody) {
  const response = await fetch(`/api/tasks/${taskId}/actions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json() as { task?: WorkTask; error?: string };
  if (!response.ok || !result.task) throw new Error(result.error || "ცვლილება ვერ შეინახა");
  return result.task;
}

function getDeviceId() { const key = "gt:device-id"; let value = localStorage.getItem(key); if (!value) { value = crypto.randomUUID(); localStorage.setItem(key, value); } return value; }
function evidenceContext(value: string) { return ({ overview: "ლოკაციის მიმოხილვა", fault: "ხარვეზი", before: "სამუშაომდე", after: "სამუშაოს შემდეგ", comment: "კომენტარი" } as Record<string, string>)[value] || value; }
function formatBytes(bytes: number) { if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`; return `${(bytes / 1024 / 1024).toFixed(1)} MB`; }
const KA_MONTHS = ["იანვარი", "თებერვალი", "მარტი", "აპრილი", "მაისი", "ივნისი", "ივლისი", "აგვისტო", "სექტემბერი", "ოქტომბერი", "ნოემბერი", "დეკემბერი"];
function formatKaDate(value: string) { const date = new Date(value); return `${date.getUTCDate()} ${KA_MONTHS[date.getUTCMonth()]}, ${date.getUTCFullYear()}`; }
function formatKaDateTime(value: string) { const date = new Date(value); return `${date.getUTCDate()} ${KA_MONTHS[date.getUTCMonth()].slice(0, 3)} · ${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}`; }
