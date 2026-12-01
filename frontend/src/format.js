const shortDate = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const monthYear = new Intl.DateTimeFormat('ru-RU', {
  month: 'long', year: 'numeric', timeZone: 'UTC',
});
const numbers = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 1, maximumFractionDigits: 1,
});
const changes = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero',
});
const plurals = new Intl.PluralRules('ru-RU');

export function today() {
  const date = new Date();
  const localTime = date.getTime() - date.getTimezoneOffset() * 60_000;
  return new Date(localTime).toISOString().slice(0, 10);
}

export function dayAfter(date) {
  const next = new Date(date + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

export function formatDate(date) {
  const value = new Date(date + 'T00:00:00Z');
  return Number.isNaN(value.getTime()) ? '—' : shortDate.format(value);
}

export function periodLabel(period, date, data) {
  const value = new Date(date + 'T00:00:00Z');
  if (Number.isNaN(value.getTime())) return 'Выбрать период';

  if (period === 'quarter') {
    const quarter = ['I', 'II', 'III', 'IV'][Math.floor(value.getUTCMonth() / 3)];
    return quarter + ' квартал ' + value.getUTCFullYear();
  }
  if (period === 'month') return monthYear.format(value);
  return data ? formatDate(data.start) + ' — ' + formatDate(data.end) : formatDate(date);
}

export function formatScore(value) {
  return Number.isFinite(value) ? numbers.format(value) : '—';
}

export function formatDelta(value) {
  return Number.isFinite(value) ? changes.format(value) : '—';
}

export function caseCount(count) {
  const word = { one: 'кейс', few: 'кейса', many: 'кейсов' }[plurals.select(count)];
  return count + ' ' + word;
}

export function platformName(id) {
  switch (id) {
    case 'giga': return 'Giga Cowork';
    case 'claude': return 'Claude Cowork';
    default: return id;
  }
}

export function platformList(platforms = []) {
  const known = ['giga', 'claude'].map((id) => [id, { id, name: platformName(id) }]);
  const byId = new Map([...known, ...platforms.map((platform) => [platform.id, platform])]);
  return [...byId.values()];
}
