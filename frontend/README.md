# Фронтенд лидерборда

## Запуск через Docker Compose

Команду запуска выполните из корня репозитория.

```bash
ADMIN_USERNAME=admin ADMIN_PASSWORD='ваш-пароль' docker compose up --build
```

- [Лидерборд](http://127.0.0.1:8081/)
- [Управление загрузками](http://127.0.0.1:8081/admin)
- [Swagger UI](http://127.0.0.1:8081/docs)

`ADMIN_USERNAME` и `ADMIN_PASSWORD` можно задать в `.env` рядом с `compose.yaml`. Для публичного просмотра достаточно `docker compose up --build`. Порт по умолчанию — 8081, его можно сменить через `LEADERBOARD_PORT`. SQLite и файлы отчётов хранятся в Docker-томе `leaderboard-data`.

Новая база пуста. Чтобы опубликовать результат, войдите на `/admin` и создайте черновик из JSON. В каждой записи укажите ID кейса (`case`), его название (`title`), отрасль (`industry`) и домен (`domain`). Если нужно, заполните ручные направления и прикрепите отчёт в HTML или PDF, затем нажмите «Опубликовать». На лидерборде выберите период, в который попадает дата замера.

### JSON для кейса `DEMO-001`

```json
{
  "format": "v2",
  "case": "DEMO-001",
  "title": "Проверка ссылок",
  "industry": "Транспорт",
  "domain": "Логистика",
  "tested_on": "2026-11-13",
  "run_id": "demo-1",
  "platforms": {"giga": 71.4, "claude": 74.7}
}
```

## Разработка

По умолчанию Vite подключается к FastAPI на порту 8000. При отдельном запуске API смотрите [инструкции бэкенда](../backend/README.md).

### Команды из папки `frontend`

```bash
npm ci
npm run dev
```

Для другого адреса задайте `LEADERBOARD_API_URL` при запуске Vite. Например, `LEADERBOARD_API_URL=http://127.0.0.1:8081 npm run dev` подключит фронтенд к API из Compose. Production-сборка запускается через `npm run build`.
