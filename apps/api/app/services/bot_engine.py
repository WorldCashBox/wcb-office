"""Site-independent rules and prompt assembly. Only trusted site servers receive model inputs."""

import re
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Term = Annotated[str, Field(min_length=1, max_length=150)]


class Schema(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Rule(Schema):
    id: str = Field(pattern=r"^[a-z0-9_-]{1,64}$")
    label: str = Field(min_length=1, max_length=500)
    answer: str = Field(min_length=1, max_length=5000)
    keywords: list[Term] = Field(default_factory=list, max_length=60)
    previous: list[Term] = Field(default_factory=list, max_length=30)
    secondary: bool = False
    category: Literal["general", "equipment", "pricing", "support", "integration"] = (
        "general"
    )
    budget: Literal["low", "medium", "high"] | None = None
    catalog: Literal["price", "kso"] | None = None


class Selection(Schema):
    businessType: Literal["restaurant", "retail", "services"]
    size: Literal["small", "medium", "large"]
    budget: Literal["low", "medium", "high"]
    needs: list[Literal["pos", "marking", "integration", "accounting"]] = Field(
        max_length=4
    )


class Policy(Schema):
    version: int = Field(default=0, ge=0)
    products: dict[
        Annotated[
            str,
            Field(
                pattern=r"^(restaurant|retail|services)-(small|medium|large|accounting)$|^self-service$"
            ),
        ],
        list[Annotated[str, Field(pattern=r"^[a-z0-9_-]{1,100}$")]],
    ] = Field(default_factory=dict)
    mode: Literal["faq", "hybrid", "ai"] = "faq"
    knowledge: str = Field(default="", max_length=80000)
    instructions: str = Field(default="", max_length=8000)
    entries: list[Rule] = Field(default_factory=list, max_length=200)
    fallback: str = Field(
        default="Уточните, пожалуйста, что вас интересует.",
        min_length=1,
        max_length=5000,
    )

    @model_validator(mode="after")
    def check_rules(self):
        if any(r.id in {"fallback", "llm"} for r in self.entries) or len(
            set(r.id for r in self.entries)
        ) != len(self.entries):
            raise ValueError("Duplicate rule")
        if self.mode != "faq" and not self.instructions:
            raise ValueError("Instructions required")
        return self


class Turn(Schema):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=500)


class Question(Schema):
    message: str = Field(min_length=1, max_length=500)
    history: list[Turn] = Field(default_factory=list, max_length=12)
    catalog: str = Field(default="", max_length=8000)
    price: str = Field(default="", max_length=5000)
    kso: str = Field(default="", max_length=5000)


def default_policy(org, site):
    if org == "wcb" and site in {"evobox", "digital", "worldcashbox"}:
        return Policy.model_validate_json(
            (Path(__file__).parents[1] / "bot_defaults" / (site + ".json")).read_bytes()
        )
    return Policy()


def norm(text):
    return " ".join(
        re.sub(r"[^a-zа-я0-9]+", " ", text.lower().replace("ё", "е")).split()
    )


def choose(policy, q):
    msg = norm(q.message)
    last = next(
        (norm(t.content) for t in reversed(q.history) if t.role == "assistant"), ""
    )
    number = re.search(r"\d[\d ]*", msg)
    amount = int(number.group().replace(" ", "")) if number else None
    if amount is not None and re.match(r"(тыс|т р\b|к\b)", msg[number.end() :]):
        amount *= 1000
    best = None
    rank = (0, 0)
    for rule in policy.entries:
        if rule.previous and not any(
            norm(k) and norm(k) in last for k in rule.previous
        ):
            continue
        if rule.budget:
            if amount is None or rule.budget != (
                "low" if amount < 50000 else "medium" if amount < 200000 else "high"
            ):
                continue
        label = norm(rule.label)
        score = sum(
            2 if len(k) > 4 else 1 for k in rule.keywords if norm(k) and norm(k) in msg
        )
        if label and label in msg:
            score = 1000 + len(label)
        if rule.previous and not rule.keywords:
            score = 1
        priority = 1 if rule.secondary else 3 if rule.previous else 2
        if score and (priority, score) > rank:
            best, rank = rule, (priority, score)
    if not best:
        return dict(id="fallback", answer=policy.fallback, category="general")
    answer = best.answer
    if best.budget and amount is not None:
        answer = answer.replace("{budget}", format(amount, ",").replace(",", " "))
    if best.catalog:
        prices = getattr(q, best.catalog)
        if prices:
            answer = prices + ". " + answer
    return dict(id=best.id, answer=answer, category=best.category)


def context(text, question, limit=3500):
    if len(text) <= limit:
        return text
    terms = {w for w in norm(question).split() if len(w) > 2}
    chunks = [s[i : i + 900] for s in text.split("\n\n") for i in range(0, len(s), 900)]
    chunks.sort(key=lambda c: len(set(norm(c).split()) & terms), reverse=True)
    return "\n\n".join(chunks)[:limit]


def resolve(policy, q):
    faq = choose(policy, q)
    if policy.mode == "faq" or (policy.mode == "hybrid" and faq["id"] != "fallback"):
        return dict(kind="answer", reply=faq)
    kb = context(policy.knowledge, q.message)
    if q.catalog:
        kb += "\n" + q.catalog
    if faq["id"] != "fallback":
        kb += "\n" + faq["answer"]
    return dict(
        kind="model",
        reply=faq,
        system=policy.instructions,
        user=f"БАЗА ЗНАНИЙ:\n{kb}\n---\nВОПРОС КЛИЕНТА:\n{q.message}\nОтветь кратко, не больше 400 знаков.",
    )


def recommend(policy: Policy, selection: Selection):
    business, size, needs = selection.businessType, selection.size, selection.needs
    ids = []
    if "pos" in needs:
        ids.extend(policy.products.get(f"{business}-{size}", []))
        if business == "retail" and size == "large" and "marking" in needs:
            ids.extend(policy.products.get("self-service", []))
    if "accounting" in needs:
        ids.extend(policy.products.get(business + "-accounting", []))
    for service in ("integration", "marking"):
        if service in needs:
            ids.append(service + "-service")
    ceiling = {
        "low": 50000,
        "medium": 300000 if size == "large" else 200000,
        "high": None,
    }
    return {"ids": list(dict.fromkeys(ids)), "ceiling": ceiling[selection.budget]}
