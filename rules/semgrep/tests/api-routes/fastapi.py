# Test cases for phase2/rules/semgrep/api-routes/fastapi.yml (NOT RUN YET; decorator range semantics UNVERIFIED).
# UNCERTAIN: the "ruleid: a, b" comma form for two rules matching the same line (semgrep documents it; verify).
from fastapi import APIRouter, Depends, FastAPI

app = FastAPI()
# ruleid: api-route-fastapi-router-prefix
router = APIRouter(prefix="/items")
# ok: api-route-fastapi-router-prefix
plain_router = APIRouter()
# ruleid: api-route-fastapi-router-auth, api-route-fastapi-depends-auth
secure_router = APIRouter(dependencies=[Depends(get_current_user)])
# ok: api-route-fastapi-router-auth
open_router = APIRouter(dependencies=[Depends(rate_limit)])

# ruleid: api-route-fastapi-include-prefix
app.include_router(router, prefix="/v1")
# ruleid: api-route-fastapi-include
app.include_router(plain_router)


# ruleid: api-route-fastapi-route
@router.get("/")
def list_items():
    return []


# ruleid: api-route-fastapi-route
@router.post("/{item_id}")
# ruleid: api-route-fastapi-depends-auth
async def create(item_id: int, user=Depends(get_current_user)):
    return {}


# ruleid: api-route-fastapi-route-dynamic
@router.delete(f"/{PREFIX}/x")
def remove():
    return {}


# ok: api-route-fastapi-route
@router.on_event("startup")
def startup():
    pass


# ok: api-route-fastapi-route
@app.middleware("http")
async def add_header(request, call_next):
    return await call_next(request)
