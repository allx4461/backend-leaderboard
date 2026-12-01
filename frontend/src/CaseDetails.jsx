import { useEffect, useRef, useState } from 'react';
import { useApiResource } from './api.js';
import { formatDate, formatScore, platformName } from './format.js';
import { ResultBreakdown, StatusMessage } from './Results.jsx';
import './case-viewer.css';

function useReportUrls(file) {
  const [attachment, setAttachment] = useState(null);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const isPdf = file.type === 'application/pdf';
    // Keep HTML inside a sandbox when it opens in another tab.
    const tabUrl = isPdf ? url : URL.createObjectURL(new Blob([
      '<!doctype html><meta charset="utf-8"><title>Отчёт по кейсу</title>',
      '<style>body{margin:0}iframe{display:block;width:100%;height:100dvh;border:0}</style>',
      '<iframe title="Отчёт по кейсу" sandbox="allow-scripts" src="' + url + '"></iframe>',
    ], { type: 'text/html' }));

    setAttachment({ file, url, tabUrl, isPdf });
    return () => {
      URL.revokeObjectURL(url);
      if (tabUrl !== url) URL.revokeObjectURL(tabUrl);
    };
  }, [file]);

  return attachment?.file === file ? attachment : null;
}

function ReportViewer({ report, attachment }) {
  if (attachment && !report.loading && !report.error) {
    return (
      <iframe
        title="Отчёт по кейсу"
        src={attachment.url}
        sandbox={attachment.isPdf ? undefined : 'allow-scripts'}
      />
    );
  }

  const missing = report.error?.status === 404 || report.error?.status === 422;
  return (
    <div className="case-viewer-message">
      {report.error ? (
        <StatusMessage error={report.error} onRetry={report.reload}>
          {missing ? 'Отчёт не найден' : 'Отчёт недоступен'}
        </StatusMessage>
      ) : (
        <StatusMessage>
          {report.loading || report.data ? 'Загружаем отчёт…' : 'Отчёт не найден'}
        </StatusMessage>
      )}
    </div>
  );
}

function CaseHistory({ caseId, onOpenReport }) {
  const path = '/api/cases/' + encodeURIComponent(caseId) + '/history';
  const { data, loading, error, reload } = useApiResource(path);

  if (loading) return <StatusMessage>Загружаем историю…</StatusMessage>;
  if (error) return <StatusMessage error={error} onRetry={reload}>История недоступна.</StatusMessage>;
  if (!data?.uploads.length) return <StatusMessage>Опубликованных замеров пока нет.</StatusMessage>;

  return (
    <ul className="history-list">
      {[...data.uploads].reverse().map((upload) => (
        <li key={upload.id}>
          <div>
            <strong>{formatDate(upload.tested_on)}</strong>
            <ul className="history-scores">
              {Object.entries(upload.platforms).map(([id, result]) => (
                <li key={id}>
                  {platformName(id)} · {formatScore(result.composite)}
                  {result.tested_on !== upload.tested_on && ' · ' + formatDate(result.tested_on)}
                </li>
              ))}
            </ul>
          </div>
          <button className="button" onClick={() => onOpenReport(upload.id)}>Отчёт</button>
        </li>
      ))}
    </ul>
  );
}

export default function CaseDetails({ item, platforms, onClose }) {
  const dialog = useRef(null);
  const [tab, setTab] = useState('report');
  const results = platforms.filter(({ id }) => item.platforms[id]);
  const reportOptions = new Map();
  for (const { id, name } of results) {
    const uploadId = item.platforms[id].upload_id;
    if (uploadId == null) continue;
    if (!reportOptions.has(uploadId)) reportOptions.set(uploadId, []);
    reportOptions.get(uploadId).push(name);
  }

  const [reportId, setReportId] = useState(() => reportOptions.keys().next().value ?? null);
  const reportPath = tab === 'report' && reportId != null
    ? '/api/uploads/' + reportId + '/report'
    : null;
  const report = useApiResource(reportPath, 'blob');
  const attachment = useReportUrls(report.data);
  const showReportActions = tab === 'report' && attachment && !report.loading && !report.error;
  const historicalReport = reportId != null && !reportOptions.has(reportId);

  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);

  function openReport(id) {
    setReportId(id);
    setTab('report');
  }

  return (
    <dialog
      className="case-viewer"
      ref={dialog}
      onClose={onClose}
      aria-labelledby="case-title"
    >
      <header className="case-viewer-header">
        <button className="button" onClick={() => dialog.current.close()}>Назад к лидерборду</button>
        <h2 id="case-title">{item.public_code || item.id} · {item.title}</h2>
        {showReportActions && (
          <div className="case-viewer-actions">
            <a className="button" href={attachment.tabUrl} target="_blank" rel="noopener">
              Открыть в новой вкладке
            </a>
            <a
              className="button"
              href={attachment.url}
              download={'report-' + reportId + (attachment.isPdf ? '.pdf' : '.html')}
            >
              Скачать отчёт
            </a>
          </div>
        )}
      </header>
      <nav className="case-viewer-nav" aria-label="Данные кейса">
        <button className="button" aria-pressed={tab === 'report'} onClick={() => setTab('report')}>
          Отчёт
        </button>
        <button className="button" aria-pressed={tab === 'results'} onClick={() => setTab('results')}>
          Результаты
        </button>
        <button className="button" aria-pressed={tab === 'history'} onClick={() => setTab('history')}>
          История
        </button>
        {tab === 'report' && (reportOptions.size > 1 || historicalReport) && (
          <label className="case-viewer-upload field">
            Замер
            <select value={reportId ?? ''} onChange={(event) => setReportId(Number(event.target.value))}>
              {historicalReport && <option value={reportId}>№ {reportId}</option>}
              {[...reportOptions].map(([id, names]) => (
                <option key={id} value={id}>{names.join(', ')}</option>
              ))}
            </select>
          </label>
        )}
      </nav>
      <div className={'case-viewer-body' + (tab === 'report' ? ' case-viewer-body--report' : '')}>
        {tab === 'results' && (
          <div className="result-grid">
            {results.map(({ id }) => (
              <ResultBreakdown
                key={id}
                platform={id}
                result={item.platforms[id]}
                definitions={item.platforms[id].direction_definitions}
              />
            ))}
          </div>
        )}
        {tab === 'history' && (
          <CaseHistory caseId={item.id} onOpenReport={openReport} />
        )}
        {tab === 'report' && <ReportViewer report={report} attachment={attachment} />}
      </div>
    </dialog>
  );
}
