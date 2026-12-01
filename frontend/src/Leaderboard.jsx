import { useState } from 'react';
import { useApiResource } from './api.js';
import CaseDetails from './CaseDetails.jsx';
import { Filters, initialFilters, PeriodControl } from './Controls.jsx';
import { caseCount, formatScore, platformList, today } from './format.js';
import { StatusMessage } from './Results.jsx';

function initialQuery() {
  const search = new URLSearchParams(window.location.search);
  const period = search.get('period');
  const at = search.get('at');
  return {
    period: ['week', 'month', 'quarter'].includes(period) ? period : 'quarter',
    at: /^\d{4}-\d{2}-\d{2}$/.test(at ?? '') ? at : today(),
  };
}

function mean(values) {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

function summarize(cases, platforms) {
  return Object.fromEntries(platforms.map(({ id }) => {
    const results = cases.map((item) => item.platforms[id]);
    const scores = results.map((item) => item?.composite).filter(Number.isFinite);
    const deltas = results.map((item) => item?.delta).filter(Number.isFinite);
    return [id, {
      composite: mean(scores),
      n: scores.length,
      delta: mean(deltas),
      compared_n: deltas.length,
    }];
  }));
}

function groupByDomain(cases, platforms, aggregates) {
  const groups = new Map();
  for (const item of cases) {
    if (!groups.has(item.domain)) groups.set(item.domain, []);
    groups.get(item.domain).push(item);
  }

  const sortBy = (first, second) => (second ?? -Infinity) - (first ?? -Infinity);
  return [...groups].map(([name, items]) => ({
    name,
    cases: items.sort((a, b) => sortBy(a.platforms.giga?.composite, b.platforms.giga?.composite)
      || a.title.localeCompare(b.title, 'ru')),
    scores: aggregates?.get(name) ?? summarize(items, platforms),
  })).sort((a, b) => sortBy(a.scores.giga?.composite, b.scores.giga?.composite)
    || a.name.localeCompare(b.name, 'ru'));
}

function sortedOptions(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
}

function MetricCards({ platforms, total }) {
  return (
    <div className="metric-cards">
      {platforms.map(({ id, name }) => {
        const score = total?.[id];
        const changeClass = score?.delta < 0 ? 'negative' : score?.delta > 0 ? 'positive' : '';
        return (
          <article
            className="metric-card panel"
            title="Среднее арифметическое композитов кейсов выбранного периода."
            key={id}
          >
            <h3 className="platform-label" data-platform={id}>{name}</h3>
            <div className="metric-value">
              <div>
                <strong className="score">
                  {Number.isFinite(score?.composite) ? formatScore(score.composite) : 'Нет данных'}
                </strong>
                {Number.isFinite(score?.composite) && <span className="score-scale">/ 100</span>}
              </div>
              <div className={'metric-delta ' + changeClass}>
                {Number.isFinite(score?.delta)
                  ? (score.delta < 0 ? '↓ ' : score.delta > 0 ? '↑ ' : '')
                    + formatScore(Math.abs(score.delta))
                    + ' по ' + score.compared_n
                    + (score.compared_n === 1 ? ' сопоставимому кейсу' : ' сопоставимым кейсам')
                  : Number.isFinite(score?.composite) && 'Нет сопоставимых кейсов'}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

function DomainTable({ groups, platforms, expanded, onToggle, onCase }) {
  return (
    <div className="table-scroll">
      <table className="leaderboard-table" style={{ '--platform-count': platforms.length }}>
        <colgroup>
          <col />
          {platforms.map(({ id }) => <col className="platform-column" key={id} />)}
        </colgroup>
        <thead>
          <tr>
            <th scope="col"><span className="visually-hidden">Домены и кейсы</span></th>
            {platforms.map(({ id, name }) => (
              <th scope="col" className="platform-color" data-platform={id} key={id}>{name}</th>
            ))}
          </tr>
        </thead>
        {groups.map((group, domainIndex) => {
          const open = expanded.has(group.name);
          return (
            <tbody key={group.name}>
              <tr className={'domain-row' + (open ? ' open' : '')} onClick={() => onToggle(group.name)}>
                <th scope="row">
                  <button className="row-button domain-button" aria-expanded={open}>
                    <span className="domain-toggle" aria-hidden="true">{open ? '−' : '+'}</span>
                    <span>
                      {domainIndex + 1}. {group.name}
                      <small>{caseCount(group.cases.length)}</small>
                    </span>
                  </button>
                </th>
                {platforms.map(({ id }) => (
                  <td
                    className="score platform-color"
                    data-platform={id}
                    title="Средний композит кейсов домена."
                    key={id}
                  >
                    {formatScore(group.scores[id]?.composite)}
                  </td>
                ))}
              </tr>
              {open && group.cases.map((item, caseIndex) => (
                <tr className="case-row" key={item.id} onClick={() => onCase(item)}>
                  <th scope="row">
                    <button className="row-button case-button">
                      <span>{domainIndex + 1}.{caseIndex + 1} {item.title}</span>
                      <small>{[item.industry, item.domain].filter(Boolean).join(' · ')}</small>
                    </button>
                  </th>
                  {platforms.map(({ id }) => (
                    <td className="score platform-color" data-platform={id} key={id}>
                      {formatScore(item.platforms[id]?.composite)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

function BenchmarkInfo() {
  return (
    <section className="benchmark-info" id="info">
      <h2>Что такое бенчмарк GigaCowork?</h2>
      <p>
        Бенчмарк GigaCowork — это системная проверка того, как платформа справляется с реальными
        отраслевыми бизнес-задачами ключевых клиентов.
      </p>
      <p>
        Мы берём задачи из практики компаний, подготавливаем необходимые документы и данные,
        описываем ожидаемый результат и проверяем, может ли GigaCowork самостоятельно пройти весь
        рабочий процесс: найти нужную информацию, обработать её, выполнить расчёты, подготовить
        документы и совершить необходимые действия.
      </p>
      <p>
        Бенчмарк оценивает не отдельный ответ модели, а качество работы платформы в целом.
        Важно, чтобы результат был фактически корректным, воспроизводимым и пригодным
        для дальнейшего использования в рабочем процессе.
      </p>
      <details name="benchmark-info">
        <summary>Как работает тестирование?</summary>
        <p>
          Для каждого кейса фиксируются бизнес-задача, входные данные, доступные инструменты,
          ожидаемый результат и критерии проверки. Затем агент получает задачу и самостоятельно
          выполняет её в рабочей среде.
        </p>
        <p>
          Проверяется не только финальный текст ответа. Оценка учитывает созданные файлы,
          содержание таблиц и документов, корректность расчётов, заполнение обязательных полей,
          отправленные сообщения, события в календаре и другие фактические результаты работы агента.
        </p>
        <p>
          Для разных типов задач используются соответствующие показатели: точность и полнота результата,
          воспроизводимость при повторных запусках, устойчивость к фабрикации данных и время выполнения.
          Результаты сводятся в единый профиль качества по направлениям.
        </p>
        <p>
          После каждого прогона фиксируются выявленные проблемы: что именно не сработало,
          при каких условиях возникла ошибка, насколько она критична для пользователя и какая
          гипотеза улучшения может её устранить. Эти наблюдения попадают в реестр дефектов
          и используются для приоритизации бэклога платформы.
        </p>
      </details>
      <details name="benchmark-info">
        <summary>Что дает бенчмарк?</summary>
        <p>
          Для команды разработки бенчмарк превращает обратную связь от клиентов в структурированные
          данные. Вместо общего сообщения о нестабильной работе разработчики получают конкретный
          воспроизводимый сценарий, измеримый дефект и понимание его влияния на бизнес-задачу.
        </p>
        <p>
          Для продукта бенчмарк показывает, какие функции уже работают надёжно, где пользователи
          сталкиваются с ограничениями и какие улучшения дадут наибольший эффект.
        </p>
        <p>
          Для клиентов результатом становятся прикладные решения и MVP, созданные на основе
          реальных сценариев и задач бизнеса.
        </p>
        <p>
          Таким образом, бенчмарк связывает клиентские задачи, разработку, тестирование
          платформы и создание новых продуктовых решений в единый цикл улучшений.
        </p>
      </details>
      <details name="benchmark-info">
        <summary>Полезные ссылки</summary>
        <ul className="benchmark-links" role="list">
          <li><a href="/docs">Документация API</a></li>
          <li><a href="/admin">Управление загрузками</a></li>
        </ul>
      </details>
      <a className="back-link" href="#leaderboard">Назад к лидерборду</a>
    </section>
  );
}

export default function Leaderboard() {
  const [query, setQuery] = useState(initialQuery);
  const [filters, setFilters] = useState(initialFilters);
  const [expanded, setExpanded] = useState(() => new Set());
  const [selectedCase, setSelectedCase] = useState(null);
  const { data, loading, error, reload } = useApiResource('/api/leaderboard?' + new URLSearchParams(query));
  const cases = data?.cases ?? [];
  const platforms = platformList(data?.platforms);
  const matchesIndustry = (item) => !filters.industries.length || filters.industries.includes(item.industry);
  const visible = cases.filter((item) => matchesIndustry(item)
    && (!filters.domains.length || filters.domains.includes(item.domain)));
  const filterOptions = {
    industries: sortedOptions([...cases.map((item) => item.industry), ...filters.industries]),
    domains: sortedOptions([...cases.filter(matchesIndustry).map((item) => item.domain), ...filters.domains]),
  };
  const hasFilters = Boolean(filters.industries.length || filters.domains.length);
  const domainScores = !hasFilters && data
    ? new Map(data.aggregates.domains.map((group) => [group.name, group.platforms]))
    : null;
  const groups = groupByDomain(visible, platforms, domainScores);
  const total = hasFilters ? summarize(visible, platforms) : data?.aggregates.total;
  const allExpanded = groups.length > 0 && groups.every((group) => expanded.has(group.name));

  function changePeriod(next) {
    setQuery(next);
    setExpanded(new Set());
    const address = new URL(window.location.href);
    address.searchParams.set('period', next.period);
    address.searchParams.set('at', next.at);
    window.history.replaceState(null, '', address);
  }

  function toggleDomain(name) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function toggleAll() {
    setExpanded((current) => {
      const next = new Set(current);
      for (const group of groups) {
        if (allExpanded) next.delete(group.name);
        else next.add(group.name);
      }
      return next;
    });
  }

  return (
    <div className="leaderboard-page">
      <header className="hero" id="leaderboard">
        <div className="container">
          <a className="benchmark-link" href="#info">Как работает бенчмарк?</a>
          <p className="eyebrow">Бенчмарк агентных платформ</p>
          <h1>Лидерборд</h1>
          <p className="lead">
            <span>Бенчмарк показывает, насколько хорошо GigaCowork </span>
            <span>решает задачи бизнеса в разных отраслях. Он помогает </span>
            <span>разработчикам выбирать, что улучшить в первую очередь </span>
            <span>с учётом потребностей ключевых клиентов, а команде </span>
            <span>продаж — находить аргументы для переговоров.</span>
          </p>
          <div className="metric-heading">
            <h2 title="Балл платформы — среднее арифметическое композитов кейсов.">Метрики</h2>
            <PeriodControl query={query} data={data} onChange={changePeriod} />
          </div>
          <MetricCards platforms={platforms} total={total} />
        </div>
      </header>

      <main className="container">
        <section className="comparison" aria-busy={loading}>
          <h2>Сравнение платформ</h2>
          <div className="panel comparison-panel">
            <div className="toolbar">
              <Filters options={filterOptions} filters={filters} onChange={setFilters} />
              <button className="button" disabled={!groups.length} onClick={toggleAll}>
                {allExpanded ? 'Свернуть все' : 'Развернуть все'}
              </button>
            </div>
            {loading && <StatusMessage>Загружаем результаты…</StatusMessage>}
            {error && <StatusMessage error={error} onRetry={reload}>Не удалось загрузить результаты.</StatusMessage>}
            {!loading && !error && !groups.length && (
              <StatusMessage>
                {hasFilters && cases.length
                  ? 'Нет кейсов по выбранным фильтрам.'
                  : 'За этот период пока нет опубликованных замеров.'}
              </StatusMessage>
            )}
            {groups.length > 0 && (
              <DomainTable groups={groups} platforms={platforms} expanded={expanded}
                onToggle={toggleDomain} onCase={setSelectedCase} />
            )}
          </div>
        </section>
        <BenchmarkInfo />
      </main>
      {selectedCase && (
        <CaseDetails item={selectedCase} platforms={platforms} onClose={() => setSelectedCase(null)} />
      )}
    </div>
  );
}
