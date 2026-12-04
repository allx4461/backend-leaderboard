import mapping from './assets/reports/mapping.json';

const assets = import.meta.glob('./assets/reports/*-*.json', {
  eager: true,
  import: 'default',
  query: '?url',
});

export function getEmbeddedReport(caseId, testedOn) {
  if (!Object.hasOwn(mapping, caseId)) return null;

  const entry = mapping[caseId];
  const date = new Date(testedOn + 'T00:00:00Z');
  const quarter = 'Q' + (Math.floor(date.getUTCMonth() / 3) + 1) + ' ' + date.getUTCFullYear();
  const selected = entry.quarters[quarter] ?? entry.default;
  const url = assets['./assets/reports/' + selected.key.replaceAll(' ', '-') + '.json'];

  return { ...selected, url };
}

export function decodeEmbeddedReport(content) {
  if (content == null) return {};

  try {
    const bytes = Uint8Array.from(atob(content), (character) => character.charCodeAt(0));
    return { data: new Blob([bytes], { type: 'text/html;charset=utf-8' }) };
  } catch {
    return { error: new Error('Встроенный файл отчёта повреждён.') };
  }
}
