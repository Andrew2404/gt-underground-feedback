export function formatNumber(value: number, decimals = 0) {
  const safe = Number.isFinite(value) ? value : 0;
  const [whole, fraction] = safe.toFixed(decimals).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

