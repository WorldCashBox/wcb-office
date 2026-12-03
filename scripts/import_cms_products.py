"""Import an active product inventory exported from the Sites product list endpoint."""

import argparse
import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.database import SessionLocal  # noqa: E402
from app.services.products_inventory import (  # noqa: E402
    load_inventory,
    lock_inventory,
    reconcile_inventory,
)


async def run(
    org: str, site: str, inventory: dict[str, dict], apply: bool, archive_missing: bool
) -> None:
    async with SessionLocal.begin() as db:
        if apply:
            await lock_inventory(db, org, site)
        counts = await reconcile_inventory(
            db,
            org,
            site,
            inventory,
            apply=apply,
            archive_missing=archive_missing,
        )
    print(json.dumps({"applied": apply, **counts}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--org", required=True)
    parser.add_argument("--site", required=True)
    parser.add_argument(
        "--input", type=Path, required=True, help="Sites JSON export, or - for stdin."
    )
    parser.add_argument(
        "--apply", action="store_true", help="Write changes. Default is a dry run."
    )
    parser.add_argument(
        "--archive-missing",
        action="store_true",
        help="Archive entries absent from a complete inventory.",
    )
    options = parser.parse_args()
    try:
        raw = (
            sys.stdin.buffer.read()
            if options.input == Path("-")
            else options.input.read_bytes()
        )
        inventory = load_inventory(raw, options.site)
        if not inventory:
            raise ValueError("Empty inventory")
        asyncio.run(
            run(
                options.org,
                options.site,
                inventory,
                options.apply,
                options.archive_missing,
            )
        )
    except ValueError as exc:
        error = (
            exc.errors(include_input=False, include_context=False)
            if hasattr(exc, "errors")
            else str(exc)
        )
        parser.exit(2, f"{error}\n")
