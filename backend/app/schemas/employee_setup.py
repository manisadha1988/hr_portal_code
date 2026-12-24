from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

MasterKind = Literal["branch", "department", "designation", "work_location"]


class MasterCreate(BaseModel):
    organization_id: UUID
    kind: MasterKind
    name: str = Field(min_length=1, max_length=100)


class MasterUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    is_active: bool | None = None
