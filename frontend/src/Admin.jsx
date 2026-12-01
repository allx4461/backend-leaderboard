import { useRef, useState } from 'react';
import { api, useApiResource } from './api.js';
import { formatDate, platformName } from './format.js';
import { ResultBreakdown, StatusMessage } from './Results.jsx';

function useAction() {
  const [state, setState] = useState({});
  const running = useRef(false);

  async function run(action, message) {
    if (running.current) return;
    running.current = true;
    setState({ pending: true });
    try {
      await action();
      setState({ message });
    } catch (error) {
      setState({ error });
    } finally {
      running.current = false;
    }
  }

  return { ...state, run };
}

function Feedback({ action }) {
  if (action.error) return <p className="error-detail" role="alert">{action.error.message}</p>;
  if (action.message) return <p className="success-message" role="status">{action.message}</p>;
  return null;
}

function Login({ onLogin }) {
  const action = useAction();
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    action.run(async () => {
      await api('/api/auth/login', {
        method: 'POST',
        json: { username: form.get('username'), password: form.get('password') },
      });
      onLogin();
    });
  }

  return (
    <form className="panel admin-panel login-panel" onSubmit={submit}>
      <h2>Вход администратора</h2>
      <label className="field">
        Логин
        <input name="username" autoComplete="username" required maxLength={128} />
      </label>
      <label className="field">
        Пароль
        <input name="password" type="password" autoComplete="current-password" required maxLength={1024} />
      </label>
      <button className="button primary" disabled={action.pending}>
        {action.pending ? 'Входим…' : 'Войти'}
      </button>
      <Feedback action={action} />
    </form>
  );
}

function CaseEditor() {
  const action = useAction();
  function submit(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const id = values.get('id').trim();
    const company = values.get('company').trim();
    action.run(async () => {
      if (!id) throw new Error('Укажите ID кейса.');
      await api('/api/cases/' + encodeURIComponent(id), {
        method: 'PUT',
        json: {
          public_code: values.get('public_code').trim(),
          title: values.get('title').trim(),
          company: company || null,
          industry: values.get('industry').trim(),
          domain: values.get('domain').trim(),
        },
      });
    }, 'Кейс сохранён.');
  }

  return (
    <form className="panel admin-panel" onSubmit={submit}>
      <h2>Справочник кейсов</h2>
      <div className="form-grid">
        <label className="field">ID кейса<input name="id" placeholder="DEMO-001" required maxLength={64} /></label>
        <label className="field">Публичный код<input name="public_code" required maxLength={64} /></label>
        <label className="field wide">Название<input name="title" required maxLength={256} /></label>
        <label className="field">Отрасль<input name="industry" required maxLength={128} /></label>
        <label className="field">Домен<input name="domain" required maxLength={128} /></label>
        <label className="field wide">Компания<input name="company" maxLength={256} /></label>
      </div>
      <button className="button primary" disabled={action.pending}>Сохранить кейс</button>
      <Feedback action={action} />
    </form>
  );
}

function DraftCreator({ onCreated }) {
  const [source, setSource] = useState('');
  const [fileError, setFileError] = useState(null);
  const action = useAction();

  async function readFile(event) {
    const file = event.target.files[0];
    if (!file) return;
    setFileError(null);
    try {
      setSource(await file.text());
    } catch {
      setFileError('Не удалось прочитать файл.');
    }
  }

  function submit(event) {
    event.preventDefault();
    action.run(async () => {
      let payload;
      try {
        payload = JSON.parse(source.replace(/^\uFEFF/, ''));
      } catch {
        throw new Error('Проверьте синтаксис JSON.');
      }
      const { upload_ids } = await api('/api/uploads', { method: 'POST', json: payload });
      onCreated(upload_ids);
    }, 'Черновики готовы к предпросмотру.');
  }

  return (
    <form className="panel admin-panel" onSubmit={submit}>
      <h2>Новая загрузка</h2>
      <label className="field">
        Файл с результатами
        <input type="file" accept=".json,application/json" onChange={readFile} />
      </label>
      {fileError && <p className="error-detail" role="alert">{fileError}</p>}
      <label className="field">
        JSON в формате v1 или v2
        <textarea value={source} onChange={(event) => setSource(event.target.value)} rows={7} required />
      </label>
      <button className="button primary" disabled={action.pending}>Создать черновик</button>
      <Feedback action={action} />
    </form>
  );
}

function AttachmentForm({ uploadPath, uploadId }) {
  const action = useAction();
  function submit(event) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('file');
    action.run(async () => {
      const extension = file.name.split('.').at(-1).toLowerCase();
      if (!['html', 'htm', 'pdf'].includes(extension)) throw new Error('Выберите HTML или PDF.');
      if (file.size > 50 * 1024 * 1024) throw new Error('Максимальный размер файла — 50 МиБ.');
      await api(uploadPath + '/report', {
        method: 'PUT',
        body: file,
        headers: {
          'Content-Type': extension === 'pdf' ? 'application/pdf' : 'text/html',
          'X-Report-Filename': 'report-' + uploadId + '.' + extension,
        },
      });
    }, 'Файл отчёта сохранён.');
  }

  return (
    <form className="panel admin-panel" onSubmit={submit}>
      <h3>Файл отчёта</h3>
      <label className="field">
        HTML или PDF до 50 МиБ
        <input name="file" type="file" accept=".html,.htm,.pdf,text/html,application/pdf" required />
      </label>
      <button className="button" disabled={action.pending}>Прикрепить файл</button>
      <Feedback action={action} />
    </form>
  );
}

function ManualValueForm({ uploadPath, platforms, directions, onUpdate }) {
  const [platform, setPlatform] = useState(Object.keys(platforms)[0] ?? '');
  const [direction, setDirection] = useState(directions[0].code);
  const action = useAction();
  const platformId = platform.trim();
  const current = platforms[platformId]?.directions?.[direction];

  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const path = uploadPath + '/values/' + encodeURIComponent(platformId)
      + '/' + encodeURIComponent(direction);
    action.run(async () => {
      if (!platformId) throw new Error('Укажите платформу.');
      await api(path, {
        method: 'PUT',
        json: {
          norm: Number(form.get('norm')),
          raw: form.get('raw') === '' ? null : Number(form.get('raw')),
          status: form.get('status'),
          note: form.get('note') || null,
        },
      });
      onUpdate();
    }, 'Значение сохранено.');
  }

  return (
    <form className="panel admin-panel" onSubmit={submit}>
      <h3>Ручное значение</h3>
      <div className="form-grid">
        <label className="field">
          Платформа
          <input
            list="upload-platforms"
            value={platform}
            onChange={(event) => setPlatform(event.target.value)}
            placeholder="giga"
            required
          />
          <datalist id="upload-platforms">
            {Object.keys(platforms).map((id) => <option value={id} key={id}>{platformName(id)}</option>)}
          </datalist>
        </label>
        <label className="field">
          Направление
          <select value={direction} onChange={(event) => setDirection(event.target.value)}>
            {directions.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
      </div>
      <div className="form-grid" key={JSON.stringify([platform, direction])}>
        <label className="field">
          Оценка от 0 до 1
          <input name="norm" type="number" min="0" max="1" step="any" defaultValue={current?.norm} required />
        </label>
        <label className="field">
          Исходное значение
          <input name="raw" type="number" step="any" defaultValue={current?.raw ?? ''} />
        </label>
        <label className="field">
          Статус
          <select name="status" defaultValue={current?.status ?? 'pass'}>
            <option value="pass">Пройдено</option>
            <option value="partial">Частично</option>
            <option value="fail">Не пройдено</option>
            <option value="na">Нет оценки</option>
          </select>
        </label>
        <label className="field">
          Примечание
          <input name="note" maxLength={2000} defaultValue={current?.note ?? ''} />
        </label>
      </div>
      <button className="button" disabled={action.pending}>Сохранить значение</button>
      <Feedback action={action} />
    </form>
  );
}

const uploadStatuses = { draft: 'Черновик', published: 'Опубликовано', replaced: 'Заменено' };

function UploadPreview({ upload, uploadPath, onUpdate }) {
  const action = useAction();
  const platforms = Object.entries(upload.platforms);
  const isDraft = upload.status === 'draft';
  const manualDirections = upload.directions.filter((direction) => direction.manual);
  const publishable = platforms.length > 0 && platforms.every(([, result]) => !result.missing_directions.length);

  function changeStatus(operation, message) {
    action.run(async () => {
      await api(uploadPath + '/' + operation, { method: 'POST' });
      onUpdate();
    }, message);
  }

  return (
    <div className="upload-preview">
      <div className="upload-summary">
        <div>
          <h3>Загрузка #{upload.id}</h3>
          <p className="muted">{upload.case} · {formatDate(upload.tested_on)} · {upload.run_id}</p>
        </div>
        <strong className="status-label">{uploadStatuses[upload.status]}</strong>
      </div>
      {platforms.length ? (
        <div className="result-grid">
          {platforms.map(([id, result]) => (
            <ResultBreakdown key={id} platform={id} result={result} definitions={upload.directions} />
          ))}
        </div>
      ) : <StatusMessage>В загрузке пока нет результатов платформ.</StatusMessage>}
      <div className="admin-grid section-forms">
        {isDraft && manualDirections.length > 0 && (
          <ManualValueForm
            uploadPath={uploadPath}
            platforms={upload.platforms}
            directions={manualDirections}
            onUpdate={onUpdate}
          />
        )}
        <AttachmentForm uploadPath={uploadPath} uploadId={upload.id} />
      </div>
      {isDraft && (
        <div className="workflow">
          <button
            className="button primary"
            disabled={action.pending || !publishable}
            onClick={() => changeStatus('publish', 'Загрузка опубликована.')}
          >
            Опубликовать
          </button>
          {!publishable && <p className="muted">Для публикации заполните все направления каждой платформы.</p>}
        </div>
      )}
      {upload.status === 'replaced' && (
        <button
          className="button"
          disabled={action.pending}
          onClick={() => changeStatus('rollback', 'Версия восстановлена.')}
        >
          Восстановить публикацию
        </button>
      )}
      <Feedback action={action} />
    </div>
  );
}

function UploadManager({ uploadId, createdIds, onSelect }) {
  const uploadPath = uploadId ? '/api/uploads/' + uploadId : null;
  const { data, loading, error, reload } = useApiResource(uploadPath && uploadPath + '/preview');

  function submit(event) {
    event.preventDefault();
    const id = new FormData(event.currentTarget).get('uploadId');
    if (id === uploadId) reload();
    else onSelect(id);
  }

  return (
    <section className="panel admin-panel">
      <h2>Управление загрузкой</h2>
      <form className="upload-search" onSubmit={submit}>
        <label className="field">
          ID загрузки
          <input name="uploadId" type="number" min="1" step="1" defaultValue={uploadId ?? ''} key={uploadId} required />
        </label>
        <button className="button">Открыть</button>
      </form>
      {createdIds.length > 0 && (
        <div className="upload-ids" aria-label="Созданные загрузки">
          {createdIds.map((id) => (
            <button
              className="button"
              aria-pressed={uploadId === id}
              key={id}
              onClick={() => uploadId === id ? reload() : onSelect(id)}
            >
              #{id}
            </button>
          ))}
        </div>
      )}
      {loading && !data && <StatusMessage>Загружаем предпросмотр…</StatusMessage>}
      {error && <StatusMessage error={error} onRetry={reload}>Не удалось открыть загрузку.</StatusMessage>}
      {data && <UploadPreview key={data.id} upload={data} uploadPath={uploadPath} onUpdate={reload} />}
    </section>
  );
}

function AdminWorkspace() {
  const [uploadId, setUploadId] = useState(null);
  const [createdIds, setCreatedIds] = useState([]);
  function rememberDrafts(ids) {
    const strings = ids.map(String);
    setCreatedIds((previous) => [...new Set([...strings, ...previous])]);
    setUploadId(strings[0] ?? null);
  }

  return (
    <div className="admin-workspace">
      <div className="admin-grid">
        <CaseEditor />
        <DraftCreator onCreated={rememberDrafts} />
      </div>
      <UploadManager uploadId={uploadId} createdIds={createdIds} onSelect={setUploadId} />
    </div>
  );
}

export default function Admin() {
  const { data: user, loading, error, reload } = useApiResource('/api/auth/me');
  const logout = useAction();
  function signOut() {
    logout.run(async () => {
      await api('/api/auth/logout', { method: 'POST' });
      reload();
    });
  }

  return (
    <main className="container admin">
      <header className="admin-header">
        <div>
          <a className="button" href="/">Лидерборд</a>
          <h1>Управление лидербордом</h1>
        </div>
        {user && !loading && (
          <div className="admin-session">
            <span>{user.username}</span>
            <button className="button" onClick={signOut} disabled={logout.pending}>Выйти</button>
          </div>
        )}
      </header>
      <Feedback action={logout} />
      {loading && <StatusMessage>Проверяем сессию…</StatusMessage>}
      {error?.status === 401 && <Login onLogin={reload} />}
      {error && error.status !== 401 && (
        <StatusMessage error={error} onRetry={reload}>Не удалось проверить сессию.</StatusMessage>
      )}
      {user && !loading && <AdminWorkspace />}
    </main>
  );
}
