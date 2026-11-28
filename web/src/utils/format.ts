export function shortId(uuid: string): string {
  return `#${uuid.slice(0, 8)}`;
}

const DATE_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
});

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) {
    return '-';
  }
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    return iso;
  }
  return DATE_FMT.format(new Date(ms));
}
