"""Process-wide RSS samples. No client data or credentials in logs."""

import logging
from pathlib import Path


def log_memory(log: logging.Logger, job: str, count: int) -> None:
    try:
        lines = Path("/proc/self/status").read_text().splitlines()
        rss = next(line.split()[1] for line in lines if line.startswith("VmRSS:"))
    except (OSError, StopIteration):
        return
    log.info("sync=%s processed=%d process_rss_kib=%s", job, count, rss)
