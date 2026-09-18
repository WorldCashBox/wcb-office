"""One-shot: rename file_links.entity_type kanban_card → task_card.

  cd apps/api && python -m scripts.migrate_kanban_card_entity
"""

from __future__ import annotations

import asyncio

from sqlalchemy import text

from app.database import SessionLocal


async def main() -> None:
    async with SessionLocal() as db:
        result = await db.execute(
            text(
                "UPDATE file_links SET entity_type = 'task_card' "
                "WHERE entity_type = 'kanban_card'"
            )
        )
        await db.commit()
        print(f"updated {result.rowcount} file_links rows")


if __name__ == "__main__":
    asyncio.run(main())
