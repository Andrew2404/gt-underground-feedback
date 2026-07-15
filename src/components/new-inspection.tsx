"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Building2, CheckCircle2, MapPin, Search, Sparkles, X } from "lucide-react";
import { Brand } from "@/components/brand";
import type { WorkTask } from "@/lib/app-types";
import type { LocationOption } from "@/lib/server/state-store";

export function NewInspection({ locations }: { locations: LocationOption[] }) {
  const [query, setQuery] = useState("");
  const [district, setDistrict] = useState("ყველა");
  const [selected, setSelected] = useState<LocationOption>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const districts = useMemo(() => ["ყველა", ...Array.from(new Set(locations.map((location) => location.district)))], [locations]);
  const filtered = locations.filter((location) => {
    const text = `${location.district} ${location.street} ${location.address} ${location.landmark || ""}`.toLowerCase();
    return (district === "ყველა" || location.district === district) && text.includes(query.toLowerCase());
  });

  async function create() {
    if (!selected) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/tasks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ locationId: selected.id }) });
      const result = await response.json() as { task?: WorkTask; error?: string };
      if (!response.ok || !result.task) throw new Error(result.error || "შემოწმება ვერ შეიქმნა");
      window.location.assign(`/app/tasks/${result.task.id}`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "შემოწმება ვერ შეიქმნა"); setBusy(false); }
  }

  return <div className="new-page"><header className="task-topbar"><Link className="task-back" href="/app"><ArrowLeft size={21} /><span>სამუშაოები</span></Link><Brand compact /><span /></header><main className="new-layout"><section className="location-browser"><div className="new-heading"><span className="eyebrow">საველე ინიციატივა</span><h1>ახალი შემოწმება</h1><p>იპოვეთ ლოკაცია. რაიონი, ქუჩა და სისტემების რაოდენობა ავტომატურად მიებმება.</p></div><div className="location-search"><Search size={20} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="მისამართი, ქუჩა ან ობიექტი" autoFocus />{query ? <button onClick={() => setQuery("")}><X size={18} /></button> : null}</div><div className="district-chips">{districts.map((item) => <button className={district === item ? "is-active" : ""} onClick={() => setDistrict(item)} key={item}>{item}</button>)}</div><div className="location-count">ნაპოვნია {filtered.length} ლოკაცია</div><div className="location-list">{filtered.map((location) => <button className={selected?.id === location.id ? "is-selected" : ""} key={location.id} onClick={() => setSelected(location)}><span className="location-pin"><MapPin size={20} /></span><span><strong>{location.address}</strong><small>{location.district} · {location.street}{location.landmark ? ` · ${location.landmark}` : ""}</small></span><span className="systems-count">{location.totalSystems}<small>სისტემა</small></span>{selected?.id === location.id ? <CheckCircle2 size={21} className="selected-check" /> : <ArrowRight size={19} />}</button>)}</div></section><aside className="location-confirm">{selected ? <div className="selected-location-card"><span className="selected-map-art"><i /><i /><span><MapPin size={25} /></span></span><span className="eyebrow">არჩეული ლოკაცია</span><h2>{selected.address}</h2><p>{selected.landmark || "ორიენტირი მითითებული არ არის"}</p><dl><div><dt>რაიონი</dt><dd>{selected.district}</dd></div><div><dt>ქუჩა</dt><dd>{selected.street}</dd></div><div><dt>სისტემები</dt><dd>{selected.totalSystems}</dd></div></dl>{error ? <div className="form-error">{error}</div> : null}<button className="button button--primary button--large button--full" onClick={() => void create()} disabled={busy}>{busy ? <span className="spinner" /> : <Sparkles size={19} />}{busy ? "იქმნება…" : "შემოწმების შექმნა"}</button><small className="create-note">სამუშაო ჯერ მხოლოდ GT სერვისში შეიქმნება. გაგზავნამდე თავისუფლად შეგიძლიათ მონახაზის შენახვა.</small></div> : <div className="select-location-empty"><span><Building2 size={28} /></span><h2>აირჩიეთ ლოკაცია</h2><p>მარცხნივ მოძებნეთ მისამართი, რომ ნახოთ სამუშაოს მოკლე სურათი.</p></div>}</aside></main></div>;
}

