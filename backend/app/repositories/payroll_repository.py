from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.payroll import PayrollPeriod


class PayrollRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def create_period(self, period: PayrollPeriod) -> PayrollPeriod:
        existing = await self.session.scalar(select(PayrollPeriod).where(PayrollPeriod.idempotency_key == period.idempotency_key))
        if existing:
            return existing
        self.session.add(period)
        await self.session.flush()
        return period

    async def list_periods(self, limit: int = 50, offset: int = 0) -> list[PayrollPeriod]:
        statement = select(PayrollPeriod).where(PayrollPeriod.is_deleted.is_(False)).limit(limit).offset(offset)
        result = await self.session.scalars(statement)
        return list(result)
