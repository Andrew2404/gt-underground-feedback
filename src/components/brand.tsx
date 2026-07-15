export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`brand-lockup${compact ? " brand-lockup--compact" : ""}`}>
      <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
      <span><strong>GT</strong>{compact ? null : <small>UNDERGROUND</small>}</span>
    </span>
  );
}

