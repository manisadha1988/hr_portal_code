from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import InvalidAmountError, NotFoundError
from app.models.organization import Organization
from app.services import payroll_calc as calc


async def rates_for(session: AsyncSession, organization_id: UUID) -> calc.StatutoryRates:
    organization = await session.get(Organization, organization_id)
    if organization is None:
        raise NotFoundError("Company not found")
    return calc.StatutoryRates.from_settings(organization.statutory_settings)


def derive(monthly_ctc: Decimal, pf_applicable: bool, esi_applicable: bool, rates: calc.StatutoryRates) -> dict[str, Decimal]:
    try:
        return calc.derive_components(monthly_ctc=monthly_ctc, pf_applicable=pf_applicable, esi_applicable=esi_applicable, rates=rates)
    except ValueError as exc:
        raise InvalidAmountError(str(exc)) from exc


def breakdown_text(components: dict[str, Decimal]) -> dict[str, str]:
    return {key: str(value) for key, value in components.items()}
