import { formatDate, formatDelta, formatScore, platformName } from './format.js';

const statuses = {
  pass: 'Пройдено',
  partial: 'Частично',
  fail: 'Не пройдено',
  na: '—',
};

const updatedCriterionNames = new Map([
  ['MGN-001', new Map([
    ['Коррекция реквизитов', 'Насколько правильно платформа исправила реквизиты документа'],
  ])],
  ['SBER-003', new Map([
    ['Дедупликация внутри кейса', 'Дедупликация внутри задачи'],
    ['Пересечение кандидатов между кейсами', 'Пересечение кандидатов между задачами'],
  ])],
]);

export function ResultBreakdown({ platform, result, definitions, caseId }) {
  const updatedNames = updatedCriterionNames.get(caseId);
  return (
    <article className="result panel">
      <div className="result-heading">
        <div>
          <h3 className="platform-color" data-platform={platform}>{platformName(platform)}</h3>
          <p className="muted">{formatDate(result.tested_on)}</p>
        </div>
        <div className="result-score">
          <strong className="score platform-color" data-platform={platform}>
            {formatScore(result.composite)}
          </strong>
          {Number.isFinite(result.delta) && <span>{formatDelta(result.delta)} п.</span>}
        </div>
      </div>
      {result.etalon_changed && <p className="muted">Версия эталона изменилась.</p>}
      {result.completion === 'incomplete' && <p className="muted">В замере есть треки без прогонов.</p>}
      <div className="table-scroll">
        <table className="details-table">
          <thead>
            <tr>
              <th scope="col">Направление</th>
              <th scope="col">Вес</th>
              <th scope="col">Балл из 100</th>
              <th scope="col">Статус</th>
            </tr>
          </thead>
          <tbody>
            {definitions.map((direction) => {
              const value = result.directions[direction.code];
              return (
                <tr key={direction.code}>
                  <th scope="row">
                    {updatedNames?.get(direction.name) ?? direction.name}
                    <span className="cell-caption">{direction.metric}</span>
                    {value?.note && <span className="cell-caption">{value.note}</span>}
                  </th>
                  <td>{formatScore(direction.weight * 100)}%</td>
                  <td>{value ? formatScore(value.norm * 100) : '—'}</td>
                  <td>{value ? statuses[value.status] ?? value.status : 'Ожидает значения'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </article>
  );
}

export function StatusMessage({ error, children, onRetry }) {
  return (
    <div className={error ? 'notice error' : 'notice'} role={error ? 'alert' : 'status'}>
      <div>{children}</div>
      {error && <p className="error-detail">{error.message}</p>}
      {onRetry && <button className="button" onClick={onRetry}>Повторить</button>}
    </div>
  );
}
