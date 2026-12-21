"""
WorldCashbox Desktop Agent — руки ИИ на ПК сотрудника.

Решения только у нейросети (Grok): скриншот → advise → жест.
Локальных сценариев/шаблонов задач нет — только исполнение click/type/open/focus.
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import re
import socket
import subprocess
import sys
import time
import webbrowser
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv

from loop_guard import conclusion_ready, gesture_fingerprint, is_loop, normalize_open_target, recovery_hint

def _agent_root() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


ROOT = _agent_root()
load_dotenv(ROOT / ".env", override=True)

API_URL = (os.getenv("API_URL") or "https://office.worldcashbox.ru").rstrip("/")
EMAIL = os.getenv("EMAIL") or ""
PASSWORD = os.getenv("PASSWORD") or ""
PAIRING_CODE = (os.getenv("PAIRING_CODE") or "").strip()
MACHINE_ID = os.getenv("MACHINE_ID") or socket.gethostname()
LOCAL_HEALTH_PORT = int(os.getenv("LOCAL_HEALTH_PORT") or "39217")
POLL_SECONDS = float(os.getenv("POLL_SECONDS") or "1.5")
DESK_TASKS = "/api/v1/desk/desktop-tasks"
STATE_PATH = Path(
    os.getenv("AGENT_STATE_PATH")
    or (Path(os.environ.get("APPDATA") or str(Path.home())) / "WCB" / "office-desktop-agent.json")
)
SAFE_MODE = (os.getenv("SAFE_MODE") or "1").strip() not in ("0", "false", "False")
# 0 = работать до цели, отмены или зацикливания. Положительное число — необязательный потолок.
MAX_STEPS = int(os.getenv("MAX_STEPS") or "0")
LOOP_RECOVERIES = int(os.getenv("LOOP_RECOVERIES") or "2")
# 0 = не уменьшать. Каждый агент шлёт монитор как есть.
SHOT_MAX_W = int(os.getenv("SHOT_MAX_W") or "1920")
SHOT_QUALITY = int(os.getenv("SHOT_QUALITY") or "75")
# 0 = весь монитор. 1 = только активное окно.
SHOT_FOREGROUND = (os.getenv("SHOT_FOREGROUND") or "0").strip() in ("1", "true", "True")


def _enable_dpi_awareness() -> None:
    """Иначе mss (физ. пиксели) и pyautogui (логические) расходятся → клики мимо."""
    import ctypes

    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)  # PER_MONITOR_AWARE
        return
    except Exception:
        pass
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass


_enable_dpi_awareness()

try:
    import pyautogui

    pyautogui.FAILSAFE = True
    pyautogui.PAUSE = 0.05
except Exception as exc:  # pragma: no cover
    print("Нужен pyautogui:", exc)
    sys.exit(1)


def _load_state() -> dict[str, Any]:
    try:
        if STATE_PATH.is_file():
            return json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def _save_state(data: dict[str, Any]) -> None:
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    STATE_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def _normalize_pairing_paste(raw: str) -> str:
    text = (raw or "").strip()
    if not text:
        return ""
    alnum = "".join(ch for ch in text.upper() if ch.isalnum())
    if len(alnum) == 8:
        return f"{alnum[:4]}-{alnum[4:]}"
    return text


def _clipboard_text(root: Any) -> str:
    try:
        root.update()
        return (root.clipboard_get() or "").strip()
    except Exception:
        return ""


def _prompt_pairing_code() -> str:
    """Окно ввода кода: Ctrl+V, ПКМ, кнопка «Вставить», автоподстановка из буфера."""
    try:
        import tkinter as tk
    except Exception:
        return ""

    result: list[str] = []

    root = tk.Tk()
    root.withdraw()

    dlg = tk.Toplevel(root)
    dlg.title("WCB Desktop Agent")
    dlg.attributes("-topmost", True)
    dlg.resizable(False, False)
    dlg.grab_set()

    tk.Label(dlg, text="Код из Office", font=("Segoe UI", 11, "bold")).pack(
        padx=18, pady=(14, 4), anchor="w"
    )
    tk.Label(
        dlg,
        text="Задачи на ПК → «Подключить этот ПК» → «Скопировать код»",
        font=("Segoe UI", 9),
        fg="#444",
        wraplength=380,
        justify="left",
    ).pack(padx=18, pady=(0, 10), anchor="w")

    var = tk.StringVar()
    prefilled = _normalize_pairing_paste(_clipboard_text(root))
    if prefilled:
        var.set(prefilled)

    entry = tk.Entry(dlg, textvariable=var, font=("Consolas", 16), width=18, justify="center")
    entry.pack(padx=18, pady=6)
    entry.focus_force()
    entry.icursor(tk.END)
    if prefilled:
        entry.select_range(0, tk.END)

    def paste_from_clipboard(_event: Any = None) -> str:
        text = _normalize_pairing_paste(_clipboard_text(root))
        if text:
            var.set(text)
            entry.select_range(0, tk.END)
            entry.focus_force()
        return "break"

    for seq in ("<Control-v>", "<Control-V>", "<Control-Key-v>", "<Shift-Insert>"):
        entry.bind(seq, paste_from_clipboard)
        dlg.bind(seq, paste_from_clipboard)

    menu = tk.Menu(dlg, tearoff=0)
    menu.add_command(label="Вставить", command=lambda: paste_from_clipboard())
    menu.add_command(label="Выделить всё", command=lambda: entry.select_range(0, tk.END))

    def show_menu(event: Any) -> None:
        menu.tk_popup(event.x_root, event.y_root)

    entry.bind("<Button-3>", show_menu)

    def ok() -> None:
        result.append(var.get().strip())
        dlg.destroy()

    def cancel() -> None:
        dlg.destroy()

    row = tk.Frame(dlg)
    row.pack(padx=18, pady=(8, 16), fill="x")
    tk.Button(row, text="Вставить из буфера", command=paste_from_clipboard).pack(side="left")
    tk.Button(row, text="OK", command=ok, width=11).pack(side="right")
    tk.Button(row, text="Отмена", command=cancel, width=11).pack(side="right", padx=(0, 6))

    entry.bind("<Return>", lambda _e: ok())
    entry.bind("<Escape>", lambda _e: cancel())
    dlg.protocol("WM_DELETE_WINDOW", cancel)

    dlg.update_idletasks()
    w, h = dlg.winfo_reqwidth(), dlg.winfo_reqheight()
    x = (dlg.winfo_screenwidth() // 2) - (w // 2)
    y = (dlg.winfo_screenheight() // 2) - (h // 2)
    dlg.geometry(f"+{x}+{y}")

    # Буфер мог обновиться после «Скопировать код» в браузере — подтянем ещё раз.
    dlg.after(200, paste_from_clipboard)

    root.wait_window(dlg)
    root.destroy()
    return result[0] if result else ""


def _start_health_server(api: "Api") -> None:
    from http.server import BaseHTTPRequestHandler, HTTPServer
    import threading

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args: Any) -> None:
            return

        def do_GET(self) -> None:
            if self.path.split("?", 1)[0] != "/health":
                self.send_response(404)
                self.end_headers()
                return
            body = json.dumps(
                {
                    "ok": True,
                    "machine_id": MACHINE_ID,
                    "email": api.email or EMAIL,
                }
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = HTTPServer(("127.0.0.1", LOCAL_HEALTH_PORT), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(f"Health http://127.0.0.1:{LOCAL_HEALTH_PORT}/health")


class Api:
    def __init__(self) -> None:
        self.token = ""
        self.refresh_token = ""
        self.org_id = ""
        self.email = ""
        self.client = httpx.Client(timeout=120.0)

    def _headers(self) -> dict[str, str]:
        h = {"Content-Type": "application/json"}
        if self.token:
            h["Authorization"] = f"Bearer {self.token}"
        if self.org_id:
            h["X-Org-Id"] = self.org_id
        return h

    def apply_tokens(self, data: dict[str, Any]) -> None:
        self.token = data["access_token"]
        self.refresh_token = data.get("refresh_token") or self.refresh_token
        self.org_id = data.get("org_id") or self.org_id
        self.email = data.get("email") or self.email
        _save_state(
            {
                "access_token": self.token,
                "refresh_token": self.refresh_token,
                "org_id": self.org_id,
                "email": self.email,
                "machine_id": MACHINE_ID,
                "api_url": API_URL,
            }
        )

    def load_saved(self) -> bool:
        st = _load_state()
        if not st.get("access_token"):
            return False
        if st.get("machine_id") and st.get("machine_id") != MACHINE_ID:
            return False
        if st.get("api_url") and st.get("api_url").rstrip("/") != API_URL:
            return False
        self.token = st["access_token"]
        self.refresh_token = st.get("refresh_token") or ""
        self.org_id = st.get("org_id") or ""
        self.email = st.get("email") or ""
        return True

    def refresh(self) -> bool:
        if not self.refresh_token:
            return False
        r = self.client.post(
            f"{API_URL}{DESK_TASKS}/agent/refresh",
            json={"refresh_token": self.refresh_token},
        )
        if r.status_code >= 400:
            return False
        self.apply_tokens(r.json())
        return True

    def pair(self, code: str) -> None:
        r = self.client.post(
            f"{API_URL}{DESK_TASKS}/agent/pairing/complete",
            json={"code": code, "machine_id": MACHINE_ID, "label": MACHINE_ID},
        )
        r.raise_for_status()
        data = r.json()
        self.apply_tokens(data)
        print(f"OK paired as {self.email} · org={self.org_id} · machine={MACHINE_ID}")

    def login(self) -> None:
        r = self.client.post(
            f"{API_URL}/api/v1/auth/login",
            json={"email": EMAIL, "password": PASSWORD},
        )
        r.raise_for_status()
        data = r.json()
        user = data.get("user") or {}
        self.apply_tokens(
            {
                "access_token": data["access_token"],
                "refresh_token": "",
                "org_id": user.get("org_id") or "",
                "email": user.get("email") or EMAIL,
            }
        )
        print(f"OK login as {self.email} · org={self.org_id} · machine={MACHINE_ID}")

    def ensure_auth(self) -> None:
        code = PAIRING_CODE or (sys.argv[1] if len(sys.argv) > 1 else "")
        if self.load_saved() and self.refresh():
            print(f"OK session restored · {self.email}")
            return
        if self.load_saved() and self.token:
            print(f"OK session restored · {self.email}")
            return
        if code:
            self.pair(code)
            return
        if EMAIL and PASSWORD:
            self.login()
            return
        code = _prompt_pairing_code()
        if code:
            self.pair(code)
            return
        raise SystemExit(
            "Нет сохранённой сессии. В Office: «Подключить этот ПК», затем введите код в окне агента."
        )

    def heartbeat(self) -> None:
        try:
            self.client.post(
                f"{API_URL}{DESK_TASKS}/agent/heartbeat",
                headers=self._headers(),
                json={"machine_id": MACHINE_ID, "label": MACHINE_ID},
                timeout=10.0,
            )
        except Exception:
            pass

    def claim(self) -> dict[str, Any] | None:
        r = self.client.post(
            f"{API_URL}{DESK_TASKS}/agent/next",
            headers=self._headers(),
            json={"machine_id": MACHINE_ID},
        )
        if r.status_code == 401:
            if self.refresh():
                return self.claim()
            raise RuntimeError("Сессия истекла — подключите ПК снова из Office")
        r.raise_for_status()
        if r.status_code == 204 or not r.content or r.text in ("null", ""):
            return None
        return r.json()

    def get(self, task_id: str) -> dict[str, Any]:
        r = self.client.get(
            f"{API_URL}{DESK_TASKS}/{task_id}",
            headers=self._headers(),
        )
        r.raise_for_status()
        return r.json()

    def advise(
        self,
        task_id: str,
        note: str,
        img_w: int,
        img_h: int,
        jpeg_b64: str,
        timeout: float = 40.0,
    ) -> dict[str, Any]:
        r = self.client.post(
            f"{API_URL}{DESK_TASKS}/{task_id}/agent/advise",
            headers=self._headers(),
            json={
                "machine_id": MACHINE_ID,
                "screenshot_note": note,
                "screen_width": img_w,
                "screen_height": img_h,
                "screenshot_jpeg_b64": jpeg_b64,
            },
            timeout=timeout,
        )
        r.raise_for_status()
        return r.json()

    def report(self, task_id: str, **body: Any) -> dict[str, Any]:
        payload = {"machine_id": MACHINE_ID, **body}
        r = self.client.post(
            f"{API_URL}{DESK_TASKS}/{task_id}/agent/action",
            headers=self._headers(),
            json=payload,
        )
        r.raise_for_status()
        return r.json()


def _foreground_hwnd_rect() -> tuple[int, int, int, int, int] | None:
    """hwnd и видимые границы активного окна, без тени DWM."""
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return None
    rect = wintypes.RECT()
    try:
        hr = ctypes.windll.dwmapi.DwmGetWindowAttribute(
            hwnd, 9, ctypes.byref(rect), ctypes.sizeof(rect)
        )
    except Exception:
        hr = -1
    if hr != 0 and not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
        return None
    left, top, right, bottom = int(rect.left), int(rect.top), int(rect.right), int(rect.bottom)
    w, h = max(1, right - left), max(1, bottom - top)
    if w < 100 or h < 100:
        return None
    return int(hwnd), left, top, w, h


def grab_screenshot() -> tuple[str, int, int, float, float, int, int, str]:
    """
    Скрин активного окна (крупный UI) → JPEG.
    Returns: b64, img_w, img_h, scale_x, scale_y, origin_x, origin_y, note
    screen_x = origin_x + image_x * scale_x
    """
    from PIL import Image

    import mss

    origin_x = 0
    origin_y = 0
    region = None
    title = _foreground_title()

    if SHOT_FOREGROUND:
        fr = _foreground_hwnd_rect()
        if fr:
            _hwnd, left, top, w, h = fr
            origin_x, origin_y = left, top
            region = {"left": left, "top": top, "width": w, "height": h}

    with mss.MSS() as sct:
        if region is None:
            mon = sct.monitors[1] if len(sct.monitors) > 1 else sct.monitors[0]
            origin_x, origin_y = int(mon["left"]), int(mon["top"])
            raw = sct.grab(mon)
        else:
            raw = sct.grab(region)
        img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")

    full_w, full_h = img.size
    img_w, img_h = full_w, full_h
    if SHOT_MAX_W > 0 and full_w > SHOT_MAX_W:
        ratio = SHOT_MAX_W / float(full_w)
        img_w = SHOT_MAX_W
        img_h = max(1, int(full_h * ratio))
        img = img.resize((img_w, img_h), Image.Resampling.LANCZOS)

    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=SHOT_QUALITY, optimize=True)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    scale_x = full_w / float(img_w)
    scale_y = full_h / float(img_h)
    note = (
        f"origin=({origin_x},{origin_y}); full={full_w}x{full_h}; "
        f"img={img_w}x{img_h}; fg={title!r}; mode={'window' if region else 'monitor'}"
    )
    return b64, img_w, img_h, scale_x, scale_y, origin_x, origin_y, note


def _foreground_title() -> str:
    try:
        import ctypes

        user32 = ctypes.windll.user32
        hwnd = user32.GetForegroundWindow()
        length = user32.GetWindowTextLengthW(hwnd)
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        return buf.value or ""
    except Exception:
        return ""


def _set_clipboard(text: str) -> bool:
    """Unicode-буфер через Win32. Указатели 64-битные, иначе SetClipboardData молча не срабатывает."""
    import ctypes
    from ctypes import wintypes

    CF_UNICODETEXT = 13
    GMEM_MOVEABLE = 0x0002
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalUnlock.restype = wintypes.BOOL
    kernel32.GlobalFree.argtypes = [ctypes.c_void_p]
    kernel32.GlobalFree.restype = ctypes.c_void_p
    user32.OpenClipboard.argtypes = [wintypes.HWND]
    user32.OpenClipboard.restype = wintypes.BOOL
    user32.EmptyClipboard.restype = wintypes.BOOL
    user32.SetClipboardData.argtypes = [wintypes.UINT, ctypes.c_void_p]
    user32.SetClipboardData.restype = ctypes.c_void_p
    user32.CloseClipboard.restype = wintypes.BOOL
    user32.GetClipboardData.argtypes = [wintypes.UINT]
    user32.GetClipboardData.restype = ctypes.c_void_p

    opened = False
    for _ in range(8):
        if user32.OpenClipboard(None):
            opened = True
            break
        time.sleep(0.05)
    if not opened:
        return False
    h_mem = None
    try:
        if not user32.EmptyClipboard():
            return False
        data = text.encode("utf-16-le") + b"\x00\x00"
        h_mem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(data))
        if not h_mem:
            return False
        ptr = kernel32.GlobalLock(h_mem)
        if not ptr:
            return False
        ctypes.memmove(ptr, data, len(data))
        kernel32.GlobalUnlock(h_mem)
        if not user32.SetClipboardData(CF_UNICODETEXT, h_mem):
            return False
        h_mem = None
        return True
    except Exception:
        return False
    finally:
        if h_mem:
            kernel32.GlobalFree(h_mem)
        if opened:
            user32.CloseClipboard()


def _ctrl_v() -> None:
    """Ctrl+V по виртуальным кодам. pyautogui на русской раскладке шлёт не ту клавишу, и Word молчит."""
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    INPUT_KEYBOARD = 1
    KEYEVENTF_KEYUP = 0x0002
    VK_CONTROL = 0x11
    VK_V = 0x56

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = (
            ("wVk", wintypes.WORD),
            ("wScan", wintypes.WORD),
            ("dwFlags", wintypes.DWORD),
            ("time", wintypes.DWORD),
            ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
        )

    class INPUT(ctypes.Structure):
        _fields_ = (("type", wintypes.DWORD), ("ki", KEYBDINPUT))

    def _tap(vk: int, up: bool) -> None:
        flags = KEYEVENTF_KEYUP if up else 0
        inp = INPUT(type=INPUT_KEYBOARD, ki=KEYBDINPUT(vk, 0, flags, 0, None))
        user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(inp))

    _tap(VK_CONTROL, False)
    time.sleep(0.04)
    _tap(VK_V, False)
    time.sleep(0.04)
    _tap(VK_V, True)
    time.sleep(0.02)
    _tap(VK_CONTROL, True)


def _click_client_center() -> None:
    """Клик в центр содержимого активного окна, чтобы курсор встал в лист, а не в серую поляну."""
    import ctypes
    from ctypes import wintypes

    if _hands_off_title():
        return
    user32 = ctypes.windll.user32
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return
    rect = wintypes.RECT()
    if not user32.GetClientRect(hwnd, ctypes.byref(rect)):
        return
    pt = wintypes.POINT(max(rect.right // 2, 1), max(rect.bottom // 2, 1))
    user32.ClientToScreen(hwnd, ctypes.byref(pt))
    pyautogui.click(int(pt.x), int(pt.y))
    time.sleep(0.12)


def _type_into_word(text: str) -> str | None:
    """Печатает в открытый Word через его курсор. Символы появляются на листе, буфер не трогаем."""
    if "word" not in _foreground_title().lower():
        return None
    try:
        import win32com.client
    except ImportError:
        return None
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    last_err = ""
    for _attempt in range(4):
        try:
            word = win32com.client.dynamic.Dispatch(win32com.client.GetActiveObject("Word.Application"))
            word.Visible = True
            try:
                word.Activate()
            except Exception:
                pass
            selection = word.Selection
            try:
                selection.EndKey(Unit=6)
            except Exception:
                pass
            for line in lines:
                if line:
                    selection.TypeText(line)
                selection.TypeParagraph()
                time.sleep(0.03)
            try:
                word.ActiveWindow.Activate()
            except Exception:
                pass
            return f"typed:{text[:80]} (len={len(text)})"
        except Exception as exc:
            last_err = str(exc)
            time.sleep(0.4)
    print(f"  word type failed: {last_err}")
    return None


def _type_chars(text: str) -> str:
    """Короткий ввод — по символам. Длинный текст модель уже написала: вставляем целиком в активное окно."""
    if len(text) > 100:
        return _paste_text(text)
    written = _type_into_word(text)
    if written:
        return written
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    INPUT_KEYBOARD = 1
    KEYEVENTF_KEYUP = 0x0002
    KEYEVENTF_UNICODE = 0x0004
    VK_RETURN = 0x0D

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = (
            ("wVk", wintypes.WORD),
            ("wScan", wintypes.WORD),
            ("dwFlags", wintypes.DWORD),
            ("time", wintypes.DWORD),
            ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
        )

    class INPUT(ctypes.Structure):
        _fields_ = (("type", wintypes.DWORD), ("ki", KEYBDINPUT))

    def _send(vk: int, scan: int, flags: int) -> None:
        inp = INPUT(type=INPUT_KEYBOARD, ki=KEYBDINPUT(vk, scan, flags, 0, None))
        user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(inp))

    def _unicode(ch: str) -> None:
        code = ord(ch)
        if code <= 0xFFFF:
            units = (code,)
        else:
            base = code - 0x10000
            units = (0xD800 + (base >> 10), 0xDC00 + (base & 0x3FF))
        for unit in units:
            _send(0, unit, KEYEVENTF_UNICODE)
            _send(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)

    n = 0
    for ch in text:
        if ch == "\r":
            continue
        if ch == "\n":
            _send(VK_RETURN, 0, 0)
            _send(VK_RETURN, 0, KEYEVENTF_KEYUP)
        else:
            _unicode(ch)
        n += 1
        time.sleep(0.016)
    return f"typed:{text[:80]} (len={n})"


def _paste_text(text: str) -> str:
    """Всегда через буфер. pyautogui.write ломает кириллицу — не используем."""
    for _attempt in range(3):
        if _set_clipboard(text):
            time.sleep(0.08)
            _ctrl_v()
            time.sleep(0.15)
            return f"paste:{text[:80]} (len={len(text)})"
        time.sleep(0.1)
    return f"FAIL_clipboard:{text[:40]}"


def _scene_sig(jpeg_b64: str) -> str:
    """Грубый отпечаток кадра. Мигание каретки не считается изменением экрана."""
    from PIL import Image

    raw = base64.b64decode(jpeg_b64)
    img = Image.open(io.BytesIO(raw)).convert("L").resize((48, 27))
    return hashlib.sha256(img.tobytes()).hexdigest()[:16]


def focus_window_containing(*needles: str) -> bool:
    """Надёжный фокус окна по заголовку (Win32), без клика «наугад» по скрину."""
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    needles_l = [n.lower() for n in needles if n]
    found: list[tuple[int, str]] = []

    @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
    def _enum(hwnd, _lparam):  # type: ignore[misc]
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value or ""
        low = title.lower()
        if any(n in low for n in needles_l):
            found.append((int(hwnd), title))
        return True

    user32.EnumWindows(_enum, 0)
    if not found:
        return False
    generic = {"chrome", "edge", "firefox", "msedge", "opera", "brave", "браузер"}
    specific = [n for n in needles_l if n not in generic]

    def _rank(item: tuple[int, str]) -> tuple[int, int, int]:
        low = item[1].lower()
        # журнал самого агента — не рабочее окно
        desk = 1 if ("ход выполнения" in low or "localhost:3011" in low) else 0
        hit = max((len(n) for n in specific if n in low), default=0)
        return (desk, -hit, -len(item[1]))

    found.sort(key=_rank)
    hwnd = found[0][0]
    # SW_RESTORE (9) СЖИМАЕТ развёрнутое окно — только если свёрнуто в трей
    SW_RESTORE, SW_SHOW, SW_MAXIMIZE = 9, 5, 3
    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, SW_RESTORE)
    else:
        user32.ShowWindow(hwnd, SW_SHOW)
    # для браузера — на весь экран, чтобы не работать в узкой полоске
    title_l = found[0][1].lower()
    if any(b in title_l for b in ("chrome", "edge", "firefox", "msedge", "opera", "brave")):
        user32.ShowWindow(hwnd, SW_MAXIMIZE)
    # обход блокировки SetForegroundWindow
    fg = user32.GetForegroundWindow()
    cur = kernel32.GetCurrentThreadId()
    fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
    if fg_tid and fg_tid != cur:
        user32.AttachThreadInput(cur, fg_tid, True)
    user32.BringWindowToTop(hwnd)
    user32.SetForegroundWindow(hwnd)
    if fg_tid and fg_tid != cur:
        user32.AttachThreadInput(cur, fg_tid, False)
    time.sleep(0.35)
    return True


def _launch_telegram() -> bool:
    """Запуск Telegram Desktop по типичным путям Windows."""
    candidates = [
        Path(os.environ.get("APPDATA", "")) / "Telegram Desktop" / "Telegram.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Telegram Desktop" / "Telegram.exe",
        Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Telegram Desktop" / "Telegram.exe",
        Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Telegram Desktop" / "Telegram.exe",
    ]
    for p in candidates:
        if p.is_file():
            try:
                os.startfile(str(p))  # type: ignore[attr-defined]
                return True
            except OSError:
                continue
    # shell: start telegram: URI / Start Menu search
    try:
        os.startfile("telegram:")  # type: ignore[attr-defined]
        return True
    except OSError:
        pass
    pyautogui.hotkey("win")
    time.sleep(0.4)
    _paste_text("Telegram")
    time.sleep(0.4)
    pyautogui.press("enter")
    return True


def _looks_like_focus_app(advice: dict[str, Any]) -> str | None:
    """Только явный focus на мессенджер. Клик с координатами не подменяем."""
    if str(advice.get("action") or "").lower() != "focus":
        return None
    blob = " ".join(
        str(advice.get(k) or "") for k in ("detail", "text", "title", "human_prompt")
    ).lower()
    if "telegram" in blob:
        return "telegram"
    if "whatsapp" in blob:
        return "whatsapp"
    return None


def _parse_hotkey(keys: str) -> list[str]:
    parts = [p.strip().lower() for p in (keys or "").replace("-", "+").split("+") if p.strip()]
    remap = {"control": "ctrl", "command": "win", "cmd": "win", "windows": "win", "return": "enter"}
    return [remap.get(p, p) for p in parts]


def _extract_url(*parts: str) -> str | None:
    blob = " ".join(p for p in parts if p)
    m = re.search(r"https?://[^\s\"'<>\]\)]+", blob)
    if not m:
        return None
    return m.group(0).rstrip(".,;:)")


def _host_label(url: str) -> str:
    m = re.search(r"https?://([^/]+)", url or "")
    if not m:
        return ""
    host = m.group(1).split(":")[0].lower().removeprefix("www.")
    label = host.split(".")[0]
    return label if len(label) >= 4 else host


def _hands_off_title(title: str | None = None) -> bool:
    """Окна, в которые агент не кликает и не пишет: панель задачи и редактор кода."""
    low = (title if title is not None else _foreground_title()).lower()
    return any(
        s in low
        for s in (
            "ход выполнения",
            "localhost:3011",
            "worldcashbox desk",
            "задачи на пк",
            " - cursor",
            "visual studio code",
            "windsurf",
        )
    )


def _is_task_panel() -> bool:
    """Окно постановки задачи. Клики по нему — это клики по тексту цели, не по сайту."""
    return _hands_off_title() and any(
        s in _foreground_title().lower()
        for s in ("ход выполнения", "localhost:3011", "worldcashbox desk", "задачи на пк")
    )


def _search_url(query: str) -> str:
    from urllib.parse import quote_plus

    q = " ".join((query or "").split())[:180] or "поиск"
    return "https://www.google.com/search?q=" + quote_plus(q)


def _browser_exe() -> str | None:
    roots = [
        os.environ.get("PROGRAMFILES", r"C:\Program Files"),
        os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
        os.environ.get("LOCALAPPDATA", ""),
    ]
    rels = (
        r"Google\Chrome\Application\chrome.exe",
        r"Microsoft\Edge\Application\msedge.exe",
    )
    for root in roots:
        if not root:
            continue
        for rel in rels:
            path = Path(root) / rel
            if path.is_file():
                return str(path)
    return None


def _open_url(url: str, wait_ms: int = 2500, *, new_window: bool = False) -> str:
    # Журнал задачи занимает текущее окно Chrome, клики по нему запрещены.
    # Отдельное окно браузера получает свой заголовок и не считается журналом.
    separate = new_window or _is_task_panel()
    exe = _browser_exe() if separate else None
    if exe:
        subprocess.Popen([exe, "--new-window", url])
    else:
        webbrowser.open(url, new=1 if separate else 2)
    time.sleep(max(wait_ms, 1500) / 1000.0)
    label = _host_label(url)
    if label:
        focus_window_containing(label)
    else:
        focus_window_containing("chrome", "edge", "firefox", "msedge", "браузер")
    return f"browser {url}"


def normalize_advice(advice: dict[str, Any], *, already_on_site: bool = False) -> dict[str, Any]:
    """
    Руки: URL через адресную строку → системный open.
    Если уже на сайте цели — повторный open того же хоста игнорируем (stay).
    """
    out = dict(advice)
    action = str(out.get("action") or "wait").lower()
    text = str(out.get("text") or "")
    detail = str(out.get("detail") or "")
    url = _extract_url(text, detail)
    if not url:
        return out
    blob = f"{action} {text} {detail}".lower()
    address_bar_intent = any(
        w in blob
        for w in (
            "адресн",
            "address",
            "omnibox",
            "url",
            "localhost",
            "вкладк",
            "перейти",
            "открой",
            "открыть",
            "ctrl+l",
            "ctrl+a",
        )
    )
    wants_open = action == "open" or text.strip().startswith("http") or address_bar_intent
    if wants_open:
        out["action"] = "open"
        out["text"] = url
        out["detail"] = detail or f"Открыть {url}"
    return out


def execute_action(
    advice: dict[str, Any],
    *,
    scale_x: float = 1.0,
    scale_y: float = 1.0,
    origin_x: int = 0,
    origin_y: int = 0,
    already_on_site: bool = False,
) -> str:
    advice = normalize_advice(advice, already_on_site=already_on_site)
    action = (advice.get("action") or "wait").lower()
    detail = advice.get("detail") or ""
    try:
        wait_ms = int(advice.get("wait_ms") or 200)
    except (TypeError, ValueError):
        wait_ms = 200
    wait_ms = max(0, min(wait_ms, 400))

    # Явный focus на мессенджер. Клик остаётся кликом: слово «блокнота» содержит «окно».
    app = _looks_like_focus_app(advice)
    if action == "focus" and app:
        mapping = {
            "telegram": ("telegram",),
            "whatsapp": ("whatsapp",),
            "notepad": ("блокнот", "notepad"),
        }
        ok = focus_window_containing(*mapping.get(app, (app,)))
        time.sleep(wait_ms / 1000.0)
        return f"focus:{app} ok={ok}"

    if SAFE_MODE and action in ("click", "type", "hotkey", "open", "focus"):
        print(f"  [SAFE_MODE] выполнил бы: {action} · {detail or advice}")
        time.sleep(max(wait_ms, 200) / 1000.0)
        return f"safe:{action}"

    if action == "wait":
        time.sleep(max(wait_ms, 150) / 1000.0)
        return f"wait {wait_ms}ms"

    if action == "focus":
        target = str(advice.get("text") or detail or "")
        ok = focus_window_containing(target) if target else False
        time.sleep(wait_ms / 1000.0)
        return f"focus:{target} ok={ok}"

    if action == "scroll":
        amount = int(advice.get("keys") or 3)
        if str(advice.get("text") or "down").lower() == "up":
            amount = abs(amount)
        else:
            amount = -abs(amount)
        pyautogui.scroll(amount)
        return f"scroll {amount}"

    if action in ("click", "double_click"):
        x, y = advice.get("x"), advice.get("y")
        if x is None or y is None:
            # без координат — попробуем сфокусировать по тексту
            if app:
                ok = focus_window_containing(app)
                return f"click→focus:{app} ok={ok}"
            return "click skipped: no coords"
        rx = origin_x + int(float(x) * scale_x)
        ry = origin_y + int(float(y) * scale_y)
        if action == "double_click":
            pyautogui.doubleClick(rx, ry)
        else:
            pyautogui.click(rx, ry)
        time.sleep(wait_ms / 1000.0)
        return f"{action} ({rx},{ry}) from img({x},{y}) origin=({origin_x},{origin_y})"

    if action == "type":
        text = str(advice.get("text") or detail or "")
        if not text:
            return "type skipped: empty"
        # URL в type = почти всегда «вбить в адресную строку» → открываем нормально
        url = _extract_url(text)
        if url and text.strip().startswith("http"):
            return _open_url(url, wait_ms)
        out = _type_chars(text)
        time.sleep(wait_ms / 1000.0)
        return out

    if action == "hotkey":
        keys = _parse_hotkey(str(advice.get("keys") or advice.get("text") or ""))
        if not keys:
            return "hotkey skipped"
        pyautogui.hotkey(*keys)
        if "win" in keys:
            time.sleep(0.5)
        time.sleep(wait_ms / 1000.0)
        return f"hotkey {'+'.join(keys)}"

    if action == "open":
        target = str(advice.get("text") or detail or "").strip()
        if not target:
            return "open skipped"
        # Telegram: только фокус по заголовку / запуск Telegram.exe — НИКОГДА не трогаем Блокнот
        if "telegram" in target.lower() and "http" not in target.lower():
            ok = focus_window_containing("telegram")
            if ok:
                time.sleep(max(wait_ms, 400) / 1000.0)
                return "focus:telegram ok=True"
            launched = _launch_telegram()
            time.sleep(max(wait_ms, 1500) / 1000.0)
            ok2 = focus_window_containing("telegram")
            return f"launch_telegram={launched}; focus={ok2}"
        url = _extract_url(target) or (
            f"https://{target}" if target.startswith("www.") else None
        )
        if url or target.startswith(("http://", "https://")):
            return _open_url(url or target, wait_ms)
        apps = {
            "winword": "winword",
            "word": "winword",
            "ворд": "winword",
            "notepad": "notepad",
            "блокнот": "notepad",
            "excel": "excel",
            "эксель": "excel",
        }
        low = target.lower()
        for name, exe in apps.items():
            if name in low and len(low) < 40:
                try:
                    os.startfile(exe)  # type: ignore[attr-defined]
                except OSError:
                    return f"open failed: {exe}"
                time.sleep(2.0)
                focus_window_containing(*_APP_TITLES.get(exe, (exe,)))
                return f"startfile {exe}"
        return "open rejected: нужен https:// адрес или имя программы (winword, notepad)"

    if action in ("wait_human", "done", "fail"):
        return action

    time.sleep(0.3)
    return f"unknown:{action}"


def wait_until_not_human(api: Api, task_id: str) -> dict[str, Any]:
    print("  …нужен человек (ЭЦП / пароль). Подтвердите в Desk → Задачи на ПК")
    while True:
        task = api.get(task_id)
        if task.get("status") != "waiting_human":
            return task
        time.sleep(POLL_SECONDS)


def foreground_is(*needles: str) -> bool:
    title = _foreground_title().lower()
    return any(n.lower() in title for n in needles if n)


def _advice_key(advice: dict[str, Any]) -> tuple[str, str, str]:
    action = str(advice.get("action") or "").lower()
    text = str(advice.get("text") or "").strip().lower()
    keys = str(advice.get("keys") or "").strip().lower()
    if action == "open":
        sig = normalize_open_target(text)
    elif len(text) > 80:
        sig = f"{text[:40]}|{len(text)}|{text[-40:]}"
    else:
        sig = text
    return (action, f"{keys}|{sig}", f"{advice.get('x')},{advice.get('y')}")


def _done_block_reason(ws: dict[str, Any], advice: dict[str, Any], goal: str = "") -> str:
    if ws.get("text_cut") or advice.get("truncated"):
        return "текст обрезан лимитом, его нужно дописать"
    title = _foreground_title().strip().lower()
    if title in ("поиск", "начальный экран", "пуск", "start"):
        return "на экране меню Windows, цель ещё не открыта"
    if _is_task_panel():
        return "на экране всё ещё вкладка журнала, цель не открыта"
    if not conclusion_ready(goal, str(advice.get("detail") or ""), str(advice.get("observe") or "")):
        return "для разбора нужен вывод по цели, а не только открытый экран"
    return ""


def _gestures(advice: dict[str, Any]) -> list[dict[str, Any]]:
    raw = advice.get("actions")
    items = [g for g in raw if isinstance(g, dict)][:3] if isinstance(raw, list) and raw else [advice]
    # Второй клик после ввода бьёт вслепую по старому скрину и закрывает форму.
    out: list[dict[str, Any]] = []
    typed = False
    for g in items:
        act = str(g.get("action") or "").lower()
        if typed and act in ("click", "open"):
            break
        out.append(g)
        if act == "type":
            typed = True
    return out or items[:1]


def workspace_from_goal(title: str, instruction: str) -> dict[str, Any]:
    """Рабочий контекст задачи: URL и окна, которые агент обязан держать на переднем плане."""
    text = f"{title or ''}\n{instruction or ''}"
    url = _extract_url(text)
    needles: list[str] = ["chrome", "edge", "firefox", "msedge"]
    if url:
        host = ""
        m = re.search(r"https?://([^/]+)", url)
        if m:
            host = m.group(1).split(":")[0].lower()
        for part in host.replace("www.", "").split("."):
            if part and part not in needles and len(part) > 2:
                needles.insert(0, part)
    low = text.lower()
    return {"url": url, "needles": needles}


def _goal_host_markers(ws: dict[str, Any]) -> list[str]:
    """Маркеры хоста только из URL цели — без хардкода конкретных сайтов."""
    url = (ws.get("url") or "").lower()
    if not url:
        return []
    host_m = re.search(r"https?://([^/]+)", url)
    if not host_m:
        return []
    host = host_m.group(1).split(":")[0].replace("www.", "")
    parts = [p for p in host.split(".") if p and len(p) > 2]
    # host целиком + значимые куски (example из example.com)
    markers = [host, *parts]
    return list(dict.fromkeys(markers))


def _on_goal_site(ws: dict[str, Any]) -> bool:
    title = _foreground_title().lower()
    markers = _goal_host_markers(ws)
    if not markers:
        return False
    return any(m in title for m in markers)


_APP_TITLES = {
    "winword": ("word", "документ", "document"),
    "notepad": ("блокнот", "notepad", "безымянный"),
    "excel": ("excel", "эксель"),
}


def _screen_xy(
    g: dict[str, Any],
    scale_x: float,
    scale_y: float,
    origin_x: int,
    origin_y: int,
) -> tuple[int, int] | None:
    x, y = g.get("x"), g.get("y")
    if x is None or y is None:
        return None
    try:
        return origin_x + int(float(x) * scale_x), origin_y + int(float(y) * scale_y)
    except (TypeError, ValueError):
        return None


def _inside_foreground(rx: int, ry: int) -> bool:
    fr = _foreground_hwnd_rect()
    if not fr:
        return True
    _hwnd, left, top, w, h = fr
    return (left - 8) <= rx <= (left + w + 8) and (top - 8) <= ry <= (top + h + 8)


def _foreground_hwnd() -> int:
    try:
        import ctypes

        return int(ctypes.windll.user32.GetForegroundWindow() or 0)
    except Exception:
        return 0


def _activate_hwnd(hwnd: int) -> bool:
    """Вернуть уже открытое окно на передний план, без выбора программы по имени."""
    import ctypes

    if not hwnd:
        return False
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    if not user32.IsWindow(hwnd):
        return False
    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, 9)
    else:
        user32.ShowWindow(hwnd, 5)
    fg = user32.GetForegroundWindow()
    cur = kernel32.GetCurrentThreadId()
    fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
    if fg_tid and fg_tid != cur:
        user32.AttachThreadInput(cur, fg_tid, True)
    user32.BringWindowToTop(hwnd)
    user32.SetForegroundWindow(hwnd)
    if fg_tid and fg_tid != cur:
        user32.AttachThreadInput(cur, fg_tid, False)
    time.sleep(0.25)
    return True


def _remember_work_window(ws: dict[str, Any]) -> None:
    title = _foreground_title()
    if _hands_off_title(title):
        ws["work_hwnd"] = 0
        ws["work_title"] = ""
        return
    hwnd = _foreground_hwnd()
    if hwnd:
        ws["work_hwnd"] = hwnd
        ws["work_title"] = title


def _open_token(text: str) -> str:
    raw = (text or "").strip().lower()
    url = _extract_url(raw)
    if url:
        return url.split("?")[0].rstrip("/")
    for name, exe in (
        ("winword", "winword"),
        ("word", "winword"),
        ("ворд", "winword"),
        ("notepad", "notepad"),
        ("блокнот", "notepad"),
        ("excel", "excel"),
        ("эксель", "excel"),
    ):
        if name in raw and len(raw) < 40:
            return exe
    return raw[:80]


def ensure_workspace(ws: dict[str, Any], *, reopen: bool = False) -> str:
    """Не выбираем программу сами. Если фокус ушёл на панель задачи — возвращаем окно прошлого шага."""
    del reopen
    hwnd = int(ws.get("work_hwnd") or 0)
    if hwnd and _hands_off_title(str(ws.get("work_title") or "")):
        ws["work_hwnd"] = 0
        hwnd = 0
    if hwnd and _is_task_panel():
        _activate_hwnd(hwnd)
        if _hands_off_title():
            return f"keep fg={_foreground_title()!r}"
        return f"back_to_work fg={_foreground_title()!r}"
    return f"keep fg={_foreground_title()!r}"


def _is_real_human_gate(advice: dict[str, Any]) -> bool:
    """Человек только для ЭЦП/SMS/пароля — не потому что «ушёл со страницы»."""
    if not (advice.get("needs_human") or advice.get("action") == "wait_human"):
        return False
    blob = f"{advice.get('human_prompt') or ''} {advice.get('detail') or ''}".lower()
    keys = ("эцп", "смс", "sms", "парол", "код подтверж", "2fa", "токен", "криптопро", "подпись")
    return any(k in blob for k in keys)


def _halted(task: dict[str, Any]) -> bool:
    return task.get("status") in ("done", "failed", "cancelled")


def run_task(api: Api, task: dict[str, Any]) -> None:
    """Скрин → Grok → жест. Фокус рабочего окна удерживаем сами (как Claude)."""
    task_id = task["id"]
    print(f"\n=== {task.get('title')} ({task_id[:8]}…) ===")
    for i, step in enumerate(task.get("plan") or []):
        print(f"  веха {i + 1}: {step.get('detail')}")

    ws = workspace_from_goal(str(task.get("title") or ""), str(task.get("instruction") or ""))
    print(f"  workspace url={ws.get('url')!r} needles={ws.get('needles')[:6]}")

    goal = f"{task.get('title') or ''}\n{task.get('instruction') or ''}".strip()
    last_result = ""
    banned_sig: dict[tuple[str, str, str], str] = {}
    advise_fails = 0
    stall_hint = ""
    miss_note = "жест не дошёл, не повторяй его, кликни по тому месту на скрине, куда должен попасть ввод"
    loop_sigs: list[str] = []
    loop_fps: list[str] = []
    recoveries = 0
    n = 0

    while True:
        n += 1
        if MAX_STEPS > 0 and n > MAX_STEPS:
            api.report(
                task_id,
                kind="error",
                title="Лимит шагов",
                detail=f"Превышен MAX_STEPS={MAX_STEPS}",
                failed=True,
                error="max steps",
            )
            return
        task = api.get(task_id)
        status = task.get("status")
        if _halted(task):
            print(f"Стоп: {status} · {task.get('result_summary') or task.get('error') or ''}")
            return
        if status == "waiting_human":
            print("Задача ждёт человека в Desk. Беру следующую цель, если она есть.")
            return
        if status == "queued":
            claimed = api.claim()
            if not (claimed and claimed.get("id") == task_id):
                time.sleep(POLL_SECONDS)
                continue

        focus_note = ensure_workspace(ws, reopen=False)
        print(f"  workspace: {focus_note}")

        t0 = time.time()
        shot_fg = _foreground_title()
        jpeg_b64, img_w, img_h, scale_x, scale_y, origin_x, origin_y, note = grab_screenshot()
        shot_sig = _scene_sig(jpeg_b64)
        if ws.get("pending_sig"):
            if shot_sig == ws.get("pending_sig"):
                stall_hint = miss_note
                if ws.get("pending_key"):
                    banned_sig[tuple(ws["pending_key"])] = shot_sig
            else:
                stall_hint = ""
            ws["pending_sig"] = ""
            ws["pending_key"] = None
        ws["shot_sig"] = shot_sig
        loop_sigs.append(shot_sig)
        if is_loop(loop_sigs, loop_fps):
            recoveries += 1
            stall_hint = recovery_hint(goal)
            print(f"  loop recoveries={recoveries}")
            if recoveries > LOOP_RECOVERIES:
                try:
                    advice = api.advise(
                        task_id,
                        f"{note}; {stall_hint}; напиши итоговый ответ сотруднику в detail и mark_done, новый клик не нужен",
                        img_w,
                        img_h,
                        jpeg_b64,
                    )
                except Exception as exc:
                    advice = {"detail": str(exc)}
                detail = str((advice or {}).get("detail") or "")
                observe = str((advice or {}).get("observe") or "")
                if (
                    advice
                    and (advice.get("mark_done") or str(advice.get("action") or "") == "done")
                    and conclusion_ready(goal, detail, observe)
                    and not _done_block_reason(ws, advice, goal)
                ):
                    api.report(
                        task_id,
                        kind="result",
                        title="Готово",
                        detail=detail or observe or "Цель достигнута",
                        mark_done=True,
                    )
                    print("Готово.")
                    return
                api.report(
                    task_id,
                    kind="error",
                    title="Зацикливание",
                    detail="Экран и жесты перестали меняться. Уточните цель или нажмите «Отменить».",
                    failed=True,
                    error="loop",
                )
                return
        elif len(loop_fps) >= 2 and loop_fps[-1] != loop_fps[-2]:
            recoveries = 0
        note = (
            f"{note}; last={last_result}; fg={_foreground_title()!r}; "
            f"ws={focus_note}"
        )
        if ws.get("text_cut"):
            note += "; предыдущий ввод обрезан лимитом и не дописан"
        if stall_hint:
            note += f"; {stall_hint}"
        print(f"[{n}] shot {img_w}x{img_h} ({len(jpeg_b64) // 1024}KB) · {note}")

        advice: dict[str, Any] | None = None
        gestures: list[dict[str, Any]] = []
        ask_note = note
        for attempt in range(2):
            try:
                advice = api.advise(task_id, ask_note, img_w, img_h, jpeg_b64)
                advise_fails = 0
            except Exception as exc:
                advise_fails += 1
                print("advise error:", exc)
                advice = None
                if advise_fails >= 3:
                    api.report(
                        task_id,
                        kind="error",
                        title="Vision API недоступен",
                        detail=str(exc)[:500],
                        failed=True,
                        error=str(exc)[:500],
                    )
                    return
                break
            print(f"     advise {time.time() - t0:.1f}s: {json.dumps(advice, ensure_ascii=False)}")
            if _halted(api.get(task_id)):
                print("Стоп: отменено во время решения")
                return
            parsed = _gestures(advice)[:1]
            fresh: list[dict[str, Any]] = []
            repeated_key = ""
            for g in parsed:
                g_act = str(g.get("action") or "").lower()
                g_key = _advice_key(g)
                if (
                    g_key in banned_sig
                    and banned_sig[g_key] == shot_sig
                    and g_act not in ("wait", "wait_human", "done", "fail")
                ):
                    repeated_key = f"{g_act} text={g_key[1]!r} @{g_key[2]}"
                    continue
                fresh.append(g)
            if fresh:
                gestures = fresh
                break
            stall_hint = repeated_key or miss_note
            print(f"  повтор {stall_hint}")
            ask_note = f"{note}; {stall_hint}"
        else:
            continue
        if not advice or not gestures:
            time.sleep(0.4)
            continue

        if _is_real_human_gate(advice):
            api.report(
                task_id,
                kind="human",
                title="Нужен человек",
                detail=advice.get("detail") or "",
                needs_human=True,
                human_prompt=advice.get("human_prompt")
                or advice.get("detail")
                or "Нужно ваше действие (ЭЦП / пароль / SMS)",
            )
            print("Задача ждёт человека в Desk. Беру следующую цель, если она есть.")
            return
        if advice.get("needs_human") or str(advice.get("action") or "") == "wait_human":
            stall_hint = "не проси человека, сделай следующий жест сам"
            print(f"  soft human-gate → {stall_hint}")
            continue

        act_names = [str(g.get("action") or "").lower() for g in gestures]
        if advice.get("truncated") and "type" in act_names:
            ws["text_cut"] = True
        elif "type" in act_names and not advice.get("truncated"):
            ws["text_cut"] = False
        work = [a for a in act_names if a not in ("done", "fail", "wait", "wait_human")]
        want_done = bool(advice.get("mark_done") or act_names[:1] == ["done"])
        done_block = _done_block_reason(ws, advice, goal) if want_done else ""
        if want_done and not work:
            if done_block:
                print(f"  done отклонён: {done_block}")
                stall_hint = done_block
                continue
            api.report(
                task_id,
                kind="result",
                title="Готово",
                detail=advice.get("detail") or "Цель достигнута",
                mark_done=True,
            )
            print("Готово.")
            return
        if want_done and done_block:
            print(f"  done отложен: {done_block}")
            stall_hint = done_block

        if advice.get("failed") or str(gestures[0].get("action") or "") == "fail":
            api.report(
                task_id,
                kind="error",
                title="Ошибка",
                detail=advice.get("error") or advice.get("detail") or "fail",
                failed=True,
                error=advice.get("error") or advice.get("detail") or "fail",
            )
            return

        ensure_workspace(ws, reopen=False)
        results: list[str] = []
        executed: list[dict[str, Any]] = []
        typed_after_hotkey = False
        gestures = gestures[:1]
        for g in gestures:
            if _halted(api.get(task_id)):
                print("Стоп: отменено")
                return
            act = str(g.get("action") or "").lower()
            if act in ("done", "fail", "wait_human"):
                break
            editor = _hands_off_title() and not _is_task_panel()
            if editor and act in ("click", "type", "hotkey"):
                print(f"  skip {act} on editor {_foreground_title()!r}")
                banned_sig[_advice_key(g)] = shot_sig
                results.append("skipped:protected-window")
                continue
            if _is_task_panel() and act == "click":
                pt = _screen_xy(g, scale_x, scale_y, origin_x, origin_y)
                outside = pt is not None and not _inside_foreground(*pt)
                if not outside:
                    print(f"  skip {act} inside task journal {_foreground_title()!r}")
                    banned_sig[_advice_key(g)] = shot_sig
                    results.append("skipped:protected-window")
                    continue
            if _is_task_panel() and act == "type" and not (act == "type" and typed_after_hotkey):
                print(f"  skip {act} on task journal {_foreground_title()!r}")
                banned_sig[_advice_key(g)] = shot_sig
                results.append("skipped:protected-window")
                continue
            if act in ("click", "type", "hotkey") and _foreground_title() != shot_fg:
                if not (typed_after_hotkey and act in ("type", "hotkey")):
                    print(f"  skip {act}: focus changed {shot_fg!r} -> {_foreground_title()!r}")
                    results.append("skipped:focus-changed")
                    break
            if act == "type" and not _is_task_panel() and not typed_after_hotkey:
                _activate_hwnd(int(ws.get("work_hwnd") or 0))
            try:
                result = execute_action(
                    g,
                    scale_x=scale_x,
                    scale_y=scale_y,
                    origin_x=origin_x,
                    origin_y=origin_y,
                    already_on_site=False,
                )
            except Exception as exc:
                result = f"FAIL:{exc}"
                print(f"  gesture error: {exc}")
            results.append(f"{act}:{result}")
            if not str(result).startswith("FAIL_"):
                executed.append(g)
            print(f"     did: {result} · fg={_foreground_title()!r}")
            if act == "hotkey" and not str(result).startswith("FAIL"):
                typed_after_hotkey = True
            if act not in ("wait", "done", "fail", "wait_human") and not str(result).startswith("FAIL"):
                key = _advice_key(g)
                banned_sig[key] = shot_sig
                loop_fps.append(gesture_fingerprint(act, g.get("text"), g.get("keys"), g.get("x"), g.get("y")))
                ws["pending_sig"] = ws.get("shot_sig") or ""
                ws["pending_key"] = key
            if str(result).startswith("startfile "):
                ws["opened"] = str(result).split()[-1]
                ws["typed_ok"] = False
            elif str(result).startswith("browser "):
                ws["opened"] = _open_token(str(result))
                u = _extract_url(str(g.get("text") or ""), str(result))
                if u:
                    ws["url"] = u
            _remember_work_window(ws)
        last_result = " | ".join(results)
        reported = api.report(
            task_id,
            kind="action",
            title="burst:" + ",".join(str(g.get("action") or "") for g in gestures),
            detail=f"{advice.get('detail') or ''} → {last_result}",
            screenshot_note=note[:500],
            next_action={k: advice.get(k) for k in ("action", "detail", "x", "y", "text", "keys")},
        )
        if _halted(reported):
            print(f"Стоп: {reported.get('status')}")
            return
        if want_done and executed:
            print("  done отложен: жест выполнен, решение по следующему скрину")
        elif want_done and not _done_block_reason(ws, advice, goal):
            api.report(
                task_id,
                kind="result",
                title="Готово",
                detail=advice.get("detail") or "Цель достигнута",
                mark_done=True,
            )
            print("Готово.")
            return
        elif want_done:
            stall_hint = _done_block_reason(ws, advice, goal)


def main() -> None:
    print("Desktop Agent · vision computer-use (no UI templates)")
    step_cap = "∞" if MAX_STEPS <= 0 else str(MAX_STEPS)
    print(f"API={API_URL} SAFE_MODE={int(SAFE_MODE)} steps={step_cap} shot≤{SHOT_MAX_W}px q={SHOT_QUALITY}")
    if SAFE_MODE:
        print("SAFE_MODE=1 — жесты только в лог. Для боя: SAFE_MODE=0")

    api = Api()
    api.ensure_auth()
    _start_health_server(api)
    last_hb = 0.0
    print("Ожидаю цели… (Ctrl+C выход)")

    while True:
        try:
            now = time.time()
            if now - last_hb > 25:
                api.heartbeat()
                last_hb = now
            task = api.claim()
            if not task:
                time.sleep(POLL_SECONDS)
                continue
            run_task(api, task)
        except KeyboardInterrupt:
            print("\nВыход.")
            return
        except Exception as exc:
            print("loop error:", exc)
            time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
