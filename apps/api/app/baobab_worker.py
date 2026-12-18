"""Run from the Office root with PYTHONPATH=apps/api python -m app.baobab_worker."""

import asyncio
import logging
import os
import signal

from app.config import settings
from app.database import engine
from app.desk.services import agent_runtime, baobab_sync
from app.services import notify_client

log = logging.getLogger("office.baobab")


async def serve() -> None:
    settings.validate_production_security()
    if settings.yandex_oauth_token:
        os.environ.setdefault("YANDEX_OAUTH_TOKEN", settings.yandex_oauth_token)
    log.info("Baobab worker started pid=%d", os.getpid())
    try:
        async with notify_client.lifespan():
            try:
                await baobab_sync.run_forever()
            finally:
                # Turns spawned by ingest_user_message have their own DB sessions.
                turns = tuple(agent_runtime._detached_turns.values())
                if turns:
                    _, pending = await asyncio.wait(turns, timeout=25)
                    for turn in pending:
                        turn.cancel()
                    await asyncio.gather(*turns, return_exceptions=True)
    finally:
        await engine.dispose()
        log.info("Baobab worker stopped")


async def main() -> None:
    task = asyncio.create_task(serve(), name="baobab-sync")
    loop = asyncio.get_running_loop()
    signals = (signal.SIGINT, signal.SIGTERM) if os.name == "posix" else ()
    for sig in signals:
        loop.add_signal_handler(sig, task.cancel)
    try:
        await task
    except asyncio.CancelledError:
        pass
    finally:
        for sig in signals:
            loop.remove_signal_handler(sig)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    asyncio.run(main())
