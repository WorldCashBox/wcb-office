"""Russian FIO helpers: Фамилия Имя Отчество ↔ parts + display name."""


def split_fio(full: str) -> tuple[str, str, str]:
    """Parse a single display name into last / first / middle.

    Convention in this product: «Фамилия Имя Отчество».
    A single token is treated as first name (e.g. seed «Админ»).
    """
    parts = (full or "").strip().split()
    if not parts:
        return "", "", ""
    if len(parts) == 1:
        return "", parts[0], ""
    if len(parts) == 2:
        return parts[0], parts[1], ""
    return parts[0], parts[1], " ".join(parts[2:])


def format_fio(last_name: str = "", first_name: str = "", middle_name: str = "") -> str:
    return " ".join(
        p for p in ((last_name or "").strip(), (first_name or "").strip(), (middle_name or "").strip()) if p
    )


def apply_fio(
    user: object,
    *,
    last_name: str | None = None,
    first_name: str | None = None,
    middle_name: str | None = None,
) -> list[str]:
    """Set FIO parts on a User-like object and refresh `name`. Returns changed field names."""
    changed: list[str] = []
    if last_name is not None:
        value = last_name.strip()
        if value != getattr(user, "last_name", ""):
            user.last_name = value  # type: ignore[attr-defined]
            changed.append("last_name")
    if first_name is not None:
        value = first_name.strip()
        if value != getattr(user, "first_name", ""):
            user.first_name = value  # type: ignore[attr-defined]
            changed.append("first_name")
    if middle_name is not None:
        value = middle_name.strip()
        if value != getattr(user, "middle_name", ""):
            user.middle_name = value  # type: ignore[attr-defined]
            changed.append("middle_name")
    if changed:
        new_name = format_fio(
            getattr(user, "last_name", "") or "",
            getattr(user, "first_name", "") or "",
            getattr(user, "middle_name", "") or "",
        )
        if new_name != getattr(user, "name", ""):
            user.name = new_name  # type: ignore[attr-defined]
            changed.append("name")
    return changed
