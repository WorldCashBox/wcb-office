import json

from app.services.request_display import display_payload


def test_builder_history_and_original_submission():
    brief = dict(siteType="landing_services", city="Москва", companyName="Лён", niche="Одежда",
                 offerings="Подбор образа", prompt="Добавить фото", hasWebsite=False)
    payload = dict(name="Лён", phone="+7000", city="", comment="Контакт phone: +7000\n" + json.dumps(brief))
    shown = display_payload("site-digital", payload)
    assert shown["city"] == "Москва"
    assert shown["comment"].splitlines() == [
        "Лендинг для услуг", "Сфера деятельности — Одежда", "Предложение — Подбор образа",
        "Пожелания к сайту — Добавить фото", "Сайта пока нет",
    ]
    assert not payload["city"] and "siteType" in payload["comment"]
    assert display_payload("manual", payload) == payload


def test_chat_and_free_text():
    turns = [{"role": "user", "content": "Как заказать?"}, {"role": "assistant", "content": "Позвоните"}]
    payload = {"comment": "Обращение\n" + json.dumps(turns)}
    assert display_payload("site-digital", payload)["comment"] == "Обращение\nКлиент — Как заказать?\nПомощник — Позвоните"
    for text in ("{цена}", "Пожалуйста, напишите", "Контакт telegram: @example"):
        shown = display_payload("site-digital", {"comment": text})
        assert shown["comment"] == ("Telegram — @example" if "telegram" in text else text)


def test_truncated_builder_response():
    shown = display_payload("site-digital", {"comment": 'Текст\n[{"role":"user","content":"...'})
    assert shown["comment"] == "Текст\nЧасть ответа конструктора не удалось прочитать."
