import os
from datetime import date

from fastapi import FastAPI, HTTPException, Response, status

from .models import CaseRegistryEntry, ManualValue, ReportEnvelope, SingleCaseReport
from .service import DomainError, LeaderboardService
from .storage import initialize


def create_app(db_path: str | None = None) -> FastAPI:
    path = db_path or os.environ.get("LEADERBOARD_DB", "leaderboard.db")
    initialize(path)
    service = LeaderboardService(path)
    app = FastAPI(title="Industry leaderboard API", version="0.1.0")

    def domain_error(error: DomainError) -> HTTPException:
        return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(error))

    @app.put("/api/cases/{case_id}", status_code=status.HTTP_204_NO_CONTENT)
    def put_case(case_id: str, entry: CaseRegistryEntry) -> Response:
        service.upsert_case(case_id, entry)
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.post("/api/uploads", status_code=status.HTTP_201_CREATED)
    def upload(report: ReportEnvelope | SingleCaseReport):
        try:
            return {"upload_ids": service.create_drafts(report)}
        except DomainError as error:
            raise domain_error(error) from error

    @app.get("/api/uploads/{upload_id}/preview")
    def preview(upload_id: int):
        try:
            return service.preview(upload_id)
        except DomainError as error:
            raise domain_error(error) from error

    @app.put("/api/uploads/{upload_id}/values/{platform}/{direction}", status_code=status.HTTP_204_NO_CONTENT)
    def set_manual_value(upload_id: int, platform: str, direction: str, value: ManualValue) -> Response:
        try:
            service.add_manual_value(upload_id, platform, direction, value)
        except DomainError as error:
            raise domain_error(error) from error
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.post("/api/uploads/{upload_id}/publish", status_code=status.HTTP_204_NO_CONTENT)
    def publish(upload_id: int) -> Response:
        try:
            service.publish(upload_id)
        except DomainError as error:
            raise domain_error(error) from error
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.post("/api/uploads/{upload_id}/rollback", status_code=status.HTTP_204_NO_CONTENT)
    def rollback(upload_id: int) -> Response:
        try:
            service.rollback(upload_id)
        except DomainError as error:
            raise domain_error(error) from error
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.get("/api/cases/{case_id}/history")
    def history(case_id: str):
        return {"case": case_id, "uploads": service.history(case_id)}

    @app.get("/api/leaderboard")
    def leaderboard(period: str, at: date, industry: str | None = None, domain: str | None = None):
        try:
            return service.leaderboard(period, at, industry, domain)
        except DomainError as error:
            raise domain_error(error) from error

    return app


app = create_app()
