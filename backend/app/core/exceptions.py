class DomainError(Exception):
    status_code = 400


class NotFoundError(DomainError):
    status_code = 404


class ConflictError(DomainError):
    status_code = 409


class ForbiddenError(DomainError):
    status_code = 403


class UnknownOptionError(DomainError):
    """A value that must come from Setup (branch, department, ...) is not an active option for the company."""
    status_code = 422


class InvalidAmountError(DomainError):
    status_code = 422
