import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, Dict, Any, Tuple

from jose import JWTError, jwt
from passlib.context import CryptContext
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

from app.config import settings
from app.database import get_database


pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
security = HTTPBearer(auto_error=False)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return pwd_context.verify(plain_password, hashed_password)


def get_password_hash(password: str) -> str:
    return pwd_context.hash(password)


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    now = datetime.now(timezone.utc)
    expires_at = now + (expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES))
    to_encode = {**data, "iat": now, "exp": expires_at}
    return jwt.encode(to_encode, settings.JWT_SECRET_KEY, algorithm="HS256")


def hash_refresh_token(refresh_token: str) -> str:
    return hashlib.sha256(refresh_token.encode("utf-8")).hexdigest()


async def create_auth_session(user: Dict[str, Any]) -> Tuple[str, str]:
    session_id = uuid.uuid4().hex
    refresh_token = secrets.token_urlsafe(64)
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    user_id = str(user["_id"])

    await get_database().auth_sessions.insert_one({
        "_id": session_id,
        "user_id": user_id,
        "refresh_token_hash": hash_refresh_token(refresh_token),
        "created_at": now,
        "expires_at": expires_at,
        "revoked": False,
    })
    access_token = create_access_token({
        "sub": user_id,
        "sid": session_id,
        "email": user["email"],
        "role": user["role"],
    })
    return access_token, refresh_token


def _session_expiration(value: Any) -> Optional[datetime]:
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError:
            return None
    else:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


async def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> Dict[str, Any]:
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate authentication credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication is required.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        payload = jwt.decode(
            credentials.credentials,
            settings.JWT_SECRET_KEY,
            algorithms=["HS256"],
        )
    except JWTError as error:
        raise credentials_exception from error

    user_id = payload.get("sub")
    session_id = payload.get("sid")
    if not isinstance(user_id, str) or not isinstance(session_id, str):
        raise credentials_exception

    db = get_database()
    session = await db.auth_sessions.find_one({
        "_id": session_id,
        "user_id": user_id,
        "revoked": False,
    })
    session_expires_at = _session_expiration(session.get("expires_at")) if session else None
    if session_expires_at is None or session_expires_at <= datetime.now(timezone.utc):
        raise credentials_exception

    user = await db.users.find_one({"_id": user_id})
    if user is None:
        raise credentials_exception

    user["id"] = str(user["_id"])
    user["auth_session_id"] = session_id
    return user


async def get_current_admin(current_user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
    if current_user.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operation restricted to Administrators only.",
        )
    return current_user


async def get_current_analyst(current_user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
    if current_user.get("role") not in {"admin", "risk_analyst", "user"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has read-only access.",
        )
    return current_user


def login_rate_limit_key(email: str, client_host: str) -> str:
    value = f"{email.strip().lower()}:{client_host}".encode("utf-8")
    return hmac.new(settings.JWT_SECRET_KEY.encode("utf-8"), value, hashlib.sha256).hexdigest()
