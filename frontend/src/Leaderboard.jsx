import { useEffect, useMemo, useState } from 'react';
import { useApiResource } from './api.js';
import BenchmarkInfo, { revealBenchmarkSection } from './BenchmarkInfo.jsx';
import CaseDetails from './CaseDetails.jsx';
import { Filters, initialFilters, PeriodControl } from './Controls.jsx';
import { formatScore, periodLabel, platformList, taskCount, today } from './format.js';
import { StatusMessage } from './Results.jsx';
import ScoreHelp from './ScoreHelp.jsx';

const domainNames = new Map([
  ['HR', 'Работа с персоналом'],
  ['Юридическая функция', 'Юридическая работа'],
]);
const industryNames = new Map([
  ['Ретейл', 'Розничная торговля'],
  ['АПК', 'Агропромышленный комплекс (АПК)'],
]);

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

function groupByDomain(cases, platforms) {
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
    scores: summarize(items, platforms),
  })).sort((a, b) => sortBy(a.scores.giga?.composite, b.scores.giga?.composite)
    || a.name.localeCompare(b.name, 'ru'));
}

function sortedOptions(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
}

function matchesIndustry(item, industries) {
  return !industries.length || industries.includes(item.industry);
}

function availableDomains(cases, industries) {
  return sortedOptions(cases.filter((item) => matchesIndustry(item, industries)).map((item) => item.domain));
}

function availableFilters(cases, filters) {
  const industries = filters.industries.filter((name) => cases.some((item) => item.industry === name));
  const options = availableDomains(cases, industries);
  const domains = filters.domains.filter((name) => options.includes(name));
  return industries.length === filters.industries.length && domains.length === filters.domains.length
    ? filters
    : { industries, domains };
}

function MetricCards({ platforms, total, data }) {
  const currentPeriod = data && periodLabel(data.period, data.start, data);
  const previousPeriod = data && periodLabel(data.period, data.previous_start, {
    start: data.previous_start,
    end: data.previous_end,
  });
  return (
    <div className="metric-cards">
      {platforms.map(({ id, name }) => {
        const score = total?.[id];
        const changeClass = score?.delta < 0 ? 'negative' : score?.delta > 0 ? 'positive' : '';
        return (
          <article className="metric-card panel" key={id}>
            <h3 className="platform-label" data-platform={id}>{name}</h3>
            <div className="metric-value">
              <div>
                {Number.isFinite(score?.composite) ? (
                  <ScoreHelp
                    label={name + ' · ' + formatScore(score.composite) + ' из 100'}
                    description={(
                      <p>
                        <strong>Агрегированный скор по платформе {name}.</strong> Среднее арифметическое
                        скоров по всем протестированным задачам. Каждая задача имеет одинаковый вес.
                      </p>
                    )}
                  >
                    <strong className="score">{formatScore(score.composite)}</strong>
                    <span className="score-scale">/ 100</span>
                  </ScoreHelp>
                ) : <strong className="score">Нет данных</strong>}
              </div>
              <div className={'metric-delta ' + changeClass}>
                {Number.isFinite(score?.delta) ? (
                  <ScoreHelp
                    label={'Изменение скора ' + name}
                    description={(
                      <>
                        <p><strong>{score.delta < 0 ? 'Снижение' : 'Рост'} на {formatScore(Math.abs(score.delta))} балла.</strong></p>
                        <p>
                          Сравниваем агрегированный скор по платформе по одним и тем же задачам
                          за {previousPeriod} и {currentPeriod}. Число задач в сравнении — {score.compared_n}.
                        </p>
                      </>
                    )}
                  >
                    {score.delta < 0 ? '↓ ' : '↑ '}{formatScore(Math.abs(score.delta))}
                  </ScoreHelp>
                ) : Number.isFinite(score?.composite) && 'Нет задач с оценками за оба периода.'}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

function DomainTable({ groups, platforms, expanded, onToggle, onCase }) {
  const taskScoreDescription = (
    <>
      <p><strong>Скор по задаче.</strong> Средневзвешенный результат по критериям оценки.</p>
      <p>Скор = 100 × Σ (Nᵢ × Весᵢ)</p>
      <p>
        <a
          href="#testing"
          onClick={(event) => {
            event.preventDefault();
            revealBenchmarkSection('testing');
          }}
        >
          Детали в разделе «Как работает тестирование?»
        </a>
      </p>
    </>
  );
  return (
    <div className="table-scroll">
      <table className="leaderboard-table" style={{ '--platform-count': platforms.length }}>
        <colgroup>
          <col />
          {platforms.map(({ id }) => <col className="platform-column" key={id} />)}
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Функциональные направления</th>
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
                  <button className="row-button domain-button" type="button" aria-expanded={open}>
                    <span className="domain-toggle" aria-hidden="true"><i /></span>
                    <span>
                      {domainIndex + 1}. {group.name}
                      <small>{taskCount(group.cases.length)}</small>
                    </span>
                  </button>
                </th>
                {platforms.map(({ id, name }) => (
                  <td className="score platform-color" data-platform={id} key={id}>
                    {Number.isFinite(group.scores[id]?.composite) ? (
                      <ScoreHelp
                        label={name + ' · ' + group.name + ' · ' + formatScore(group.scores[id].composite)}
                        description={<p>Агрегированный скор по функциональному направлению «{group.name}».</p>}
                      >
                        {formatScore(group.scores[id].composite)}
                      </ScoreHelp>
                    ) : '—'}
                  </td>
                ))}
              </tr>
              {open && group.cases.map((item, caseIndex) => (
                <tr className="case-row" key={item.id} onClick={() => onCase(item)}>
                  <th scope="row">
                    <div className="case-label">
                      <div className="case-title">
                        <strong>{domainIndex + 1}.{caseIndex + 1} {item.title}</strong>
                        <button
                          className="report-button"
                          type="button"
                          aria-label={'Перейти к отчету по задаче «' + item.title + '»'}
                        >
                          Перейти к отчету
                        </button>
                      </div>
                      <small>Отрасль: {item.industry || 'не указана'}</small>
                    </div>
                  </th>
                  {platforms.map(({ id, name }) => (
                    <td className="score platform-color" data-platform={id} key={id}>
                      {Number.isFinite(item.platforms[id]?.composite) ? (
                        <ScoreHelp
                          label={name + ' · скор по задаче ' + formatScore(item.platforms[id].composite)}
                          description={taskScoreDescription}
                        >
                          {formatScore(item.platforms[id].composite)}
                        </ScoreHelp>
                      ) : '—'}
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

export default function Leaderboard() {
  const [query, setQuery] = useState(initialQuery);
  const [filters, setFilters] = useState(initialFilters);
  const [expanded, setExpanded] = useState(() => new Set());
  const [selectedCase, setSelectedCase] = useState(null);
  const { data, loading, error, reload } = useApiResource('/api/leaderboard?' + new URLSearchParams(query));
  const cases = useMemo(() => (data?.cases ?? []).map((item) => ({
    ...item,
    domain: domainNames.get(item.domain) ?? item.domain,
    industry: industryNames.get(item.industry) ?? item.industry,
  })), [data]);
  const platforms = platformList(data?.platforms);
  const activeFilters = data ? availableFilters(cases, filters) : filters;
  const visible = cases.filter((item) => matchesIndustry(item, activeFilters.industries)
    && (!activeFilters.domains.length || activeFilters.domains.includes(item.domain)));
  const filterOptions = {
    industries: sortedOptions(cases.map((item) => item.industry)),
    domains: availableDomains(cases, activeFilters.industries),
  };
  const hasFilters = Boolean(activeFilters.industries.length || activeFilters.domains.length);
  const groups = groupByDomain(visible, platforms);
  const total = hasFilters ? summarize(visible, platforms) : data?.aggregates.total;
  const allExpanded = groups.length > 0 && groups.every((group) => expanded.has(group.name));

  useEffect(() => {
    if (data) setFilters((current) => availableFilters(cases, current));
  }, [cases, data]);

  useEffect(() => {
    const section = window.location.hash;
    if (section === '#metrics-guide' || section === '#testing') revealBenchmarkSection(section.slice(1));
  }, []);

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
            Бенчмарк оценивает, насколько эффективно GigaCowork решает типовые бизнес-задачи.
            Лидерборд помогает компаниям оценить потенциал платформ для оптимизации процессов,
            разработчикам — определить приоритеты улучшений, а бизнес-командам — выбрать
            сценарии применения с наибольшей практической ценностью.
          </p>
          <div className="metric-heading">
            <h2>Агрегированный скор</h2>
            <PeriodControl query={query} data={data} onChange={changePeriod} />
          </div>
          <MetricCards platforms={platforms} total={total} data={data} />
        </div>
      </header>

      <main className="container">
        <section className="comparison" id="comparison" aria-busy={loading}>
          <h2>Сравнение платформ</h2>
          <div className="toolbar">
            <Filters
              options={filterOptions}
              filters={activeFilters}
              onChange={(next) => setFilters(data ? availableFilters(cases, next) : next)}
            />
            <button className="button" disabled={!groups.length} onClick={toggleAll}>
              {allExpanded ? 'Скрыть все задачи' : 'Показать все задачи'}
            </button>
          </div>
          <div className="panel comparison-panel">
            {loading && <StatusMessage>Загружаем результаты…</StatusMessage>}
            {error && <StatusMessage error={error} onRetry={reload}>Не удалось загрузить результаты.</StatusMessage>}
            {!loading && !error && !groups.length && (
              <StatusMessage>
                {hasFilters && cases.length
                  ? 'По выбранным фильтрам задач нет.'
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
        <CaseDetails
          item={selectedCase}
          platforms={platforms}
          onClose={() => setSelectedCase(null)}
          onOpenGuide={() => {
            setSelectedCase(null);
            requestAnimationFrame(() => revealBenchmarkSection('metrics-guide'));
          }}
        />
      )}
    </div>
  );
}
