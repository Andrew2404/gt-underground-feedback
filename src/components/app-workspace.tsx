"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Bell,
  Building2,
  CalendarClock,
  Check,
  ChevronDown,
  ClipboardCheck,
  ClipboardList,
  CloudOff,
  FileCheck2,
  Filter,
  LayoutDashboard,
  LogOut,
  Map,
  MapPin,
  Menu,
  RefreshCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  TriangleAlert,
  UserRoundCog,
  Wrench,
  X,
} from "lucide-react";
import { Brand } from "@/components/brand";
import {
  PERSPECTIVE_LABELS,
  STATUS_LABELS,
  type AppState,
  type Perspective,
  type TaskKind,
  type UserAccount,
  type WorkTask,
} from "@/lib/app-types";
import { formatNumber } from "@/lib/format";

type Props = { user: UserAccount; perspective: Perspective; initialState: AppState };

const views: Array<{ id: Perspective; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: "admin", label: "GT ადმინისტრაცია", icon: LayoutDashboard },
  { id: "service", label: "GT სერვისი", icon: Wrench },
  { id: "office", label: "თბილსერვისის ოფისი", icon: Building2 },
  { id: "inspection", label: "ინსპექცია", icon: ClipboardCheck },
];

export function AppWorkspace({ user, perspective, initialState }: Props) {
  const [online, setOnline] = useState(true);
  const [accountOpen, setAccountOpen] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const router = useRouter();

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  function switchPerspective(next: Perspective) {
    setMobileMenu(false);
    router.push(next === "admin" ? "/app" : `/app?view=${next}`);
  }

  return (
    <div className="app-frame">
      <aside className={`desktop-sidebar${mobileMenu ? " desktop-sidebar--mobile-open" : ""}`}>
        <div className="sidebar-head">
          <Brand />
          <button className="icon-button sidebar-close" onClick={() => setMobileMenu(false)} aria-label="მენიუს დახურვა"><X size={21} /></button>
        </div>
        <div className="sidebar-context">
          <span className="sidebar-caption">სამუშაო სივრცე</span>
          <strong>{PERSPECTIVE_LABELS[perspective]}</strong>
          {user.perspective === "admin" && perspective !== "admin" ? <span className="view-only"><ShieldCheck size={14} /> მხოლოდ ნახვა</span> : null}
        </div>
        <nav className="sidebar-nav" aria-label="მთავარი ნავიგაცია">
          {user.perspective === "admin" ? views.map(({ id, label, icon: Icon }) => (
            <button key={id} className={perspective === id ? "is-active" : ""} onClick={() => switchPerspective(id)}>
              <Icon size={20} /><span>{label}</span>{perspective === id ? <span className="nav-active-dot" /> : null}
            </button>
          )) : (
            <>
              <button className="is-active"><ClipboardList size={20} /><span>სამუშაოები</span><span className="nav-active-dot" /></button>
              <button><Bell size={20} /><span>განახლებები</span><span className="nav-count">2</span></button>
              <button><Map size={20} /><span>რუკა</span></button>
            </>
          )}
        </nav>
        <div className="sidebar-foot">
          <div className={`connection-pill ${online ? "is-online" : "is-offline"}`}>
            {online ? <><span className="status-orb status-orb--ok" /> სინქრონიზებულია</> : <><CloudOff size={16} /> ოფლაინ რეჟიმი</>}
          </div>
          <p>NAT260013171<br /><span>ლოკალური სამუშაო გარემო</span></p>
        </div>
      </aside>

      {mobileMenu ? <button className="sidebar-scrim" onClick={() => setMobileMenu(false)} aria-label="მენიუს დახურვა" /> : null}

      <div className="app-main">
        {!online ? (
          <div className="offline-banner"><CloudOff size={17} /><span><strong>ოფლაინ რეჟიმი</strong> — ცვლილებები ამ მოწყობილობაზე უსაფრთხოდ შეინახება.</span></div>
        ) : null}
        <header className="topbar">
          <button className="icon-button mobile-menu-button" onClick={() => setMobileMenu(true)} aria-label="მენიუს გახსნა"><Menu size={23} /></button>
          <div className="mobile-top-brand"><Brand compact /></div>
          {user.perspective === "admin" ? (
            <div className="perspective-switcher">
              <span>ხედავთ</span>
              <button onClick={() => setMobileMenu(true)}>{PERSPECTIVE_LABELS[perspective]} <ChevronDown size={16} /></button>
            </div>
          ) : <div className="topbar-title"><span>{PERSPECTIVE_LABELS[perspective]}</span><small>სამუშაო სივრცე</small></div>}
          <div className="topbar-actions">
            <button className="icon-button notification-button" aria-label="შეტყობინებები"><Bell size={21} /><span /></button>
            <div className="account-menu">
              <button className="account-button" onClick={() => setAccountOpen((value) => !value)} aria-expanded={accountOpen}>
                <span className="avatar">{user.shortName.slice(0, 1)}</span>
                <span className="account-copy"><strong>{user.shortName}</strong><small>{PERSPECTIVE_LABELS[user.perspective]}</small></span>
                <ChevronDown size={16} />
              </button>
              {accountOpen ? (
                <div className="account-popover">
                  <div><strong>{user.displayName}</strong><span>@{user.username}</span></div>
                  <form action="/api/auth/logout" method="post"><button><LogOut size={18} /> გასვლა</button></form>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        {user.perspective === "admin" && perspective !== "admin" ? (
          <div className="assistance-banner"><ShieldCheck size={18} /><span>თქვენ ხედავთ ამ დეპარტამენტის სამუშაო სივრცეს. მოქმედებები გათიშულია და ადმინისტრატორის სახელით არ შესრულდება.</span></div>
        ) : null}
        <main className="workspace-content">
          {perspective === "admin" ? <AdminDashboard tasks={initialState.tasks} /> : null}
          {perspective === "service" ? <ServiceDashboard tasks={initialState.tasks} readOnly={user.perspective === "admin"} /> : null}
          {perspective === "office" ? <OfficeDashboard tasks={initialState.tasks} readOnly={user.perspective === "admin"} /> : null}
          {perspective === "inspection" ? <InspectionDashboard tasks={initialState.tasks} readOnly={user.perspective === "admin"} /> : null}
        </main>
      </div>
    </div>
  );
}

function PageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return (
    <div className="page-heading">
      <div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>
      {action}
    </div>
  );
}

function AdminDashboard({ tasks }: { tasks: WorkTask[] }) {
  const submitted = tasks.filter((task) => task.status === "submitted");
  const active = tasks.filter((task) => ["assigned", "in_progress", "repair_in_progress", "returned"].includes(task.status));
  const faultySystems = tasks.flatMap((task) => task.systems).filter((system) => system.outcome === "faulty").length;
  return (
    <>
      <PageHeading eyebrow="ოპერაციული მიმოხილვა" title="დილა მშვიდობისა, გიო" description="აქ ჩანს ოთხივე გუნდის რეალური სამუშაო მდგომარეობა." action={<Link href="/app?view=service" className="button button--secondary"><UserRoundCog size={19} /> სერვისის ხედვა</Link>} />
      <section className="metric-grid">
        <MetricCard icon={ClipboardList} tone="forest" label="აქტიური სამუშაო" value={active.length} detail="ყველა დეპარტამენტში" />
        <MetricCard icon={FileCheck2} tone="blue" label="შესამოწმებელი რეპორტი" value={submitted.length} detail="GT-ის გადაწყვეტილებას ელოდება" />
        <MetricCard icon={TriangleAlert} tone="amber" label="ხარვეზიანი სისტემა" value={faultySystems} detail="მიმდინარე სამუშაოებში" />
        <MetricCard icon={CalendarClock} tone="violet" label="ტენდერი" value="64 920 ₾" detail="NAT260013171" />
      </section>
      <section className="dashboard-grid">
        <div className="panel panel--large">
          <PanelHeader title="თქვენი გადაწყვეტილება სჭირდება" subtitle="რეპორტები, რომლებიც პროცესს აჩერებს" action={<button className="text-button">ყველას ნახვა <ArrowRight size={16} /></button>} />
          <div className="review-list">
            {submitted.length ? submitted.map((task) => <ReviewRow key={task.id} task={task} />) : <EmptyState icon={Check} title="რიგი ცარიელია" text="ყველა რეპორტი დამუშავებულია." />}
          </div>
        </div>
        <div className="panel activity-panel">
          <PanelHeader title="ცოცხალი პროცესი" subtitle="ბოლო მნიშვნელოვანი მოვლენები" />
          <div className="timeline compact-timeline">
            {tasks.flatMap((task) => task.timeline.map((item) => ({ ...item, task }))).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5).map((item) => (
              <div className="timeline-item" key={item.id}><span className={`timeline-icon timeline-icon--${item.type}`}><RefreshCcw size={15} /></span><div><strong>{item.message}</strong><p>{item.task.location.address} · {item.actor}</p><time>{relativeDate(item.createdAt)}</time></div></div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

function ServiceDashboard({ tasks, readOnly }: { tasks: WorkTask[]; readOnly: boolean }) {
  const [filter, setFilter] = useState<"all" | TaskKind | "returned">("all");
  const [query, setQuery] = useState("");
  const active = tasks.filter((task) => !["submitted", "office_approved", "acceptance_pending", "accepted"].includes(task.status));
  const filtered = active.filter((task) => {
    const matchesFilter = filter === "all" || (filter === "returned" ? task.status === "returned" : task.kind === filter);
    const text = `${task.serviceRoute?.street ?? ""} ${task.serviceRoute?.title ?? ""} ${task.location.address} ${task.location.landmark} ${task.reference}`.toLowerCase();
    return matchesFilter && text.includes(query.toLowerCase());
  });
  const resumable = tasks.find((task) => ["in_progress", "repair_in_progress", "paused"].includes(task.status));
  const attention = tasks.filter((task) => task.status === "returned");

  return (
    <div className="service-workspace">
      <PageHeading eyebrow="GT სერვისი" title="რა არის შემდეგი?" description="ინსპექციის გადასამოწმებელი ქუჩები და Gio-ს მიერ მომზადებული სამუშაო პაკეტები." />
      {resumable ? (
        <section className="resume-card">
          <div className="resume-icon"><Sparkles size={22} /></div>
          <div className="resume-copy"><span>გასაგრძელებელი სამუშაო</span><h2>{resumable.serviceRoute?.street || resumable.location.address}</h2><p>{resumable.serviceRoute?.title || resumable.location.landmark || resumable.location.street} · {taskProgressLabel(resumable)}</p><ProgressBar value={progressPercent(resumable)} /></div>
          <Link href={`/app/tasks/${resumable.id}${readOnly ? "?view=service" : ""}`} className="button button--light">გაგრძელება <ArrowRight size={18} /></Link>
        </section>
      ) : null}
      {attention.length ? (
        <section className="attention-strip"><span className="attention-icon"><TriangleAlert size={21} /></span><div><strong>{attention.length} სამუშაო დაბრუნებულია</strong><p>ნახეთ შენიშვნა და შექმენით ახალი რევიზია.</p></div><Link href={`/app/tasks/${attention[0].id}${readOnly ? "?view=service" : ""}`}>გახსნა <ArrowRight size={16} /></Link></section>
      ) : null}
      <section className="work-section">
        <div className="section-heading"><div><h2>სამუშაოები</h2><p>{filtered.length} აქტიური ჩანაწერი</p></div><button className="icon-button tablet-filter-button" aria-label="ფილტრი"><SlidersHorizontal size={20} /></button></div>
        <div className="work-tools">
          <div className="search-box"><Search size={19} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="მისამართი, ობიექტი ან ნომერი" aria-label="სამუშაოების ძებნა" />{query ? <button onClick={() => setQuery("")} aria-label="გასუფთავება"><X size={17} /></button> : null}</div>
          <div className="filter-chips" aria-label="სამუშაოების ფილტრი">
            <Filter size={17} />
            {([['all', 'ყველა'], ['inspection', 'გადამოწმება'], ['repair', 'რემონტი'], ['returned', 'დაბრუნებული']] as const).map(([id, label]) => <button key={id} className={filter === id ? "is-active" : ""} onClick={() => setFilter(id)}>{label}</button>)}
          </div>
        </div>
        <div className="task-card-grid">
          {filtered.map((task) => <TaskCard key={task.id} task={task} viewOnly={readOnly} />)}
        </div>
      </section>
      {!readOnly ? <nav className="mobile-bottom-nav mobile-bottom-nav--service"><Link className="is-active" href="/app"><ClipboardList size={22} /><span>სამუშაოები</span></Link><Link href="/app?tab=map"><Map size={22} /><span>რუკა</span></Link></nav> : null}
    </div>
  );
}

function OfficeDashboard({ tasks, readOnly }: { tasks: WorkTask[]; readOnly: boolean }) {
  const queue = tasks.filter((task) => task.status === "office_approved");
  return (
    <>
      <PageHeading eyebrow="თბილსერვისის ოფისი" title="დასამტკიცებელი სამუშაოები" description="GT-ის მიერ გადამოწმებული მოცულობები და შეკვეთები." />
      <RoleNotice readOnly={readOnly} text="აქ დასტურდება მხოლოდ დაფინანსებული და GT-ის მიერ შემოწმებული სამუშაო. დაუფინანსებელი ხაზი შეკვეთად ვერ გარდაიქმნება." />
      <section className="panel role-queue"><PanelHeader title="გადაწყვეტილების რიგი" subtitle={`${queue.length} სამუშაო ელოდება პასუხს`} />{queue.length ? queue.map((task) => <ReviewRow task={task} key={task.id} />) : <EmptyState icon={FileCheck2} title="ახალი მოთხოვნა არ არის" text="GT-ის მიერ დამტკიცებული მოთხოვნები აქ გამოჩნდება." />}</section>
    </>
  );
}

function InspectionDashboard({ tasks, readOnly }: { tasks: WorkTask[]; readOnly: boolean }) {
  const queue = tasks.filter((task) => task.status === "acceptance_pending");
  return (
    <>
      <PageHeading eyebrow="თბილსერვისის ინსპექცია" title="შესასრულებელი მიღება" description="დასრულებული რემონტის შემოწმება მტკიცებულებებითა და ისტორიით." />
      <RoleNotice readOnly={readOnly} text="მიღებისას ხარვეზის დაბრუნება ქმნის ახალ რევიზიას; წინა ფოტო, ვიდეო და გადაწყვეტილება ისტორიაში უცვლელად რჩება." />
      <section className="panel role-queue"><PanelHeader title="მიღების რიგი" subtitle={`${queue.length} სამუშაო ადგილზე შესამოწმებელია`} />{queue.length ? queue.map((task) => <ReviewRow task={task} key={task.id} />) : <EmptyState icon={ClipboardCheck} title="მიღებას არაფერი ელოდება" text="სერვისის დასრულებული სამუშაოები აქ გამოჩნდება." />}</section>
    </>
  );
}

function RoleNotice({ readOnly, text }: { readOnly: boolean; text: string }) {
  return <div className="role-notice"><ShieldCheck size={22} /><div><strong>{readOnly ? "ადმინისტრატორის სანახავი რეჟიმი" : "პროცესის დაცული ეტაპი"}</strong><p>{text}</p></div></div>;
}

function MetricCard({ icon: Icon, tone, label, value, detail }: { icon: React.ComponentType<{ size?: number }>; tone: string; label: string; value: string | number; detail: string }) {
  return <article className="metric-card"><span className={`metric-icon metric-icon--${tone}`}><Icon size={22} /></span><div><p>{label}</p><strong>{value}</strong><small>{detail}</small></div></article>;
}

function ReviewRow({ task }: { task: WorkTask }) {
  const total = estimate(task);
  return <Link className="review-row" href={`/app/tasks/${task.id}`}><span className={`task-kind-icon task-kind-icon--${task.kind}`}>{task.kind === "inspection" ? <ClipboardCheck size={21} /> : <Wrench size={21} />}</span><div className="review-row-main"><div><strong>{task.location.address}</strong><span className={`status-badge status-badge--${task.status}`}>{STATUS_LABELS[task.status]}</span></div><p><MapPin size={14} /> {task.location.landmark || task.location.street} · {task.systems.length} სისტემა</p></div><div className="review-row-meta"><strong>{formatNumber(total)} ₾</strong><span>რევიზია {task.revision}</span></div><ArrowRight size={19} /></Link>;
}

function TaskCard({ task, viewOnly = false }: { task: WorkTask; viewOnly?: boolean }) {
  const completed = progressOf(task);
  const total = task.serviceRoute ? task.serviceRoute.checkpoints.flatMap((checkpoint) => checkpoint.lines).length : task.systems.length;
  return (
    <Link href={`/app/tasks/${task.id}${viewOnly ? "?view=service" : ""}`} className={`task-card${task.status === "returned" ? " task-card--returned" : ""}`}>
      <div className="task-card-top"><span className={`task-type task-type--${task.kind}`}>{task.kind === "inspection" ? <ClipboardCheck size={15} /> : <Wrench size={15} />}{task.serviceRoute?.phase === "verification" ? "გადამოწმება" : task.kind === "inspection" ? "შემოწმება" : "რემონტი"}</span><span className={`priority priority--${task.priority}`}>{task.priority === "urgent" ? "სასწრაფო" : task.priority === "high" ? "მაღალი" : "ჩვეულებრივი"}</span></div>
      <h3>{task.serviceRoute?.street || task.location.address}</h3><p className="task-landmark"><MapPin size={16} /> {task.serviceRoute?.title || task.location.landmark || task.location.street}</p>
      {task.status === "returned" && task.timeline[0]?.detail ? <div className="returned-note"><TriangleAlert size={16} /><span>{task.timeline[0].detail}</span></div> : null}
      <div className="task-progress"><div><span>{completed}/{total} {task.serviceRoute ? "სამუშაო" : "სისტემა"}</span><span>{Math.round(progressPercent(task))}%</span></div><ProgressBar value={progressPercent(task)} /></div>
      <div className="task-card-bottom"><span className={`status-badge status-badge--${task.status}`}>{STATUS_LABELS[task.status]}</span><span className="task-date"><CalendarClock size={15} /> {formatDue(task.dueAt)}</span><span className="card-arrow"><ArrowRight size={18} /></span></div>
    </Link>
  );
}

function PanelHeader({ title, subtitle, action }: { title: string; subtitle: string; action?: React.ReactNode }) { return <div className="panel-header"><div><h2>{title}</h2><p>{subtitle}</p></div>{action}</div>; }
function ProgressBar({ value }: { value: number }) { return <div className="progress-track"><span style={{ width: `${Math.max(3, value)}%` }} /></div>; }
function EmptyState({ icon: Icon, title, text }: { icon: React.ComponentType<{ size?: number }>; title: string; text: string }) { return <div className="empty-state"><span><Icon size={24} /></span><strong>{title}</strong><p>{text}</p></div>; }

function progressOf(task: WorkTask) {
  if (task.serviceRoute) return task.serviceRoute.checkpoints.flatMap((checkpoint) => checkpoint.lines).filter((line) => task.serviceRoute?.phase === "repair" ? line.status === "completed" : line.status === "confirmed" || line.status === "denied").length;
  return task.systems.filter((system) => system.outcome !== "pending").length;
}
function progressPercent(task: WorkTask) { const total = task.serviceRoute ? task.serviceRoute.checkpoints.flatMap((checkpoint) => checkpoint.lines).length : task.systems.length; return total ? (progressOf(task) / total) * 100 : 0; }
function taskProgressLabel(task: WorkTask) { if (!task.serviceRoute) return `${progressOf(task)} სისტემა მონიშნულია`; const total = task.serviceRoute.checkpoints.flatMap((checkpoint) => checkpoint.lines).length; return `${progressOf(task)}/${total} სამუშაო`; }
function estimate(task: WorkTask) { return task.systems.flatMap((system) => system.faults).reduce((sum, fault) => sum + fault.quantity * fault.ceilingPrice, 0); }
function formatDue(value: string) { const days = Math.ceil((new Date(value).getTime() - Date.now()) / 86400000); return days <= 0 ? "დღეს" : days === 1 ? "ხვალ" : `${days} დღეში`; }
function relativeDate(value: string) { const minutes = Math.max(1, Math.round((Date.now() - new Date(value).getTime()) / 60000)); return minutes < 60 ? `${minutes} წუთის წინ` : minutes < 1440 ? `${Math.round(minutes / 60)} საათის წინ` : `${Math.round(minutes / 1440)} დღის წინ`; }
