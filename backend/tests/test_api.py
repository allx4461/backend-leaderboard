import os

from fastapi import Response
from fastapi.testclient import TestClient
from leaderboard_backend.auth import set_session_cookie

from leaderboard_backend.main import create_app


def _client(tmp_path):
    os.environ["LEADERBOARD_COOKIE_SECURE"] = "0"
    os.environ["ADMIN_USERNAME"] = "admin"
    os.environ["ADMIN_PASSWORD"] = "test-password"
    client = TestClient(create_app(str(tmp_path / "leaderboard.db")))
    login = client.post(
        "/api/auth/login",
        json={"username": "admin", "password": "test-password"},
    )
    assert login.status_code == 204
    return client


META = {"title": "Проверка ссылок", "industry": "Транспорт", "domain": "Логистика", "public_code": "K01"}
FESKO = {"title": "FESKO-001", "industry": "Энергетика", "domain": "Корпоративные закупки"}


def _report(results):
    return {
        "format": "v1",
        "cases": [
            {
                **META,
                "case": "RZD-001",
                "tested_on": "2026-11-13",
                "tested_on_by_platform": {"giga": "2026-11-13", "claude": "2026-11-16"},
                "computed_at": "2026-11-15T10:00:00+03:00",
                "run_id": "run-1",
                "coverage": {"giga": {"A": 3, "B": 3}, "claude": {"A": 3, "B": 3}},
                "directions": [
                    {"code": "f1", "name": "F1", "metric": "F1", "weight": 0.6},
                    {
                        "code": "time",
                        "name": "Время",
                        "metric": "N_time",
                        "weight": 0.4,
                        "manual": True,
                    },
                ],
                "results": results,
                "report_md": "# Отчёт",
            }
        ],
    }


def test_preview_requires_admin_and_repeat_report_reuses_draft(tmp_path):
    os.environ["LEADERBOARD_COOKIE_SECURE"] = "0"
    os.environ["ADMIN_USERNAME"] = "admin"
    os.environ["ADMIN_PASSWORD"] = "test-password"
    client = TestClient(create_app(str(tmp_path / "preview.db")))
    login = client.post(
        "/api/auth/login",
        json={"username": "admin", "password": "test-password"},
    )
    assert login.status_code == 204

    report = _report([])
    first_upload = client.post("/api/uploads", json=report)
    assert first_upload.status_code == 201
    upload_id = first_upload.json()["upload_ids"][0]

    assert client.get(f"/api/uploads/{upload_id}/preview").status_code == 200

    repeated = client.post("/api/uploads", json=report)
    assert repeated.status_code == 201
    assert repeated.json()["upload_ids"] == [upload_id]

    client.post("/api/auth/logout")
    assert client.get(f"/api/uploads/{upload_id}/preview").status_code == 401


def test_draft_requires_manual_value_before_publishing(tmp_path):
    client = _client(tmp_path)
    response = client.post(
        "/api/uploads",
        json=_report(
            [
                {
                    "platform": "giga",
                    "direction": "f1",
                    "raw": 0.8,
                    "norm": 0.8,
                    "n": 6,
                    "status": "pass",
                }
            ]
        ),
    )
    upload_id = response.json()["upload_ids"][0]

    assert client.post(f"/api/uploads/{upload_id}/publish").status_code == 422
    assert (
        client.put(
            f"/api/uploads/{upload_id}/values/giga/time",
            json={"raw": 120, "norm": 0.9, "status": "pass"},
        ).status_code
        == 204
    )
    assert client.post(f"/api/uploads/{upload_id}/publish").status_code == 204

    leaderboard = client.get("/api/leaderboard", params={"period": "month", "at": "2026-11-13"})
    assert leaderboard.status_code == 200
    score = leaderboard.json()["cases"][0]["platforms"]["giga"]
    assert score["composite"] == 84.0
    assert score["completion"] == "unknown"


def test_empty_draft_cannot_replace_published_results(tmp_path):
    client = _client(tmp_path)
    complete = _report([
        {"platform": "giga", "direction": "f1", "raw": 0.8, "norm": 0.8, "status": "pass"},
        {"platform": "giga", "direction": "time", "raw": 120, "norm": 0.9, "status": "pass"},
    ])
    original = client.post("/api/uploads", json=complete).json()["upload_ids"][0]
    assert client.post(f"/api/uploads/{original}/publish").status_code == 204

    empty = client.post("/api/uploads", json=_report([])).json()["upload_ids"][0]
    response = client.post(f"/api/uploads/{empty}/publish")
    assert response.status_code == 422
    assert response.json()["detail"] == "at least one result is required for publication"
    assert client.get(f"/api/uploads/{empty}/preview").json()["status"] == "draft"
    assert client.get(f"/api/uploads/{original}/preview").json()["status"] == "published"
    scores = client.get("/api/leaderboard", params={"period": "month", "at": "2026-11-13"}).json()
    assert scores["cases"][0]["platforms"]["giga"]["composite"] == 84


def test_rejects_unstandardized_and_unknown_input(tmp_path):
    client = _client(tmp_path)
    raw_metrics = {"runs": [], "summary": {}, "accuracy": 0}
    response = client.post("/api/uploads", json=raw_metrics)
    assert response.status_code == 422

    invalid = _report(
        [{"platform": "giga", "direction": "f1", "raw": 0.8, "norm": 0.8, "status": "pass"}]
    )
    del invalid["cases"][0]["industry"]
    response = client.post("/api/uploads", json=invalid)
    assert response.status_code == 422
    assert "industry" in response.text


def test_case_description_comes_from_report_and_is_updated(tmp_path):
    client = _client(tmp_path)
    report = _report([{"platform": "giga", "direction": "f1", "raw": 0.8, "norm": 0.8, "status": "pass"},
                      {"platform": "giga", "direction": "time", "raw": 100, "norm": 0.9, "status": "pass"}])
    first = client.post("/api/uploads", json=report).json()["upload_ids"][0]
    client.put(f"/api/uploads/{first}/values/giga/time", json={"norm": 0.9, "status": "pass"})
    assert client.post(f"/api/uploads/{first}/publish").status_code == 204

    case = client.get("/api/leaderboard", params={"period": "month", "at": "2026-11-20"}).json()["cases"][0]
    assert (case["title"], case["industry"], case["domain"], case["public_code"]) == (
        "Проверка ссылок", "Транспорт", "Логистика", "K01")

    report["cases"][0].update(run_id="run-2", domain="Закупки", public_code=None)
    second = client.post("/api/uploads", json=report).json()["upload_ids"][0]
    assert second != first
    case = client.get("/api/leaderboard", params={"period": "month", "at": "2026-11-20"}).json()["cases"][0]
    assert (case["domain"], case["public_code"]) == ("Закупки", "RZD-001")


def test_platform_dates_are_selected_independently(tmp_path):
    client = _client(tmp_path)
    response = client.post(
        "/api/uploads",
        json=_report(
            [
                {"platform": "giga", "direction": "f1", "raw": 0.8, "norm": 0.8, "status": "pass"},
                {"platform": "giga", "direction": "time", "raw": 100, "norm": 0.9, "status": "pass"},
                {"platform": "claude", "direction": "f1", "raw": 0.7, "norm": 0.7, "status": "pass"},
                {"platform": "claude", "direction": "time", "raw": 110, "norm": 0.6, "status": "pass"},
            ]
        ),
    )
    upload_id = response.json()["upload_ids"][0]
    assert client.post(f"/api/uploads/{upload_id}/publish").status_code == 204

    november_13 = client.get("/api/leaderboard", params={"period": "week", "at": "2026-11-13"}).json()
    assert set(november_13["cases"][0]["platforms"]) == {"giga"}
    november_16 = client.get("/api/leaderboard", params={"period": "week", "at": "2026-11-16"}).json()
    assert set(november_16["cases"][0]["platforms"]) == {"claude"}


def test_accepts_single_case_without_computed_at(tmp_path):
    client = _client(tmp_path)
    report = _report([
        {"platform": "giga", "direction": "f1", "raw": 0.8, "norm": 0.8, "status": "pass"},
        {"platform": "giga", "direction": "time", "raw": 100, "norm": 0.9, "status": "pass"},
    ])["cases"][0]
    del report["computed_at"]
    report["format"] = "v1"
    response = client.post("/api/uploads", json=report)
    assert response.status_code == 201
    upload_id = response.json()["upload_ids"][0]
    preview = client.get(f"/api/uploads/{upload_id}/preview").json()
    assert preview["computed_at"] is None
    assert client.post(f"/api/uploads/{upload_id}/publish").status_code == 204
    history = client.get("/api/cases/RZD-001/history").json()
    assert history["uploads"][0]["computed_at"] is None


def test_common_file_accepts_updated_at_but_rejects_bad_fields(tmp_path):
    client = _client(tmp_path)
    report = _report([])
    report["updated_at"] = "2026-11-13T18:00:00+03:00"
    assert client.post("/api/uploads", json=report).status_code == 201
    report["updated_at"] = "not-a-date"
    assert client.post("/api/uploads", json=report).status_code == 422
    report["updated_at"] = "2026-11-13T18:00:00+03:00"
    report["unexpected"] = True
    assert client.post("/api/uploads", json=report).status_code == 422


def test_leaderboard_uses_measurement_dates_and_comparable_group_deltas(tmp_path):
    client = _client(tmp_path)

    def publish(case, measured, computed, norm, revision, domain="Логистика"):
        body = {
            "format": "v1",
            "case": case,
            "title": case,
            "industry": "Транспорт",
            "domain": domain,
            "tested_on": measured,
            "computed_at": computed,
            "run_id": f"{case}-{measured}",
            "etalon_revision": revision,
            "directions": [{"code": "f1", "name": "F1", "metric": "F1", "weight": 1}],
            "results": [{"platform": "giga", "direction": "f1", "raw": norm, "norm": norm, "status": "pass"}],
            "report_md": "report",
        }
        response = client.post("/api/uploads", json=body)
        assert response.status_code == 201
        assert client.post(f"/api/uploads/{response.json()['upload_ids'][0]}/publish").status_code == 204

    publish("RZD-001", "2026-09-10", "2026-09-11T00:00:00Z", 0.4, 1)
    publish("RZD-001", "2026-10-10", "2026-12-25T00:00:00Z", 0.1, 1)
    publish("RZD-001", "2026-12-21", "2026-12-22T00:00:00Z", 0.8, 2)
    publish("FESKO-001", "2026-11-10", "2026-11-11T00:00:00Z", 0.6, 1, domain="Закупки")

    response = client.get("/api/leaderboard", params={"period": "quarter", "at": "2026-12-25"})
    assert response.status_code == 200
    data = response.json()
    assert data["scenarios"] == data["cases"]
    assert (data["start"], data["end"]) == ("2026-10-01", "2026-12-31")
    assert (data["previous_start"], data["previous_end"]) == ("2026-07-01", "2026-09-30")
    cases = {item["id"]: item for item in data["cases"]}
    score = cases["RZD-001"]["platforms"]["giga"]
    assert score["tested_on"] == "2026-12-21"
    assert score["composite"] == 80
    assert score["delta"] == 40
    assert score["etalon_changed"] is True
    assert score["direction_definitions"][0]["weight"] == 1
    assert cases["FESKO-001"]["platforms"]["giga"]["delta"] is None
    assert data["aggregates"]["total"]["giga"] == {
        "composite": 70, "n": 2, "delta": 40, "compared_n": 1,
    }
    assert data["aggregates"]["industries"][0]["platforms"]["giga"]["n"] == 2
    assert {group["name"] for group in data["aggregates"]["domains"]} == {"Логистика", "Закупки"}

    filtered = client.get(
        "/api/leaderboard", params={"period": "quarter", "at": "2026-12-25", "domain": "Закупки"}
    ).json()
    assert [case["id"] for case in filtered["cases"]] == ["FESKO-001"]
    assert filtered["aggregates"]["total"]["giga"] == {
        "composite": 60, "n": 1, "delta": None, "compared_n": 0,
    }


def test_admin_login_logout_and_mutation_auth(tmp_path):
    os.environ["LEADERBOARD_COOKIE_SECURE"] = "0"
    os.environ["ADMIN_USERNAME"] = "admin"
    os.environ["ADMIN_PASSWORD"] = "test-password"
    client = TestClient(create_app(str(tmp_path / "auth.db")))

    response = client.post("/api/uploads", json=_report([]))
    assert response.status_code == 401

    wrong = client.post(
        "/api/auth/login",
        json={"username": "admin", "password": "wrong"},
    )
    assert wrong.status_code == 401

    login = client.post(
        "/api/auth/login",
        json={"username": "admin", "password": "test-password"},
    )
    assert login.status_code == 204
    assert client.get("/api/auth/me").json()["role"] == "admin"
    assert client.post("/api/uploads", json=_report([])).status_code == 201

    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401


def test_compact_v2_upload_creates_draft_with_only_platform_scores(tmp_path):
    os.environ["LEADERBOARD_COOKIE_SECURE"] = "0"
    os.environ["ADMIN_USERNAME"] = "admin"
    os.environ["ADMIN_PASSWORD"] = "test-password"
    client = TestClient(create_app(str(tmp_path / "v2.db")))
    assert client.post("/api/auth/login", json={"username": "admin", "password": "test-password"}).status_code == 204
    response = client.post(
        "/api/uploads",
        json={
            **FESKO,
            "format": "v2",
            "case": "FESKO-001",
            "tested_on": "2026-11-13",
            "run_id": "run-fesko-v2",
            "platforms": {"giga": 71.42555, "claude": 74.664612},
        },
    )
    assert response.status_code == 201
    upload_id = response.json()["upload_ids"][0]
    preview = client.get(f"/api/uploads/{upload_id}/preview")
    assert preview.status_code == 200
    assert preview.json()["platforms"]["giga"]["composite"] == 71.42555
    assert preview.json()["platforms"]["claude"]["composite"] == 74.664612
    assert set(preview.json()["directions"][0]) == {"code", "name", "metric", "weight", "manual"}


def test_report_upload_is_admin_only_and_download_requires_published(tmp_path):
    os.environ["LEADERBOARD_COOKIE_SECURE"] = "0"
    os.environ["ADMIN_USERNAME"] = "admin"
    os.environ["ADMIN_PASSWORD"] = "test-password"
    os.environ["LEADERBOARD_REPORTS_DIR"] = str(tmp_path / "reports")
    client = TestClient(create_app(str(tmp_path / "reports.db")))

    assert client.put(
        "/api/uploads/1/report",
        content=b"<html>report</html>",
        headers={"Content-Type": "text/html", "X-Report-Filename": "FESKO-001.html"},
    ).status_code == 401

    assert client.post("/api/auth/login", json={"username": "admin", "password": "test-password"}).status_code == 204
    upload = client.post(
        "/api/uploads",
        json={
            **FESKO,
            "format": "v2",
            "case": "FESKO-001",
            "tested_on": "2026-11-13",
            "run_id": "report-test",
            "platforms": {"giga": 71.4, "claude": 74.7},
        },
    )
    upload_id = upload.json()["upload_ids"][0]

    assert client.get(f"/api/uploads/{upload_id}/report").status_code == 422
    assert client.put(
        f"/api/uploads/{upload_id}/report",
        content=b"<html>report</html>",
        headers={"Content-Type": "text/html", "X-Report-Filename": "FESKO-001.html"},
    ).status_code == 204
    assert client.post(f"/api/uploads/{upload_id}/publish").status_code == 204

    response = client.get(f"/api/uploads/{upload_id}/report")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert response.content == b"<html>report</html>"


def test_reports_stay_bound_to_their_upload_regardless_of_order(tmp_path):
    os.environ["LEADERBOARD_REPORTS_DIR"] = str(tmp_path / "reports")
    client = _client(tmp_path)
    ids = {}
    for n in (1, 2, 3):
        response = client.post("/api/uploads", json={
            **FESKO, "format": "v2", "case": f"T-00{n}", "tested_on": "2026-11-13",
            "run_id": f"run-{n}", "platforms": {"giga": 50 + n},
        })
        ids[n] = response.json()["upload_ids"][0]
    assert len(set(ids.values())) == 3

    for n in (3, 1, 2):
        assert client.put(
            f"/api/uploads/{ids[n]}/report",
            content=f"<html>REPORT-{n}</html>".encode(),
            headers={"Content-Type": "text/html", "X-Report-Filename": f"case{n}.html"},
        ).status_code == 204
    for n in (1, 2, 3):
        assert client.post(f"/api/uploads/{ids[n]}/publish").status_code == 204

    for n in (1, 2, 3):
        assert client.get(f"/api/uploads/{ids[n]}/report").content == f"<html>REPORT-{n}</html>".encode()
    leaderboard = client.get("/api/leaderboard?period=quarter&at=2026-11-13").json()
    on_board = {item["id"]: item["platforms"]["giga"]["upload_id"] for item in leaderboard["cases"]}
    assert on_board == {f"T-00{n}": ids[n] for n in (1, 2, 3)}

    assert client.put(
        "/api/uploads/999/report", content=b"x", headers={"Content-Type": "text/html"}
    ).status_code == 422


def test_session_cookie_is_secure_by_default():
    os.environ.pop("LEADERBOARD_COOKIE_SECURE", None)
    response = Response()
    set_session_cookie(response, "test-token")
    cookie = response.headers["set-cookie"]
    assert "HttpOnly" in cookie
    assert "SameSite=strict" in cookie
    assert "Secure" in cookie

    os.environ["LEADERBOARD_COOKIE_SECURE"] = "0"
    response = Response()
    set_session_cookie(response, "test-token")
    assert "Secure" not in response.headers["set-cookie"]
