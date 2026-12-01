FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    LEADERBOARD_DB=/data/leaderboard.db \
    LEADERBOARD_REPORTS_DIR=/data/reports

WORKDIR /app
COPY pyproject.toml ./
COPY leaderboard_backend ./leaderboard_backend
RUN python -m pip install --no-cache-dir . \
    && groupadd --system leaderboard \
    && useradd --system --gid leaderboard --no-log-init leaderboard \
    && install -d -o leaderboard -g leaderboard /data

USER leaderboard
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "leaderboard_backend.main:app", "--host", "0.0.0.0", "--port", "8000"]
