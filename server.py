import base64
from typing import List
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import edge_tts
import uvicorn

app = FastAPI(title="StudieLäsare AI — Neural Edge-TTS Server")

# Tillåt anrop från vår lokala React/Vite-frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=False,
    allow_methods=["POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


class SynthesizeRequest(BaseModel):
    text: str
    voice: str = "sv-SE-SofieNeural"
    rate: str = "+0%"


class WordTiming(BaseModel):
    text: str
    start: float
    end: float


class SynthesizeResponse(BaseModel):
    audio_base64: str
    words: List[WordTiming]


@app.post("/synthesize", response_model=SynthesizeResponse)
async def synthesize_speech(payload: SynthesizeRequest):
    text = (payload.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text får inte vara tom.")

    voice = payload.voice or "sv-SE-SofieNeural"
    rate = payload.rate or "+0%"

    try:
        communicate = edge_tts.Communicate(text, voice, rate=rate)
        audio_bytes = bytearray()
        words: List[WordTiming] = []

        async for chunk in communicate.stream():
            chunk_type = chunk.get("type")
            if chunk_type == "audio":
                data = chunk.get("data")
                if data:
                    audio_bytes.extend(data)
            elif chunk_type == "WordBoundary":
                # Omvandla offset och duration från 100-nanosekunder till millisekunder (ms = offset / 10000)
                offset_ticks = chunk.get("offset", 0)
                duration_ticks = chunk.get("duration", 0)
                start_ms = float(offset_ticks) / 10000.0
                duration_ms = max(45.0, float(duration_ticks) / 10000.0)
                end_ms = start_ms + duration_ms
                word_text = chunk.get("text", "")
                if word_text:
                    words.append(
                        WordTiming(
                            text=word_text,
                            start=round(start_ms, 2),
                            end=round(end_ms, 2),
                        )
                    )

        # Kalibrera gränser mellan närliggande ord så att koartikulationsglapp (<85 ms) inte ger blinkande markering
        for i in range(len(words) - 1):
            curr_w = words[i]
            next_w = words[i + 1]
            gap = next_w.start - curr_w.end
            if 0.0 < gap < 85.0:
                curr_w.end = round(next_w.start, 2)
            elif gap < 0.0:
                curr_w.end = round(max(curr_w.start + 30.0, next_w.start), 2)

        if len(audio_bytes) == 0:
            raise HTTPException(
                status_code=500,
                detail="Ingen ljuddata genererades från edge-tts.",
            )

        encoded_mp3 = base64.b64encode(bytes(audio_bytes)).decode("utf-8")
        return SynthesizeResponse(
            audio_base64=f"data:audio/mp3;base64,{encoded_mp3}",
            words=words,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)
