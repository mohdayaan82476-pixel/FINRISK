import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.config import settings
from app.database import db_manager
from app.routers import (
    auth,
    transactions,
    risk,
    documents,
    assistant,
    investigations,
    dashboard,
    reports,
    audit,
)

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("finrisk.main")


class AccessLogQueryRedactionFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        if record.name == "uvicorn.access" and isinstance(record.args, tuple) and len(record.args) >= 5:
            arguments = list(record.args)
            if isinstance(arguments[2], str):
                arguments[2] = arguments[2].split("?", 1)[0]
                record.args = tuple(arguments)
        return True


logging.getLogger("uvicorn.access").addFilter(AccessLogQueryRedactionFilter())


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup actions
    logger.info("Initializing FinRisk AI Backend Engine...")
    await db_manager.connect()
    try:
        from app.services.rag_service import get_genai_client
        get_genai_client()
        logger.info("RAG AI Assistant client initialized successfully.")
    except Exception as exc:
        logger.warning("Could not pre-initialize RAG AI client: %s", exc)
    yield
    # Shutdown actions
    logger.info("Shutting down FinRisk AI Backend Engine...")
    await db_manager.close()

app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="RAG-Powered Financial Risk Analysis & Monitoring System",
    lifespan=lifespan,
)

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

# Global Exception Handler
@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error(
        "Unhandled server error (%s) processing %s %s.",
        type(exc).__name__,
        request.method,
        request.url.path,
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An unexpected server error occurred. Please try again later."},
    )

# Include Routers under API prefix
api_routers = [
    auth.router,
    transactions.router,
    risk.router,
    documents.router,
    assistant.router,
    investigations.router,
    dashboard.router,
    reports.router,
    audit.router,
]

for router in api_routers:
    app.include_router(router, prefix=settings.API_PREFIX)
    # Also include router without prefix to support direct proxy / direct fetch requests seamlessly
    app.include_router(router)

@app.get("/health")
async def health_check():
    return {
        "status": "healthy",
        "service": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "database_connected": db_manager.is_connected,
        "storage_mode": "Local Resilient Store" if db_manager.using_fallback else "MongoDB Native",
    }
