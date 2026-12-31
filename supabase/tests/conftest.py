"""Stands in for the API's own conftest, so its tests run against serve.ts.

Same fixtures, same names; but `client` talks to the Supabase backend, and each
test starts from wiped tables rather than a rolled-back transaction.
"""

import os
import re
from collections.abc import AsyncGenerator, Callable
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.db.base import import_models

import_models()
URL = os.environ["TEST_DATABASE_URL"].replace("postgres://", "postgresql+asyncpg://")


@pytest.fixture
async def db() -> AsyncGenerator[AsyncSession]:
    engine = create_async_engine(URL)
    async with engine.begin() as connection:
        await connection.execute(text("TRUNCATE auth.users, public.households CASCADE"))
    session = AsyncSession(bind=engine, expire_on_commit=False)
    yield session
    await session.close()
    await engine.dispose()


@pytest.fixture
async def client(db: AsyncSession) -> AsyncGenerator[httpx.AsyncClient]:
    async with httpx.AsyncClient(base_url=os.environ["TEST_SERVER"], timeout=30) as ac:
        yield ac


@pytest.fixture
def make_user(db: AsyncSession) -> Callable[..., object]:
    async def _make_user(
        *,
        email: str = "ada@example.com",
        password: str = "correct horse battery",
        first_name: str = "Ada",
        last_name: str = "Lovelace",
        is_active: bool = True,
        household: str | None = None,
    ) -> SimpleNamespace:
        values = {
            "id": uuid4(),
            "email": email.lower(),
            "password": password,
            "first": first_name,
            "last": last_name,
            "active": is_active,
            "home": household or "Home",
            "home_id": uuid4(),
        }
        for statement in (
            "INSERT INTO auth.users (id, email, password) VALUES (:id, :email, :password)",
            "INSERT INTO public.households (id, name) SELECT :home_id, CAST(:home AS varchar)"
            " WHERE NOT EXISTS (SELECT 1 FROM public.households WHERE name = :home)",
            "INSERT INTO public.users"
            " (id, household_id, email, first_name, last_name, is_active)"
            " SELECT :id, h.id, :email, :first, :last, :active"
            " FROM public.households h WHERE h.name = :home",
        ):
            named = set(re.findall(r":(\w+)", statement))
            await db.execute(text(statement), {k: v for k, v in values.items() if k in named})
        await db.commit()
        return SimpleNamespace(id=values["id"], email=values["email"], first_name=first_name)

    return _make_user


@pytest.fixture
def sign_in(client: httpx.AsyncClient, make_user: Callable[..., object]) -> Callable[..., object]:
    async def _sign_in(
        *,
        email: str = "ada@example.com",
        password: str = "correct horse battery",
        first_name: str = "Ada",
        household: str | None = None,
    ) -> SimpleNamespace:
        user = await make_user(
            email=email, password=password, first_name=first_name, household=household
        )
        response = await client.post(
            "/api/auth/login/", json={"email": email, "password": password}
        )
        assert response.status_code == 200, response.text
        return user

    return _sign_in
