import os
import json
import wave
import logging

try:
    from vosk import Model, KaldiRecognizer
except Exception:
    Model = None
    KaldiRecognizer = None


LOG = logging.getLogger("stt_backends")


def simple_syllables(word):
    """Very small heuristic syllabifier for English words.

    Splits on vowel groups; not perfect but works for short tests.
    """
    w = word.lower()
    vowels = "aeiouy"
    sylls = []
    cur = ""
    i = 0
    while i < len(w):
        cur += w[i]
        if w[i] in vowels:
            # consume following consonants up to next vowel (simple onset/coda)
            j = i + 1
            while j < len(w) and w[j] not in vowels:
                # keep single consonant with next vowel (simple rule)
                if j + 1 < len(w) and w[j + 1] in vowels:
                    cur += w[j]
                    i = j
                    break
                cur += w[j]
                j += 1
            sylls.append(cur)
            cur = ""
            i = j
            continue
        i += 1
    if cur:
        sylls.append(cur)
    # fallback: at least one syllable
    if not sylls:
        return [word]
    return sylls


def load_vosk_model(path=None):
    path = path or os.environ.get("VOSK_MODEL_PATH")
    if not path:
        # default local path
        path = os.path.join(os.path.dirname(__file__), "vosk-model")
    if not Model:
        LOG.warning("Vosk not installed")
        return None
    if not os.path.exists(path):
        LOG.warning("Vosk model not found at %s", path)
        return None
    try:
        return Model(path)
    except Exception as e:
        LOG.exception("Failed to load vosk model: %s", e)
        return None


def transcribe_with_vosk(wav_path, model=None):
    """Transcribe WAV (16k mono PCM) with Vosk; returns dict with words and transcript."""
    if Model is None or KaldiRecognizer is None:
        raise RuntimeError("Vosk not installed in environment")

    if model is None:
        model = load_vosk_model()
        if model is None:
            raise RuntimeError("Vosk model not available")

    wf = wave.open(wav_path, "rb")
    if wf.getnchannels() != 1 or wf.getsampwidth() != 2 or wf.getframerate() not in (8000, 16000, 32000):
        LOG.info("Vosk expects mono 16-bit PCM; input has %d channels, %d width, %d rate",
                 wf.getnchannels(), wf.getsampwidth(), wf.getframerate())

    rec = KaldiRecognizer(model, wf.getframerate())
    rec.SetWords(True)

    results = []
    transcript = []
    while True:
        data = wf.readframes(4000)
        if len(data) == 0:
            break
        if rec.AcceptWaveform(data):
            res = json.loads(rec.Result())
            results.append(res)
        else:
            # partial = rec.PartialResult()
            pass

    final = json.loads(rec.FinalResult())
    results.append(final)

    words = []
    for r in results:
        for w in r.get("result", []):
            words.append({
                "word": w.get("word"),
                "start": w.get("start"),
                "end": w.get("end"),
                "conf": w.get("conf", 1.0),
            })
            transcript.append(w.get("word"))

    text = " ".join(transcript)

    # produce syllable mapping
    syll_map = []
    for w in words:
        sylls = simple_syllables(w["word"]) if w["word"] else [""]
        syll_map.append({"word": w["word"], "syllables": sylls, "start": w["start"], "end": w["end"], "conf": w["conf"]})

    return {"transcript": text, "words": words, "syllables": syll_map}


def transcribe_and_syllables(preprocessed_wav_path):
    """Try Vosk first; if not available raise error to let caller fallback."""
    # prefer Vosk for offline, deterministic behavior
    model = load_vosk_model()
    if model:
        return transcribe_with_vosk(preprocessed_wav_path, model=model)

    raise RuntimeError("No STT backend available (install Vosk or faster-whisper)")
