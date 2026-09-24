# Office schema migrations (Alembic)

Schema changes go through Alembic revisions in `versions/`.

- Fresh DB: `alembic upgrade head`
- Existing unversioned DB: see `scripts/migrations.py` (compare → stamp)
- Do not use `Base.metadata.create_all()` in production runtime

DSN comes from `DATABASE_URL` / app settings. Never put passwords in this tree.
