import os
from datetime import date

from fastapi import Depends, FastAPI, HTTPException, Request, Response, status

from .auth import (
    COOKIE_NAME,
    authenticate,
    create_session,
    delete_session,
    ensure_admin,
    get_admin,
    set_session_cookie,
)
from .models import (
    CaseRegistryEntry,
    CompactCaseReport,
    LoginRequest,
    ManualValue,
    ReportEnvelope,
    SingleCaseReport,
)
from .service import DomainError, LeaderboardService
from .storage import initialize


def create_app(db_path: str | None = None) -> FastAPI:
    path = db_path or os.environ.get("LEADERBOARD_DB", "leaderboard.db")
    initialize(path)
    ensure_admin(path)
    reports_dir = os.environ.get("LEADERBOARD_REPORTS_DIR")
    service = LeaderboardService(path, reports_dir)
    app = FastAPI(title="Industry leaderboard API", version="0.1.0")

    def require_admin(request: Request):
        return get_admin(path, request)

    def domain_error(error: DomainError) -> HTTPException:
        return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(error))

    @app.put("/api/cases/{case_id}", status_code=status.HTTP_204_NO_CONTENT)
    def put_case(case_id: str, entry: CaseRegistryEntry, _: dict = Depends(require_admin)) -> Response:
        service.upsert_case(case_id, entry)
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.post("/api/uploads", status_code=status.HTTP_201_CREATED)
    def upload(
        report: ReportEnvelope | SingleCaseReport | CompactCaseReport,
        _: dict = Depends(require_admin),
    ):
        try:
            return {"upload_ids": service.create_drafts(report)}
        except DomainError as error:
            raise domain_error(error) from error

    @app.get("/api/uploads/{upload_id}/preview")
    def preview(upload_id: int, _: dict = Depends(require_admin)):
        try:
            return service.preview(upload_id)
        except DomainError as error:
            raise domain_error(error) from error

    @app.put("/api/uploads/{upload_id}/report", status_code=status.HTTP_204_NO_CONTENT)
    async def put_report(
        upload_id: int,
        request: Request,
        _: dict = Depends(require_admin),
    ) -> Response:
        filename = request.headers.get("X-Report-Filename", "report.html")
        media_type = request.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
        try:
            service.save_report(upload_id, await request.body(), filename, media_type)
        except DomainError as error:
            raise domain_error(error) from error
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.get("/api/uploads/{upload_id}/report")
    def get_report(upload_id: int):
        try:
            return service.get_report(upload_id)
        except DomainError as error:
            raise domain_error(error) from error

    @app.put("/api/uploads/{upload_id}/values/{platform}/{direction}", status_code=status.HTTP_204_NO_CONTENT)
    def set_manual_value(
        upload_id: int,
        platform: str,
        direction: str,
        value: ManualValue,
        _: dict = Depends(require_admin),
    ) -> Response:
        try:
            service.add_manual_value(upload_id, platform, direction, value)
        except DomainError as error:
            raise domain_error(error) from error
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.post("/api/uploads/{upload_id}/publish", status_code=status.HTTP_204_NO_CONTENT)
    def publish(upload_id: int, _: dict = Depends(require_admin)) -> Response:
        try:
            service.publish(upload_id)
        except DomainError as error:
            raise domain_error(error) from error
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.post("/api/uploads/{upload_id}/rollback", status_code=status.HTTP_204_NO_CONTENT)
    def rollback(upload_id: int, _: dict = Depends(require_admin)) -> Response:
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

    @app.post("/api/auth/login", status_code=status.HTTP_204_NO_CONTENT)
    def login(credentials: LoginRequest) -> Response:
        if not authenticate(path, credentials.username, credentials.password):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="invalid username or password",
            )
        token = create_session(path, credentials.username)
        response = Response(status_code=status.HTTP_204_NO_CONTENT)
        set_session_cookie(response, token)
        return response

    @app.post("/api/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
    def logout(request: Request) -> Response:
        delete_session(path, request.cookies.get(COOKIE_NAME))
        response = Response(status_code=status.HTTP_204_NO_CONTENT)
        response.delete_cookie(key=COOKIE_NAME, httponly=True, samesite="strict", path="/")
        return response

    @app.get("/api/auth/me")
    def me(admin: dict = Depends(require_admin)):
        return admin

    return app


app = create_app()
