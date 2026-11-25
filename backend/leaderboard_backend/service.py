import json
import sqlite3
import hashlib
from pathlib import Path
from fastapi.responses import FileResponse
from collections import defaultdict
from datetime import date, timedelta
from typing import Literal

from .models import (
    CaseRegistryEntry,
    CaseReport,
    CompactCaseReport,
    ManualValue,
    ReportEnvelope,
    SingleCaseReport,
)
from .storage import connect


class DomainError(Exception):
    """Ошибка операции, которую API сообщает пользователю."""


def _json(value):
    """Подготовить данные к хранению в текстовом поле SQLite."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")) if value is not None else None


def _completion(coverage: dict | None, platform: str) -> Literal["complete", "incomplete", "unknown"]:
    """Определить неполноту по числу прогонов; положительные числа не подтверждают полноту."""
    if coverage is None or platform not in coverage:
        return "unknown"
    return "incomplete" if any(count == 0 for count in coverage[platform].values()) else "unknown"


class LeaderboardService:
    """Операции с кейсами и замерами и подготовка данных для лидерборда."""

    def __init__(self, db_path: str, reports_dir: str | Path | None = None):
        self.db_path = db_path
        self.reports_dir = Path(reports_dir or Path(db_path).parent / "reports")
        self.reports_dir.mkdir(parents=True, exist_ok=True)

    def save_report(self, upload_id: int, data: bytes, filename: str, media_type: str) -> dict:
        if len(data) > 50 * 1024 * 1024:
            raise DomainError("report is too large (maximum 50 MB)")
        filename = Path(filename).name.strip() or "report.html"
        filename = filename.replace('"', "_").replace("\r", "_").replace("\n", "_")
        allowed = {"text/html": ".html", "application/pdf": ".pdf"}
        if media_type not in allowed:
            raise DomainError("report media type must be text/html or application/pdf")
        if not filename.lower().endswith((".html", ".htm", ".pdf")):
            raise DomainError("report filename must end with .html or .pdf")
        with connect(self.db_path) as db:
            row = db.execute("SELECT id FROM uploads WHERE id = ?", (upload_id,)).fetchone()
            if row is None:
                raise DomainError("upload not found")
        target_dir = self.reports_dir / str(upload_id)
        target_dir.mkdir(parents=True, exist_ok=True)
        target = target_dir / "report"
        target.write_bytes(data)
        digest = hashlib.sha256(data).hexdigest()
        with connect(self.db_path) as db:
            db.execute(
                """UPDATE uploads
                   SET report_filename = ?, report_media_type = ?, report_sha256 = ?, report_size = ?
                   WHERE id = ?""",
                (filename, media_type, digest, len(data), upload_id),
            )
        return {"upload_id": upload_id, "filename": filename, "media_type": media_type,
                "sha256": digest, "size": len(data)}

    def get_report(self, upload_id: int) -> FileResponse:
        with connect(self.db_path) as db:
            row = db.execute(
                "SELECT status, report_filename, report_media_type FROM uploads WHERE id = ?",
                (upload_id,),
            ).fetchone()
        if row is None:
            raise DomainError("upload not found")
        if row["status"] != "published":
            raise DomainError("report is available only for published uploads")
        if not row["report_filename"]:
            raise DomainError("report not uploaded")
        path = self.reports_dir / str(upload_id) / "report"
        if not path.is_file():
            raise DomainError("report file is missing")
        return FileResponse(
            path,
            media_type=row["report_media_type"],
            headers={
                "Content-Disposition": f'inline; filename="{row["report_filename"].replace(chr(34), "_")}"'
            },
        )

    def upsert_case(self, case_id: str, entry: CaseRegistryEntry) -> None:
        """Добавить кейс в справочник или обновить его описание."""
        with connect(self.db_path) as db:
            db.execute(
                """
                INSERT INTO cases(id, public_code, title, company, industry, domain)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    public_code=excluded.public_code, title=excluded.title,
                    company=excluded.company, industry=excluded.industry, domain=excluded.domain
                """,
                (case_id, entry.public_code, entry.title, entry.company, entry.industry, entry.domain),
            )

    def create_drafts(self, report: ReportEnvelope | SingleCaseReport) -> list[int]:
        """Проверить наличие кейсов в справочнике и создать черновик для каждого."""
        cases = report.cases if isinstance(report, ReportEnvelope) else [report]
        with connect(self.db_path) as db:
            case_ids = [item.case for item in cases]
            existing = {
                row["id"]
                for row in db.execute(
                    f"SELECT id FROM cases WHERE id IN ({','.join('?' for _ in case_ids)})", case_ids
                )
            }
            missing = sorted(set(case_ids) - existing)
            if missing:
                raise DomainError(f"unknown cases in registry: {', '.join(missing)}")
            upload_ids = []
            for item in cases:
                same_draft = db.execute(
                    """
                    SELECT id FROM uploads
                    WHERE case_id = ? AND tested_on = ? AND run_id = ?
                      AND computed_at IS ? AND status = 'draft'
                    ORDER BY id DESC
                    LIMIT 1
                    """,
                    (
                        item.case,
                        item.tested_on.isoformat(),
                        item.run_id,
                        item.computed_at.isoformat() if item.computed_at is not None else None,
                    ),
                ).fetchone()
                upload_ids.append(
                    same_draft["id"] if same_draft else self._create_draft(db, item)
                )
            return upload_ids

    def _create_draft(self, db: sqlite3.Connection, report: CaseReport | CompactCaseReport) -> int:
        """Сохранить одну загрузку, её направления и значения; вернуть номер загрузки."""
        if isinstance(report, CompactCaseReport):
            cursor = db.execute(
                """
                INSERT INTO uploads(
                    case_id, tested_on, computed_at, run_id, script_version, etalon_revision, report_md,
                    coverage_json, tested_on_by_platform_json, status
                ) VALUES (?, ?, ?, ?, NULL, NULL, '', NULL, ?, 'draft')
                """,
                (
                    report.case,
                    report.tested_on.isoformat(),
                    report.computed_at.isoformat() if report.computed_at is not None else None,
                    report.run_id,
                    _json({key: value.isoformat() for key, value in (report.tested_on_by_platform or {}).items()}),
                ),
            )
            upload_id = cursor.lastrowid
            db.execute(
                "INSERT INTO directions(upload_id, code, name, metric, weight, manual) VALUES (?, 'composite', 'Композит кейса', 'Композит платформы, 0–100', 1, 0)",
                (upload_id,),
            )
            db.executemany(
                """
                INSERT INTO values_table(upload_id, platform_id, direction_code, raw, norm, n, status, source)
                VALUES (?, ?, 'composite', ?, ?, NULL, 'na', 'report')
                """,
                [
                    (upload_id, platform, score, score / 100)
                    for platform, score in report.platforms.items()
                ],
            )
            db.execute(
                "INSERT INTO audit_log(action, upload_id, details) VALUES ('draft_created', ?, ?)",
                (upload_id, _json({"case": report.case, "run_id": report.run_id, "format": "v2"})),
            )
            return upload_id

        cursor = db.execute(
            """
            INSERT INTO uploads(
                case_id, tested_on, computed_at, run_id, script_version, etalon_revision, report_md,
                coverage_json, tested_on_by_platform_json, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')
            """,
            (
                report.case,
                report.tested_on.isoformat(),
                report.computed_at.isoformat() if report.computed_at is not None else None,
                report.run_id,
                report.script_version,
                str(report.etalon_revision) if report.etalon_revision is not None else None,
                report.report_md,
                _json(report.coverage),
                _json({key: value.isoformat() for key, value in (report.tested_on_by_platform or {}).items()}),
            ),
        )
        upload_id = cursor.lastrowid
        db.executemany(
            "INSERT INTO directions(upload_id, code, name, metric, weight, manual) VALUES (?, ?, ?, ?, ?, ?)",
            [
                (upload_id, direction.code, direction.name, direction.metric, direction.weight, direction.manual)
                for direction in report.directions
            ],
        )
        db.executemany(
            """
            INSERT INTO values_table(upload_id, platform_id, direction_code, raw, norm, n, status, source)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'report')
            """,
            [
                (
                    upload_id,
                    result.platform,
                    result.direction,
                    result.raw,
                    result.norm,
                    result.n,
                    result.status,
                )
                for result in report.results
            ],
        )
        db.execute(
            "INSERT INTO audit_log(action, upload_id, details) VALUES ('draft_created', ?, ?)",
            (upload_id, _json({"case": report.case, "run_id": report.run_id})),
        )
        return upload_id

    def add_manual_value(
        self, upload_id: int, platform: str, direction: str, value: ManualValue
    ) -> None:
        """Добавить или изменить значение ручного направления в черновике."""
        with connect(self.db_path) as db:
            upload = db.execute("SELECT status FROM uploads WHERE id = ?", (upload_id,)).fetchone()
            if upload is None:
                raise DomainError("upload not found")
            if upload["status"] != "draft":
                raise DomainError("manual values can only be changed on a draft")
            item = db.execute(
                "SELECT manual FROM directions WHERE upload_id = ? AND code = ?",
                (upload_id, direction),
            ).fetchone()
            if item is None:
                raise DomainError("direction not found")
            if not item["manual"]:
                raise DomainError("only a direction marked manual can be entered manually")
            db.execute(
                """
                INSERT INTO values_table(
                    upload_id, platform_id, direction_code, raw, norm, n, status, source, note
                ) VALUES (?, ?, ?, ?, ?, NULL, ?, 'manual', ?)
                ON CONFLICT(upload_id, platform_id, direction_code) DO UPDATE SET
                    raw=excluded.raw, norm=excluded.norm, status=excluded.status,
                    source='manual', note=excluded.note
                """,
                (upload_id, platform, direction, value.raw, value.norm, value.status, value.note),
            )
            db.execute(
                "INSERT INTO audit_log(action, upload_id, details) VALUES ('manual_value_set', ?, ?)",
                (upload_id, _json({"platform": platform, "direction": direction})),
            )

    def publish(self, upload_id: int) -> None:
        """Опубликовать черновик, сохранив предыдущую версию того же замера."""
        with connect(self.db_path) as db:
            upload = db.execute(
                "SELECT case_id, tested_on, status FROM uploads WHERE id = ?", (upload_id,)
            ).fetchone()
            if upload is None:
                raise DomainError("upload not found")
            if upload["status"] != "draft":
                raise DomainError("only a draft can be published")
            self._assert_publishable(db, upload_id)
            db.execute(
                """
                UPDATE uploads SET status = 'replaced'
                WHERE case_id = ? AND tested_on = ? AND status = 'published'
                """,
                (upload["case_id"], upload["tested_on"]),
            )
            db.execute("UPDATE uploads SET status = 'published' WHERE id = ?", (upload_id,))
            db.execute(
                "INSERT INTO audit_log(action, upload_id, details) VALUES ('published', ?, '{}')",
                (upload_id,),
            )

    def _assert_publishable(self, db: sqlite3.Connection, upload_id: int) -> None:
        """Проверить наличие результатов и направлений каждой представленной платформы."""
        directions = db.execute(
            "SELECT code FROM directions WHERE upload_id = ?", (upload_id,)
        ).fetchall()
        values = db.execute(
            "SELECT platform_id, direction_code FROM values_table WHERE upload_id = ?", (upload_id,)
        ).fetchall()
        if not values:
            raise DomainError("at least one result is required for publication")
        by_platform = defaultdict(set)
        for value in values:
            by_platform[value["platform_id"]].add(value["direction_code"])
        required = {direction["code"] for direction in directions}
        incomplete = {
            platform: sorted(required - provided)
            for platform, provided in by_platform.items()
            if required - provided
        }
        if incomplete:
            details = "; ".join(f"{platform}: {', '.join(codes)}" for platform, codes in incomplete.items())
            raise DomainError(f"missing direction values: {details}")

    def rollback(self, upload_id: int) -> None:
        """Вернуть выбранную заменённую версию замера в опубликованное состояние."""
        with connect(self.db_path) as db:
            target = db.execute(
                "SELECT case_id, tested_on, status FROM uploads WHERE id = ?", (upload_id,)
            ).fetchone()
            if target is None:
                raise DomainError("upload not found")
            if target["status"] != "replaced":
                raise DomainError("only a replaced upload can be restored")
            db.execute(
                """
                UPDATE uploads SET status = 'replaced'
                WHERE case_id = ? AND tested_on = ? AND status = 'published'
                """,
                (target["case_id"], target["tested_on"]),
            )
            db.execute("UPDATE uploads SET status = 'published' WHERE id = ?", (upload_id,))
            db.execute(
                "INSERT INTO audit_log(action, upload_id, details) VALUES ('rolled_back', ?, '{}')",
                (upload_id,),
            )

    def preview(self, upload_id: int) -> dict:
        """Получить данные одной загрузки с результатами по платформам."""
        with connect(self.db_path) as db:
            upload = db.execute("SELECT * FROM uploads WHERE id = ?", (upload_id,)).fetchone()
            if upload is None:
                raise DomainError("upload not found")
            return self._upload_payload(db, upload)

    def history(self, case_id: str) -> list[dict]:
        """Получить все опубликованные замеры кейса по датам."""
        with connect(self.db_path) as db:
            rows = db.execute(
                "SELECT * FROM uploads WHERE case_id = ? AND status = 'published' ORDER BY tested_on, computed_at",
                (case_id,),
            ).fetchall()
            return [self._upload_payload(db, row) for row in rows]

    def leaderboard(
        self, period: Literal["week", "month", "quarter"], at: date,
        industry: str | None = None, domain: str | None = None,
    ) -> dict:
        """Собрать результаты, сравнение с прошлым периодом и агрегаты для страницы."""
        start, end = _period_bounds(period, at)
        previous_start, previous_end = _previous_period(period, start)
        with connect(self.db_path) as db:
            current = self._scores_for_period(db, start, end)
            previous = self._scores_for_period(db, previous_start, previous_end)
        current = {
            key: case for key, case in current.items()
            if (industry is None or case["industry"] == industry)
            and (domain is None or case["domain"] == domain)
        }
        for case in current.values():
            for platform, score in case["platforms"].items():
                prior = previous.get(case["id"], {}).get("platforms", {}).get(platform)
                score["delta"] = None if prior is None else round(score["composite"] - prior["composite"], 6)
                score["is_new"] = prior is None
                score["etalon_changed"] = (
                    score["etalon_revision"] != prior["etalon_revision"]
                    if prior is not None
                    and score["etalon_revision"] is not None
                    and prior["etalon_revision"] is not None
                    else None
                )
        platforms = sorted({platform for case in current.values() for platform in case["platforms"]})
        names = {"giga": "Giga Cowork", "claude": "Claude Cowork"}
        return {
            "period": period,
            "start": start.isoformat(),
            "end": end.isoformat(),
            "previous_start": previous_start.isoformat(),
            "previous_end": previous_end.isoformat(),
            "platforms": [{"id": platform, "name": names.get(platform, platform)} for platform in platforms],
            "cases": list(current.values()),
            "scenarios": list(current.values()),
            "aggregates": _aggregates(current.values()),
        }

    def _scores_for_period(self, db, start: date, end: date) -> dict:
        """Выбрать последний опубликованный замер каждой платформы в периоде."""
        rows = db.execute(
            """
            SELECT u.*, c.public_code, c.title, c.industry, c.domain, v.platform_id,
                   COALESCE(json_extract(u.tested_on_by_platform_json, '$.' || v.platform_id), u.tested_on)
                       AS effective_tested_on
            FROM uploads u
            JOIN cases c ON c.id = u.case_id
            JOIN values_table v ON v.upload_id = u.id
            WHERE u.status = 'published'
            ORDER BY effective_tested_on DESC, u.id DESC
            """
        ).fetchall()
        chosen = {}
        for row in rows:
            measured = date.fromisoformat(row["effective_tested_on"])
            key = (row["case_id"], row["platform_id"])
            if start <= measured <= end and key not in chosen:
                chosen[key] = row
        output = {}
        for (case_id, platform), row in chosen.items():
            upload_id = row["id"]
            upload = db.execute("SELECT * FROM uploads WHERE id = ?", (upload_id,)).fetchone()
            payload = self._upload_payload(db, upload)
            score = payload["platforms"][platform]
            score["upload_id"] = upload_id
            score["etalon_revision"] = upload["etalon_revision"]
            score["direction_definitions"] = payload["directions"]
            target = output.setdefault(
                case_id,
                {
                    "id": case_id,
                    "public_code": row["public_code"],
                    "title": row["title"],
                    "industry": row["industry"],
                    "domain": row["domain"],
                    "platforms": {},
                },
            )
            target["platforms"][platform] = score
        return output

    def _upload_payload(self, db, upload) -> dict:
        """Собрать направления и значения загрузки и вычислить полный композит."""
        directions = db.execute(
            "SELECT code, name, metric, weight, manual FROM directions WHERE upload_id = ? ORDER BY code",
            (upload["id"],),
        ).fetchall()
        values = db.execute(
            """
            SELECT platform_id, direction_code, raw, norm, n, status, source, note
            FROM values_table WHERE upload_id = ? ORDER BY platform_id, direction_code
            """,
            (upload["id"],),
        ).fetchall()
        coverage = json.loads(upload["coverage_json"]) if upload["coverage_json"] else None
        dates = json.loads(upload["tested_on_by_platform_json"]) if upload["tested_on_by_platform_json"] else {}
        by_platform = defaultdict(dict)
        weights = {item["code"]: item["weight"] for item in directions}
        for value in values:
            by_platform[value["platform_id"]][value["direction_code"]] = dict(value)
        platforms = {}
        all_codes = set(weights)
        for platform, direction_values in by_platform.items():
            missing = sorted(all_codes - set(direction_values))
            platforms[platform] = {
                "tested_on": dates.get(platform, upload["tested_on"]),
                "completion": _completion(coverage, platform),
                "directions": direction_values,
                "missing_directions": missing,
                "composite": (
                    round(100 * sum(item["norm"] * weights[code] for code, item in direction_values.items()), 6)
                    if not missing
                    else None
                ),
            }
        return {
            "id": upload["id"],
            "case": upload["case_id"],
            "tested_on": upload["tested_on"],
            "computed_at": upload["computed_at"],
            "run_id": upload["run_id"],
            "etalon_revision": upload["etalon_revision"],
            "status": upload["status"],
            "directions": [dict(item) for item in directions],
            "platforms": platforms,
        }


def _period_bounds(period: str, value: date) -> tuple[date, date]:
    """Найти начало и конец недели, месяца или квартала для указанной даты."""
    if period == "week":
        start = value - timedelta(days=value.weekday())
        return start, start + timedelta(days=6)
    if period == "month":
        start = value.replace(day=1)
        next_month = (start.replace(day=28) + timedelta(days=4)).replace(day=1)
        return start, next_month - timedelta(days=1)
    if period == "quarter":
        month = ((value.month - 1) // 3) * 3 + 1
        start = value.replace(month=month, day=1)
        next_quarter = date(start.year + (start.month + 2) // 12, (start.month + 2) % 12 + 1, 1)
        return start, next_quarter - timedelta(days=1)
    raise DomainError("period must be week, month, or quarter")


def _previous_period(period: str, current_start: date) -> tuple[date, date]:
    """Найти границы предыдущего периода того же масштаба."""
    return _period_bounds(period, current_start - timedelta(days=1))


def _aggregates(cases) -> dict:
    """Собрать средние и дельты по всем кейсам, отраслям и доменам."""
    cases = list(cases)

    def summarize(items):
        """Посчитать средние по платформам; дельты — только по сопоставимым кейсам."""
        platforms = sorted({platform for case in items for platform in case["platforms"]})
        result = {}
        for platform in platforms:
            scores = [case["platforms"][platform] for case in items if platform in case["platforms"]]
            deltas = [score["delta"] for score in scores if score["delta"] is not None]
            result[platform] = {
                "composite": round(sum(score["composite"] for score in scores) / len(scores), 6),
                "n": len(scores),
                "delta": round(sum(deltas) / len(deltas), 6) if deltas else None,
                "compared_n": len(deltas),
            }
        return result

    def grouped(field):
        """Сгруппировать кейсы по указанному полю и посчитать средние."""
        keys = sorted({case[field] for case in cases})
        return [
            {"name": key, "platforms": summarize([case for case in cases if case[field] == key])}
            for key in keys
        ]

    return {
        "total": summarize(cases),
        "industries": grouped("industry"),
        "domains": grouped("domain"),
    }
