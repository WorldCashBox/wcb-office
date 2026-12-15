import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.desk.services.baobab import chat_id_from, outbound_error, phone_key, pick_chat


def test_phone_key_normalizes_russian_numbers():
    assert phone_key("+7 (924) 310-44-18") == "79243104418"
    assert phone_key("8 924 310 44 18") == "79243104418"
    assert phone_key("9243104418") == "79243104418"
    assert phone_key("123") == ""


def test_pick_chat_matches_phone_and_transport():
    chats = [
        {"id": "wa-1", "kind": "dialog", "transport": "whatsapp", "title": "Клиент", "phone": "+7 924 310-44-18"},
        {"id": "mx-1", "kind": "dialog", "transport": "max", "title": "79243104418"},
        {"id": "broadcast", "kind": "channel", "transport": "max", "title": "79243104418"},
    ]
    assert pick_chat(chats, phone="89243104418", transport="max") == "mx-1"
    assert pick_chat(chats, phone="+7 924 310-44-18", transport="whatsapp") == "wa-1"
    assert pick_chat(chats, phone="+7 900 000-00-00", transport="max") == ""


def test_chat_id_from_response_shapes():
    assert chat_id_from({"id": "abc"}) == "abc"
    assert chat_id_from({"chat": {"id": "nested"}}) == "nested"
    assert chat_id_from({"ok": True}) == ""
    assert chat_id_from({"error": "CONTACT_AMBIGUOUS", "details": {"candidates": [{"id": "wa-2"}]}}) == "wa-2"


def test_outbound_error_is_readable():
    assert outbound_error({"error": "CONTACT_NOT_FOUND"}, "fail") == "В этом мессенджере нет человека с таким номером"
    assert outbound_error({"error": "SOMETHING"}, "fail") == "fail"
    assert outbound_error(None, "fail") == "fail"
