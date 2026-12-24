- [x] Verify workspace instructions.
- [x] Clarify project requirements: jurisdiction-neutral HR/payroll architecture.
- [ ] Scaffold backend and frontend projects.
- [ ] Implement core backend foundation.
- [ ] Implement frontend shell.
- [ ] Configure Docker and documentation.
- [ ] Compile and validate.

# Repository Rules
- Backend: Python 3.12+, FastAPI, async SQLAlchemy 2.0, Alembic, Pydantic v2.
- Frontend: React, TypeScript, Vite, Tailwind, TanStack Query, React Hook Form, Zod.
- Use Decimal for money and NUMERIC for PostgreSQL monetary fields.
- Keep HTTP routes thin; business logic belongs in services.
- Use explicit async transactions and immutable payroll/audit records.
