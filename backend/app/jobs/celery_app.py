from celery import Celery
from app.core.config import get_settings

settings = get_settings()
celery_app = Celery("hrportal", broker=settings.redis_url, backend=settings.redis_url)
celery_app.conf.update(task_track_started=True, task_acks_late=True, task_time_limit=3600, worker_max_tasks_per_child=100)


@celery_app.task(bind=True, autoretry_for=(Exception,), retry_backoff=True, retry_kwargs={"max_retries": 5})
def generate_payslip_pdf(self, payroll_line_id: str):
    return {"payroll_line_id": payroll_line_id, "status": "queued"}
