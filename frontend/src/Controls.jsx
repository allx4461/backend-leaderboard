import { useEffect, useRef } from 'react';
import { dayAfter, periodLabel, today } from './format.js';
import './leaderboard-controls.css';

function Chevron() {
  return (
    <svg className="control-chevron" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2 4.2l4 4 4-4" fill="none" stroke="currentColor"
        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Popover({ trigger, className, children }) {
  const ref = useRef(null);
  const triggerRef = useRef(null);
  const close = () => {
    ref.current.open = false;
    triggerRef.current.focus();
  };

  useEffect(() => {
    const node = ref.current;
    const summary = triggerRef.current;
    const onOutside = (event) => {
      if (node.open && !node.contains(event.target)) node.open = false;
    };
    const onEscape = (event) => {
      if (event.key === 'Escape' && node.open) {
        node.open = false;
        summary.focus();
      }
    };
    document.addEventListener('pointerdown', onOutside);
    node.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      node.removeEventListener('keydown', onEscape);
    };
  }, []);

  return (
    <details className={'leaderboard-control ' + className} ref={ref}>
      <summary className="control-trigger" ref={triggerRef}>
        {trigger}
      </summary>
      <div className="leaderboard-control-panel">{children(close)}</div>
    </details>
  );
}

function quarterOptions(at) {
  const now = today();
  const date = new Date(at + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime())) return [];
  date.setUTCDate(1);
  date.setUTCMonth(Math.floor(date.getUTCMonth() / 3) * 3);

  return [-1, 0, 1].flatMap((offset) => {
    const start = new Date(date);
    start.setUTCMonth(date.getUTCMonth() + offset * 3);
    if (start.getUTCFullYear() < 1 || start.getUTCFullYear() > 9999) return [];
    const value = start.toISOString().slice(0, 10);
    if (offset > 0 && value > now) return [];
    const quarter = start.getUTCMonth() / 3 + 1;
    return [{ at: value, label: 'Q' + quarter + ' ' + start.getUTCFullYear(), selected: offset === 0 }];
  });
}

export function PeriodControl({ query, data, onChange }) {
  const quarters = quarterOptions(query.at);
  const activeQuarter = query.period === 'quarter' && quarters.find((quarter) => quarter.selected);
  const label = activeQuarter?.label ?? periodLabel(query.period, query.at, data);

  return (
    <Popover trigger={<><span>{label}</span><Chevron /></>} className="period-picker">
      {(close) => (
        <>
          {quarters.length > 0 && (
            <ul className="quarter-options" aria-label="Кварталы">
              {quarters.map(({ at, label, selected }) => (
                <li key={at}>
                  <button
                    type="button"
                    aria-current={activeQuarter && selected ? 'date' : undefined}
                    onClick={() => {
                      if (!activeQuarter || !selected) onChange({ period: 'quarter', at });
                      close();
                    }}
                  >
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <details className="period-custom">
            <summary>Другой период<Chevron /></summary>
            <div className="period-custom-fields">
              <label className="field">
                Период
                <select
                  value={query.period}
                  onChange={(event) => onChange({ ...query, period: event.target.value })}
                >
                  <option value="week">Неделя</option>
                  <option value="month">Месяц</option>
                  <option value="quarter">Квартал</option>
                </select>
              </label>
              <label className="field">
                Дата внутри периода
                <input
                  type="date"
                  value={query.at}
                  onChange={(event) => {
                    if (event.target.value) onChange({ ...query, at: event.target.value });
                  }}
                />
              </label>
              <div className="period-nav">
                <button
                  className="button"
                  type="button"
                  disabled={!data}
                  onClick={() => onChange({ ...query, at: data.previous_start })}
                >
                  Предыдущий
                </button>
                <button
                  className="button"
                  type="button"
                  disabled={!data}
                  onClick={() => onChange({ ...query, at: dayAfter(data.end) })}
                >
                  Следующий
                </button>
              </div>
              <button className="button" type="button" onClick={close}>Готово</button>
            </div>
          </details>
        </>
      )}
    </Popover>
  );
}

function FilterOptions({ title, allLabel, options, selected, onChange }) {
  return (
    <details className="filter-options" open>
      <summary><Chevron />{title}</summary>
      <label>
        <input type="checkbox" checked={!selected.length} onChange={() => onChange([])} />
        {allLabel}
      </label>
      {options.map((option) => (
        <label key={option}>
          <input
            type="checkbox"
            checked={selected.includes(option)}
            onChange={(event) => onChange(event.target.checked
              ? [...selected, option]
              : selected.filter((item) => item !== option))}
          />
          {option}
        </label>
      ))}
    </details>
  );
}

export const initialFilters = { industries: [], domains: [] };

export function Filters({ options, filters, onChange }) {
  const count = filters.industries.length + filters.domains.length;
  return (
    <Popover
      trigger={count ? `Фильтры (${count})` : 'Фильтры'}
      className="filter-picker"
    >
      {(close) => (
        <div className="filter-list">
          <FilterOptions
            title="Функциональное направление"
            allLabel="Все направления"
            options={options.domains}
            selected={filters.domains}
            onChange={(domains) => onChange({ ...filters, domains })}
          />
          <FilterOptions
            title="Отрасль"
            allLabel="Все отрасли"
            options={options.industries}
            selected={filters.industries}
            onChange={(industries) => onChange({ ...filters, industries })}
          />
          <div className="filter-actions">
            <button className="filter-action" type="button" onClick={() => onChange(initialFilters)}>
              Сбросить фильтры
            </button>
            <button className="filter-action" type="button" onClick={close}>Готово</button>
          </div>
        </div>
      )}
    </Popover>
  );
}
