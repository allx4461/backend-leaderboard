import { useEffect, useState } from 'react';

const messages = {
  'authentication required': 'Войдите как администратор.',
  'invalid username or password': 'Неверный логин или пароль.',
  'session expired': 'Сессия истекла. Войдите снова.',
  'upload not found': 'Загрузка с таким ID не найдена.',
  'report not uploaded': 'Файл отчёта ещё не прикреплён.',
  'report file is missing': 'Файл отчёта отсутствует в хранилище.',
  'report is available only for published uploads': 'Файл доступен после публикации загрузки.',
};

class ApiError extends Error {
  constructor(status, detail) {
    super(messages[detail] ?? detail);
    this.status = status;
    this.detail = detail;
  }
}

export async function api(path, { json, responseType, ...options } = {}) {
  const headers = new Headers(options.headers);
  if (json !== undefined) {
    headers.set('Content-Type', 'application/json');
    options.body = JSON.stringify(json);
  }

  const response = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...options,
    headers,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    let detail = body?.detail;
    if (Array.isArray(detail)) {
      detail = detail.slice(0, 5).map((error) =>
        [error.loc?.join('.'), error.msg].filter(Boolean).join(' — '),
      ).join('\n');
    }
    throw new ApiError(
      response.status,
      detail || 'Запрос завершился с кодом ' + response.status + '.',
    );
  }

  if (response.status === 204) return null;
  return responseType === 'blob' ? response.blob() : response.json();
}

export function useApiResource(path, responseType) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api(path, { signal: controller.signal, responseType })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ path, responseType, attempt, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ path, responseType, attempt, error });
      });
    return () => controller.abort();
  }, [path, responseType, attempt]);

  const cached = result?.path === path && result?.responseType === responseType ? result : null;
  const current = cached?.attempt === attempt ? cached : null;
  return {
    data: cached?.data,
    error: current?.error,
    loading: Boolean(path && !current),
    reload: () => setAttempt((value) => value + 1),
  };
}
