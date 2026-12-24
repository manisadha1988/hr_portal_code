from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.v1.router import router
from app.core.config import get_settings
from app.core.exceptions import DomainError

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    yield


app = FastAPI(title=settings.app_name, version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True, allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(DomainError)
async def domain_error_handler(request: Request, exc: DomainError):
    return JSONResponse(status_code=exc.status_code, content={"title": exc.__class__.__name__, "status": exc.status_code, "detail": str(exc), "instance": str(request.url)})


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    # jsonable_encoder: validator errors can carry the raised exception in ctx, which plain JSON cannot serialize.
    return JSONResponse(status_code=422, content={"title": "Validation Error", "status": 422, "detail": jsonable_encoder(exc.errors()), "instance": str(request.url)})


@app.get("/")
async def root():
    return {
        "name": settings.app_name,
        "status": "running",
        "health": "/health",
        "documentation": "/docs",
        "openapi": "/openapi.json",
    }


@app.get("/health")
async def health():
    return {"status": "ok", "environment": settings.environment}


app.include_router(router, prefix="/api/v1")
