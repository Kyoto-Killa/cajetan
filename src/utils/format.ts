export function fmtUsd(n: number | null | undefined, decimals?: number): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const d =
    decimals !== undefined
      ? decimals
      : Math.abs(n) > 0 && Math.abs(n) < 1
        ? 5
        : 2;
  return (
    '$' +
    n.toLocaleString('en-US', {
      minimumFractionDigits: d,
      maximumFractionDigits: d,
    })
  );
}

export function fmtSignedUsd(n: number | null | undefined, decimals?: number): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const sign = n >= 0 ? '+' : '−';
  return `${sign}${fmtUsd(Math.abs(n), decimals)}`;
}

export function fmtPct(n: number | null | undefined, decimals = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `${(n * 100).toFixed(decimals)}%`;
}

export function fmtSignedPct(n: number | null | undefined, decimals = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const sign = n >= 0 ? '+' : '−';
  return `${sign}${(Math.abs(n) * 100).toFixed(decimals)}%`;
}

export function fmtCents(n: number | null | undefined, decimals = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `${(n * 100).toFixed(decimals)}¢`;
}

export function fmtSignedCents(n: number | null | undefined, decimals = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const sign = n >= 0 ? '+' : '−';
  return `${sign}${(Math.abs(n) * 100).toFixed(decimals)}¢`;
}

export function fmtCountdown(closeTimeSec: number | null, nowSec: number): string {
  if (!closeTimeSec) return '—';
  const rem = Math.max(0, Math.floor(closeTimeSec - nowSec));
  const m = Math.floor(rem / 60);
  const s = rem % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtTime(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function fmtTimeWithSec(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}
