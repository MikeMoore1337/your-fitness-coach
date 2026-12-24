from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints


class GroupInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    client_ids: list[Annotated[int, Field(strict=True, gt=0)]] = Field(max_length=1000)


class GroupUpdate(GroupInput):
    version: int = Field(gt=0)


class GroupView(BaseModel):
    id: int
    version: int
    name: str
    client_ids: list[int]
    count: int
