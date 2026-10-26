"""Speech-to-text for voice input, backed by a local faster-whisper model."""

from __future__ import annotations

import os
import shutil
import tempfile
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from app.dependencies import get_current_user

MAX_AUDIO_BYTES = 25 * 1024 * 1024

router = APIRouter(
    prefix="/speech",
    tags=["speech"],
    dependencies=[Depends(get_current_user)],
)


@lru_cache(maxsize=1)
def _model():
    from faster_whisper import WhisperModel

    return WhisperModel(
        os.environ.get("WHISPER_MODEL", "small"),
        device="cpu",
        compute_type="int8",
        local_files_only=True,
    )


@router.post("/transcribe")
def transcribe(audio: UploadFile = File(...), lang: str = Form("ru")) -> dict[str, str]:
    suffix = Path(audio.filename or "").suffix or ".webm"
    with tempfile.NamedTemporaryFile(suffix=suffix) as tmp:
        shutil.copyfileobj(audio.file, tmp, length=1024 * 1024)
        tmp.flush()
        if tmp.tell() == 0:
            raise HTTPException(status_code=400, detail="Пустая запись")
        if tmp.tell() > MAX_AUDIO_BYTES:
            raise HTTPException(status_code=413, detail="Запись слишком большая")
        segments, _info = _model().transcribe(
            tmp.name,
            language=lang,
            vad_filter=True,
        )
        text = " ".join(seg.text.strip() for seg in segments).strip()
    return {"text": text}
