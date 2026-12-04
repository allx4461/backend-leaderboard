import { useEffect, useMemo, useRef, useState } from 'react';
import { useApiResource } from './api.js';
import { decodeEmbeddedReport, getEmbeddedReport } from './embeddedReports.js';
import { formatDate, formatScore, platformName } from './format.js';
import { ResultBreakdown, StatusMessage } from './Results.jsx';
import './case-viewer.css';

const openGuideMessage = 'leaderboard:open-metrics-guide';
const reportSandbox = 'allow-scripts';

function isMissingReport(error) {
  return error?.status === 404 || (error?.status === 422
    && ['report not uploaded', 'report file is missing'].includes(error.detail));
}

function createReportTab(reportUrl) {
  const guideUrl = new URL('#metrics-guide', window.location.href).href;
  const guideTarget = JSON.stringify(guideUrl).replaceAll('<', '\\u003c');
  return URL.createObjectURL(new Blob([
    '<!doctype html><meta charset="utf-8"><title>Отчёт по кейсу</title>',
    '<style>body{margin:0}iframe{display:block;width:100%;height:100dvh;border:0}</style>',
    '<iframe title="Отчёт по кейсу" sandbox="' + reportSandbox + '" src="' + reportUrl + '"></iframe>',
    '<script>const reportFrame = document.querySelector("iframe");',
    'window.addEventListener("message", function (event) {',
    'if (event.source === reportFrame.contentWindow && event.data === ' + JSON.stringify(openGuideMessage) + ') {',
    'window.location.assign(' + guideTarget + ');',
    '}});</script>',
  ], { type: 'text/html' }));
}

function useReportUrls(file) {
  const [attachment, setAttachment] = useState(null);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const isPdf = file.type === 'application/pdf';
    // Keep HTML inside a sandbox when it opens in another tab.
    const tabUrl = isPdf ? url : createReportTab(url);

    setAttachment({ file, url, tabUrl, isPdf });
    return () => {
      URL.revokeObjectURL(url);
      if (tabUrl !== url) URL.revokeObjectURL(tabUrl);
    };
  }, [file]);

  return attachment?.file === file ? attachment : null;
}

function ReportViewer({ report, attachment, frame }) {
  if (attachment && !report.loading && !report.error) {
    return (
      <iframe
        title="Отчёт по кейсу"
        ref={frame}
        src={attachment.url}
        sandbox={attachment.isPdf ? undefined : reportSandbox}
      />
    );
  }

  const missing = isMissingReport(report.error);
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
          <button className="button" onClick={() => onOpenReport(upload)}>Отчёт</button>
        </li>
      ))}
    </ul>
  );
}

export default function CaseDetails({ item, platforms, onClose, onOpenGuide }) {
  const dialog = useRef(null);
  const frame = useRef(null);
  const [tab, setTab] = useState('report');
  const [selection, setSelection] = useState(null);
  const results = platforms.filter(({ id }) => item.platforms[id]);
  const reportOptions = new Map();
  for (const { id, name } of results) {
    const { upload_id: uploadId, tested_on: testedOn } = item.platforms[id];
    if (uploadId == null) continue;
    if (!reportOptions.has(uploadId)) reportOptions.set(uploadId, { names: [], testedOn });
    reportOptions.get(uploadId).names.push(name);
  }

  const reportId = selection?.id ?? reportOptions.keys().next().value ?? null;
  const testedOn = selection?.testedOn ?? reportOptions.get(reportId)?.testedOn;
  const reportPath = reportId != null ? '/api/uploads/' + reportId + '/report' : null;
  const apiReport = useApiResource(reportPath, 'blob');
  const fallback = isMissingReport(apiReport.error) ? getEmbeddedReport(item.id, testedOn) : null;
  const fallbackAsset = useApiResource(fallback?.url);
  const decoded = useMemo(() => decodeEmbeddedReport(fallbackAsset.data), [fallbackAsset.data]);
  const report = fallback ? {
    data: decoded.data,
    error: fallbackAsset.error ?? decoded.error,
    loading: fallbackAsset.loading,
    reload: () => {
      fallbackAsset.reload();
      apiReport.reload();
    },
  } : apiReport;

  const attachment = useReportUrls(report.data);
  const showReportActions = tab === 'report' && attachment && !report.loading && !report.error;
  const historicalReport = reportId != null && !reportOptions.has(reportId);
  const reportLabel = showReportActions ? (fallback?.label ?? formatDate(testedOn)) : null;
  const downloadName = fallback?.file ?? ('report-' + reportId + (attachment?.isPdf ? '.pdf' : '.html'));

  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);

  useEffect(() => {
    function openMetricsGuide(event) {
      const reportWindow = frame.current?.contentWindow;
      if (reportWindow && event.source === reportWindow && event.data === openGuideMessage) {
        onOpenGuide?.();
      }
    }

    window.addEventListener('message', openMetricsGuide);
    return () => window.removeEventListener('message', openMetricsGuide);
  }, [onOpenGuide]);

  function openReport(upload) {
    setSelection({ id: upload.id, testedOn: upload.tested_on });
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
        <button className="button" onClick={() => dialog.current.close()}>Вернуться к сравнению платформ</button>
        <h2 id="case-title">
          {item.public_code || item.id} · {item.title}{reportLabel && ' · ' + reportLabel}
        </h2>
        {showReportActions && (
          <div className="case-viewer-actions">
            <a className="button" href={attachment.tabUrl} target="_blank" rel="noopener">
              Открыть в новой вкладке
            </a>
            <a
              className="button"
              href={attachment.url}
              download={downloadName}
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
            <select value={reportId ?? ''} onChange={(event) => setSelection({ id: Number(event.target.value) })}>
              {historicalReport && <option value={reportId}>№ {reportId}</option>}
              {[...reportOptions].map(([id, { names }]) => (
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
                caseId={item.id}
              />
            ))}
          </div>
        )}
        {tab === 'history' && (
          <CaseHistory caseId={item.id} onOpenReport={openReport} />
        )}
        {tab === 'report' && <ReportViewer report={report} attachment={attachment} frame={frame} />}
      </div>
    </dialog>
  );
}
