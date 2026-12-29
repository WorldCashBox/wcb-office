import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.desk.services.baobab import (
    attachment_id_from,
    channel_can_group,
    outbound_author,
    chat_id_from,
    files_url,
    group_error,
    group_route_retry,
    messages_route_is_fallback,
    offer_pdf_name,
    outbound_error,
    phone_key,
    pick_chat,
    pick_group_member,
    request_token,
    route_missing,
    send_accepted,
    send_payload,
)
from app.desk.services.baobab_groups import client_phones, phones_of
from app.desk.services.baobab_sync import manager_echo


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


def test_pick_chat_matches_max_dialog_by_name_when_phone_is_absent():
    chats = [
        {"id": "mx-name", "kind": "dialog", "channelId": "max-ch", "title": "Иванов Иван Иванович"},
        {"id": "tg-name", "kind": "dialog", "transport": "telegram", "title": "Иванов Иван Иванович"},
        {"id": "other", "kind": "dialog", "transport": "max", "title": "Петров Пётр"},
    ]
    assert pick_chat(chats, phone="89001234567", transport="max", title="Иванов Иван Иванович", channel_id="max-ch") == "mx-name"
    doubled = chats + [{"id": "mx-2", "kind": "dialog", "transport": "max", "title": "Иванов Иван Иванович"}]
    assert pick_chat(doubled, phone="89001234567", transport="max", title="Иванов Иван Иванович", channel_id="max-ch") == ""


def test_chat_id_from_response_shapes():
    assert chat_id_from({"id": "abc"}) == "abc"
    assert chat_id_from({"chat": {"id": "nested"}}) == "nested"
    assert chat_id_from({"dialog": {"chatId": "max-dialog"}}) == "max-dialog"
    assert chat_id_from({"ok": True}) == ""
    assert chat_id_from({"error": "CONTACT_AMBIGUOUS", "details": {"candidates": [{"id": "wa-2"}]}}) == "wa-2"


def test_outbound_error_is_readable():
    assert outbound_error({"error": "CONTACT_NOT_FOUND"}, "fail") == "В этом мессенджере нет человека с таким номером"
    assert "подключён" in outbound_error({"error": "CONTACT_LOOKUP_FAILED"}, "fail")
    assert "не нашёл" in outbound_error({"error": "CONTACT_LOOKUP_FAILED"}, "fail")
    assert outbound_error({"error": "SOMETHING"}, "fail") == "fail"
    assert outbound_error(None, "fail") == "fail"


def test_message_is_not_posted_twice_after_a_real_send_response():
    assert messages_route_is_fallback(404, {"detail": "Not Found"}) is True
    assert messages_route_is_fallback(405, None) is True
    assert messages_route_is_fallback(400, {"error": "CONTACT_LOOKUP_FAILED"}) is True
    assert messages_route_is_fallback(400, {"error": "ACTION_UNSUPPORTED"}) is True
    assert messages_route_is_fallback(400, {"error": "INVALID_MESSAGE"}) is False
    assert messages_route_is_fallback(200, {"id": "m1"}) is False
    assert messages_route_is_fallback(500, None) is False


def test_route_missing_does_not_retry_a_real_messenger_error():
    assert route_missing(404, {"error": "CONTACT_NOT_FOUND"}) is False
    assert route_missing(404, {"detail": "Not Found"}) is True
    assert route_missing(405, None) is True
    assert route_missing(200, None) is False
    assert send_accepted(200, {"id": "m1"}) is True
    assert send_accepted(201, {"id": "m1"}) is True
    assert send_accepted(409, {"error": "IDEMPOTENCY_CONFLICT"}) is True
    assert send_accepted(400, {"error": "INVALID_MESSAGE"}) is False


def test_outbound_author_reads_the_person_who_wrote():
    assert outbound_author({"sender": {"name": "Марина"}}) == "Марина"
    assert outbound_author({"authorName": "Анна"}) == "Анна"
    assert outbound_author({"from": "manager"}) == ""
    assert outbound_author({}) == ""


def test_offer_pdf_name_accepts_only_our_file():
    assert offer_pdf_name("/api/v1/desk/crm/files/schet-0004.pdf") == "schet-0004.pdf"
    assert offer_pdf_name("/api/v1/desk/crm/files/kp-0012.pdf?x=1") == "kp-0012.pdf"
    assert offer_pdf_name("/api/v1/desk/crm/files/../secret.pdf") == ""
    assert offer_pdf_name("https://evil.example/schet-0004.pdf") == ""
    assert offer_pdf_name("") == ""


def test_request_token_keeps_hyphen_and_min_length():
    assert request_token("office-4201-pdf-01") == "office-4201-pdf-01"
    assert len(request_token("m-1")) >= 8
    assert "-" in request_token("m-1")


def test_send_payload_uses_attachment_ids_array():
    body = send_payload("Счёт № 4", "office-4201-pdf-01", "dfbb7014-0eb4-436b-af50-242b68dc68d4")
    assert body["text"] == "Счёт № 4"
    assert body["requestId"] == "office-4201-pdf-01"
    assert body["attachmentIds"] == ["dfbb7014-0eb4-436b-af50-242b68dc68d4"]
    assert "attachmentId" not in body
    plain = send_payload("Привет", "m2outbound", "")
    assert "attachmentIds" not in plain


def test_files_url_is_the_one_shot_invoice_route():
    assert files_url("https://baobab.worldcashbox.ru/v1", "chat 1") == (
        "https://baobab.worldcashbox.ru/v1/chats/chat%201/files"
    )


def test_attachment_id_from_upload_response():
    assert attachment_id_from({"id": "att-1"}) == "att-1"
    assert attachment_id_from({"attachment": {"id": "att-2"}}) == "att-2"
    assert attachment_id_from({"data": {"message": {"attachments": [{"id": "att-3"}]}}}) == "att-3"
    assert attachment_id_from({}) == ""


def test_group_member_matches_phone_and_whatsapp_peer():
    members = [
        {"peer": "111@lid", "id": "a", "title": "Другой", "phone": "79001112233"},
        {"peer": "79243104418@s.whatsapp.net", "id": "b", "title": "Анна"},
    ]
    picked = pick_group_member(members, "8 924 310-44-18")
    assert picked is not None
    assert picked["peer"] == "79243104418@s.whatsapp.net"
    assert picked["id"] == "b"
    assert pick_group_member(members, "79000000000") is None


def test_group_channel_and_client_phones():
    assert channel_can_group({"transport": "max", "status": "connected"}) is True
    assert channel_can_group({"transport": "max", "status": "connected", "canCreateGroups": False}) is False
    assert channel_can_group({"transport": "max", "status": "connected", "permissions": {"canCreateGroups": False}}) is False
    assert channel_can_group({"transport": "email", "status": "connected"}) is False
    assert group_route_retry(403, {"error": "FORBIDDEN"}) is True
    assert group_route_retry(404, {}) is True
    assert group_route_retry(400, {"error": "INVALID_GROUP"}) is False
    assert phones_of("+7 924 310-44-18, 8 900 111-22-33") == ["79243104418", "79001112233"]
    assert client_phones({"phone": "89001112233", "contacts": [{"phone": "+7 924 310-44-18"}]}) == [
        "79001112233",
        "79243104418",
    ]
    assert "группы" in group_error({"error": "FORBIDDEN"}, "fail")


def test_manager_echo_skips_only_the_copy():
    existing = [{"id": "m1", "from": "manager", "text": "Привет", "ts": 1_000}]
    echo = {"id": "uuid", "from": "manager", "text": "Привет", "ts": 2_000}
    fresh = {"id": "m2", "from": "manager", "text": "Привет", "ts": 1_000 + 4 * 60 * 1000}
    client = {"id": "c1", "from": "client", "text": "Привет", "ts": 1_500}
    assert manager_echo(existing, echo) is True
    assert manager_echo(existing, fresh) is False
    assert manager_echo(existing, client) is False
