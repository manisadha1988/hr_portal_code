from sqlalchemy.ext.asyncio import AsyncSession
from app.models.payroll import PayrollPeriod
from app.repositories.payroll_repository import PayrollRepository
from app.schemas.payroll import PayrollPeriodCreate


class PayrollService:
    def __init__(self, session: AsyncSession) -> None:
        self.repository = PayrollRepository(session)

    async def create_period(self, data: PayrollPeriodCreate) -> PayrollPeriod:
        if data.period_end < data.period_start:
            raise ValueError("Payroll period end must not precede period start")
        period = PayrollPeriod(**data.model_dump(mode="python"))
        return await self.repository.create_period(period)

    async def list_periods(self, limit: int = 50, offset: int = 0) -> list[PayrollPeriod]:
        return await self.repository.list_periods(limit, offset)
