import uuid
import secrets
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pymongo.errors import DuplicateKeyError
from app.config import settings
from app.database import get_database
from app.schemas.schemas import UserCreate, UserLogin, UserResponse, UserRoleUpdate, Token
from app.services.auth_service import (
    get_password_hash,
    verify_password,
    create_access_token,
    create_auth_session,
    hash_refresh_token,
    login_rate_limit_key,
    _session_expiration,
    get_current_user,
    get_current_admin,
)
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _set_refresh_cookie(response: Response, refresh_token: str) -> None:
    response.set_cookie(
        key="finrisk_refresh",
        value=refresh_token,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite="strict",
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60,
        path=f"{settings.API_PREFIX}/auth",
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        key="finrisk_refresh",
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite="strict",
        path=f"{settings.API_PREFIX}/auth",
    )


def _trusted_origin(origin: str) -> bool:
    origin = origin.rstrip("/")
    if origin in settings.allowed_origins:
        return True
    if settings.APP_ENV.strip().lower() != "production":
        from urllib.parse import urlsplit

        parsed_origin = urlsplit(origin)
        return parsed_origin.scheme == "http" and parsed_origin.hostname in {"localhost", "127.0.0.1", "::1"}
    return False


def _validate_auth_origin(request: Request, required: bool = False) -> None:
    origin = request.headers.get("origin")
    if origin is None and not required:
        return
    if origin and _trusted_origin(origin):
        return
    raise HTTPException(status_code=403, detail="Authentication requests must originate from an authorized application.")


def _token_response(access_token: str, user: dict) -> Token:
    return Token(
        access_token=access_token,
        token_type="bearer",
        user=UserResponse(
            id=str(user["_id"]),
            email=user["email"],
            full_name=user["full_name"],
            role=user["role"],
            created_at=user.get("created_at", ""),
        ),
    )


async def _check_login_lockout(db, email: str, client_host: str) -> str:
    key = login_rate_limit_key(email, client_host)
    record = await db.login_attempts.find_one({"_id": key})
    lock_until = _session_expiration(record.get("lock_until")) if record else None
    if lock_until and lock_until > datetime.now(timezone.utc):
        raise HTTPException(
            status_code=429,
            detail="Too many failed sign-in attempts. Try again later.",
            headers={"Retry-After": str(max(1, int((lock_until - datetime.now(timezone.utc)).total_seconds())))},
        )
    return key


async def _record_failed_login(db, key: str) -> None:
    now = datetime.now(timezone.utc)
    record = await db.login_attempts.find_one({"_id": key})
    window_start = _session_expiration(record.get("window_start")) if record else None
    if record and window_start and now - window_start < timedelta(minutes=15):
        attempts = int(record.get("attempts", 0)) + 1
        lock_until = now + timedelta(minutes=15) if attempts >= 5 else None
        await db.login_attempts.update_one(
            {"_id": key},
            {"$set": {"attempts": attempts, "lock_until": lock_until, "expires_at": now + timedelta(minutes=15)}},
        )
        return

    await db.login_attempts.update_one(
        {"_id": key},
        {"$set": {
            "attempts": 1,
            "window_start": now,
            "lock_until": None,
            "expires_at": now + timedelta(minutes=15),
        }},
    )
    if not record:
        try:
            await db.login_attempts.insert_one({
                "_id": key,
                "attempts": 1,
                "window_start": now,
                "lock_until": None,
                "expires_at": now + timedelta(minutes=15),
            })
        except DuplicateKeyError:
            await _record_failed_login(db, key)


@router.post("/register", response_model=Token)
async def register(user_data: UserCreate, request: Request, response: Response):
    _validate_auth_origin(request)
    db = get_database()
    existing = await db.users.find_one({"email": user_data.email.lower()})
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="An account with this email address already exists.",
        )

    user_id = f"USR-{uuid.uuid4().hex[:8].upper()}"
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")

    hashed_pw = get_password_hash(user_data.password)
    new_user = {
        "_id": user_id,
        "email": user_data.email.lower(),
        "full_name": user_data.full_name,
        "hashed_password": hashed_pw,
        "role": "risk_analyst",
        "created_at": now_str,
    }

    try:
        await db.users.insert_one(new_user)
    except DuplicateKeyError as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="An account with this email address already exists.",
        ) from error

    await record_audit_event(user_id, "auth.register", "user", user_id)
    access_token, refresh_token = await create_auth_session(new_user)
    _set_refresh_cookie(response, refresh_token)
    return _token_response(access_token, new_user)

@router.post("/login", response_model=Token)
async def login(credentials: UserLogin, request: Request, response: Response):
    _validate_auth_origin(request)
    db = get_database()
    client_host = request.client.host if request.client else "unknown"
    rate_limit_key = await _check_login_lockout(db, credentials.email, client_host)
    user = await db.users.find_one({"email": credentials.email.lower()})
    legacy_demo_ids = {"USR-ADMIN-DEMO", "USR-ANALYST-DEMO"}
    if (
        not user
        or str(user.get("_id")) in legacy_demo_ids
        or not verify_password(credentials.password, user.get("hashed_password", ""))
    ):
        await _record_failed_login(db, rate_limit_key)
        await record_audit_event(
            None,
            "auth.login.failed",
            "user",
            changes={"identity_supplied": bool(credentials.email)},
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect corporate email or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user_id = str(user["_id"])
    await db.login_attempts.delete_one({"_id": rate_limit_key})
    await record_audit_event(user_id, "auth.login", "user", user_id)
    access_token, refresh_token = await create_auth_session(user)
    _set_refresh_cookie(response, refresh_token)
    return _token_response(access_token, user)


@router.post("/refresh", response_model=Token)
async def refresh_session(request: Request, response: Response):
    _validate_auth_origin(request, required=True)
    refresh_token = request.cookies.get("finrisk_refresh")
    if not refresh_token:
        _clear_refresh_cookie(response)
        raise HTTPException(status_code=401, detail="A valid refresh session is required.")

    db = get_database()
    token_hash = hash_refresh_token(refresh_token)
    session = await db.auth_sessions.find_one({
        "refresh_token_hash": token_hash,
        "revoked": False,
    })
    expires_at = _session_expiration(session.get("expires_at")) if session else None
    now = datetime.now(timezone.utc)
    if not session or expires_at is None or expires_at <= now:
        _clear_refresh_cookie(response)
        raise HTTPException(status_code=401, detail="The refresh session is invalid or expired.")

    user = await db.users.find_one({"_id": session["user_id"]})
    if not user:
        await db.auth_sessions.update_one(
            {"_id": session["_id"]},
            {"$set": {"revoked": True, "revoked_at": now}},
        )
        _clear_refresh_cookie(response)
        raise HTTPException(status_code=401, detail="The refresh session is invalid or expired.")

    replacement_refresh_token = secrets.token_urlsafe(64)
    replacement_hash = hash_refresh_token(replacement_refresh_token)
    replacement_expiry = now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    rotation = await db.auth_sessions.update_one(
        {
            "_id": session["_id"],
            "refresh_token_hash": token_hash,
            "revoked": False,
        },
        {"$set": {
            "refresh_token_hash": replacement_hash,
            "expires_at": replacement_expiry,
            "last_used_at": now,
        }},
    )
    if rotation.modified_count != 1:
        _clear_refresh_cookie(response)
        raise HTTPException(status_code=401, detail="The refresh session has already been used.")

    access_token = create_access_token({
        "sub": str(user["_id"]),
        "sid": str(session["_id"]),
        "email": user["email"],
        "role": user["role"],
    })
    await record_audit_event(str(user["_id"]), "auth.session.refreshed", "user", str(user["_id"]))
    _set_refresh_cookie(response, replacement_refresh_token)
    return _token_response(access_token, user)

@router.get("/me", response_model=UserResponse)
async def get_me(current_user: dict = Depends(get_current_user)):
    return UserResponse(
        id=str(current_user["_id"]),
        email=current_user["email"],
        full_name=current_user["full_name"],
        role=current_user["role"],
        created_at=current_user.get("created_at", ""),
    )

@router.post("/logout")
async def logout(request: Request, response: Response, current_user: dict = Depends(get_current_user)):
    _validate_auth_origin(request)
    user_id = str(current_user["_id"])
    session_id = current_user.get("auth_session_id")
    if session_id:
        await get_database().auth_sessions.update_one(
            {"_id": session_id, "user_id": user_id},
            {"$set": {"revoked": True, "revoked_at": datetime.now(timezone.utc)}},
        )
    await record_audit_event(user_id, "auth.logout", "user", user_id)
    _clear_refresh_cookie(response)
    return {"success": True, "message": "Signed out."}

@router.get("/users", response_model=list[UserResponse])
async def list_users(current_admin: dict = Depends(get_current_admin)):
    db = get_database()
    cursor = db.users.find().sort("created_at", -1)
    users = await cursor.to_list(1000)
    return [
        UserResponse(
            id=str(user["_id"]),
            email=user["email"],
            full_name=user["full_name"],
            role=user.get("role", "user"),
            created_at=user.get("created_at", ""),
        )
        for user in users
    ]

@router.patch("/users/{user_id}/role", response_model=UserResponse)
async def update_user_role(
    user_id: str,
    data: UserRoleUpdate,
    current_admin: dict = Depends(get_current_admin),
):
    db = get_database()
    target = await db.users.find_one({"_id": user_id})
    if not target:
        raise HTTPException(status_code=404, detail="User account not found.")

    previous_role = target.get("role", "user")
    if previous_role == "admin" and data.role != "admin":
        admin_count = await db.users.count_documents({"role": "admin"})
        if admin_count <= 1:
            raise HTTPException(status_code=409, detail="The last administrator cannot be demoted.")

    if previous_role != data.role:
        await db.users.update_one({"_id": target["_id"]}, {"$set": {"role": data.role}})
        await record_audit_event(
            str(current_admin["_id"]),
            "auth.user_role.updated",
            "user",
            user_id,
            changes={"from": previous_role, "to": data.role},
        )
        target["role"] = data.role

    return UserResponse(
        id=str(target["_id"]),
        email=target["email"],
        full_name=target["full_name"],
        role=target.get("role", "user"),
        created_at=target.get("created_at", ""),
    )
