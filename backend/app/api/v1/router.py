from fastapi import APIRouter
from app.api.v1.routes import employee_setup, employees, leave, payroll, organizations

router = APIRouter()
router.include_router(organizations.router)
router.include_router(employees.router)
router.include_router(employee_setup.router)
router.include_router(payroll.router)
router.include_router(leave.router)
