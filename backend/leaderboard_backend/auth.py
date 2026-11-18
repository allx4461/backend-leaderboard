import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, Request, Response, status

from .storage import connect


COOKIE_NAME = "lb_admin_session"
SESSION_LIFETIME = timedelta(hours=8)
SCRYPT_N = 2**14
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_DKLEN = 32


def hash_password(password: str) -> tuple[bytes, bytes, int, int, int]:
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_DKLEN,
    )
    return salt, derived, SCRYPT_N, SCRYPT_R, SCRYPT_P


def verify_password(password: str, salt: bytes, expected: bytes, n: int, r: int, p: int) -> bool:
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=n,
        r=r,
        p=p,
        dklen=len(expected),
    )
    return hmac.compare_digest(derived, expected)


def ensure_admin(db_path: str) -> None:
    username = os.environ.get("ADMIN_USERNAME", "").strip()
    password = os.environ.get("ADMIN_PASSWORD", "")
    if not username or not password:
        return
    with connect(db_path) as db:
        existing = db.execute(
            "SELECT id FROM admin_users WHERE username = ?", (username,)
        ).fetchone()
        if existing:
            if os.environ.get("ADMIN_PASSWORD_RESET", "0") == "1":
                salt, password_hash, n, r, p = hash_password(password)
                db.execute(
                    """
                    UPDATE admin_users
                    SET password_salt = ?, password_hash = ?, scrypt_n = ?, scrypt_r = ?, scrypt_p = ?
                    WHERE id = ?
                    """,
                    (salt, password_hash, n, r, p, existing["id"]),
                )
                db.execute(
                    "DELETE FROM admin_sessions WHERE admin_id = ?",
                    (existing["id"],),
                )
            return
        salt, password_hash, n, r, p = hash_password(password)
        db.execute(
            """
            INSERT INTO admin_users(
                username, password_salt, password_hash, scrypt_n, scrypt_r, scrypt_p
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (username, salt, password_hash, n, r, p),
        )


def authenticate(db_path: str, username: str, password: str) -> bool:
    with connect(db_path) as db:
        admin = db.execute(
            """
            SELECT id, password_salt, password_hash, scrypt_n, scrypt_r, scrypt_p
            FROM admin_users WHERE username = ?
            """,
            (username,),
        ).fetchone()
    if admin is None:
        return False
    return verify_password(
        password,
        admin["password_salt"],
        admin["password_hash"],
        admin["scrypt_n"],
        admin["scrypt_r"],
        admin["scrypt_p"],
    )


def create_session(db_path: str, username: str) -> str:
    token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
    expires = datetime.now(timezone.utc) + SESSION_LIFETIME
    with connect(db_path) as db:
        admin = db.execute(
            "SELECT id FROM admin_users WHERE username = ?", (username,)
        ).fetchone()
        if admin is None:
            raise ValueError("admin not found")
        db.execute(
            "DELETE FROM admin_sessions WHERE expires_at <= ?",
            (datetime.now(timezone.utc).isoformat(),),
        )
        db.execute(
            """
            INSERT INTO admin_sessions(token_hash, admin_id, expires_at)
            VALUES (?, ?, ?)
            """,
            (token_hash, admin["id"], expires.isoformat()),
        )
    return token


def delete_session(db_path: str, token: str | None) -> None:
    if not token:
        return
    token_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
    with connect(db_path) as db:
        db.execute("DELETE FROM admin_sessions WHERE token_hash = ?", (token_hash,))


def get_admin(db_path: str, request: Request) -> dict:
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="authentication required",
        )
    token_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
    with connect(db_path) as db:
        row = db.execute(
            """
            SELECT u.id, u.username, s.expires_at
            FROM admin_sessions s
            JOIN admin_users u ON u.id = s.admin_id
            WHERE s.token_hash = ?
            """,
            (token_hash,),
        ).fetchone()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="authentication required",
        )
    if datetime.now(timezone.utc) >= datetime.fromisoformat(row["expires_at"]):
        delete_session(db_path, token)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="session expired",
        )
    return {"id": row["id"], "username": row["username"], "role": "admin"}


def set_session_cookie(response: Response, token: str) -> None:
    secure = os.environ.get("LEADERBOARD_COOKIE_SECURE", "0") == "1"
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        httponly=True,
        secure=secure,
        samesite="strict",
        max_age=int(SESSION_LIFETIME.total_seconds()),
        path="/",
    )
