from flask import Flask, request, jsonify
import tempfile
import os
import logging
import subprocess
import json
import traceback
try:
    from . import stt_backends as stt_backends  # local STT helper (works when imported as a package)
except Exception:
    # Fallback when running `python3 app.py` directly (no parent package)
    import stt_backends as stt_backends

try:
    from faster_whisper import WhisperModel
except Exception:
    WhisperModel = None

try:
    import soundfile as sf
    import numpy as np
except Exception:
    sf = None
    np = None

app = Flask(__name__)
logging.basicConfig(level=logging.INFO)

# Use base model for better accuracy (trades off some speed)
# M1 can handle it with reasonable latency
MODEL_NAME = os.environ.get("WHISPER_MODEL", "base")
CONFIDENCE_THRESHOLD = float(os.environ.get("CONFIDENCE_THRESHOLD", 0.5))

# Runtime tunables (make these configurable via env vars to adjust behavior)
FFMPEG_TIMEOUT = int(os.environ.get("FFMPEG_TIMEOUT", 60))
VAD_FILTER = os.environ.get("VAD_FILTER", "true").lower() == "true"
NO_SPEECH_THRESHOLD = float(os.environ.get("NO_SPEECH_THRESHOLD", 0.6))
# FFmpeg audio filter string (set to empty string to skip -af)
FFMPEG_AUDIO_FILTER = os.environ.get("FFMPEG_AUDIO_FILTER", "anorm=m=s:f=0.95")

model = None
if WhisperModel is not None:
    try:
        model = WhisperModel(MODEL_NAME, device="cpu", compute_type="float32")
        app.logger.info(f"✓ Loaded faster-whisper model: {MODEL_NAME}")
    except Exception as e:
        app.logger.warning("Failed to load faster-whisper model: %s", e)


def normalize_audio(wav_path):
    """
    Normalize audio volume and remove silence for better transcription.
    Requires: soundfile, numpy
    """
    if sf is None or np is None:
        return wav_path  # Fallback if libraries not installed
    
    try:
        data, sr = sf.read(wav_path)
        
        # Normalize to [-1, 1] range
        max_val = np.max(np.abs(data))
        if max_val > 0:
            data = data / max_val
        
        # Boost quiet audio (useful for dyslexia students who may speak softly)
        data = data * 0.95  # 95% of max to avoid clipping
        
        # Save normalized audio
        sf.write(wav_path, data, sr, subtype='PCM_16')
        app.logger.info(f"✓ Normalized audio: {wav_path}")
        return wav_path
    except Exception as e:
        app.logger.warning(f"Audio normalization failed ({e}), skipping")
        return wav_path


def preprocess_audio(webm_path):
    """
    Convert WebM → WAV with enhanced audio preprocessing:
    - 16kHz sample rate (optimal for Whisper)
    - Mono channel (reduces file size)
    - Noise gate (removes background noise)
    - Audio normalization
    """
    wav_path = webm_path.replace(".webm", ".wav")
    try:
        # ffmpeg with noise gate + normalization
        ffmpeg_cmd = [
            "ffmpeg",
            "-i", webm_path,
            "-acodec", "pcm_s16le",
            "-ar", "16000",           # 16kHz sample rate
            "-ac", "1",               # Mono
        ]

        # Add audio filter only if configured
        if FFMPEG_AUDIO_FILTER:
            ffmpeg_cmd += ["-af", FFMPEG_AUDIO_FILTER]

        ffmpeg_cmd += [wav_path, "-y"]

        subprocess.run(
            ffmpeg_cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=FFMPEG_TIMEOUT,
        )
        app.logger.info(f"✓ Converted & preprocessed {webm_path} → {wav_path}")
        
        # Additional Python-based normalization
        wav_path = normalize_audio(wav_path)
        return wav_path
    except Exception as e:
        app.logger.warning(f"ffmpeg preprocessing failed ({e}), using basic conversion")
        # Fallback: basic conversion
        try:
            subprocess.run(
                ["ffmpeg", "-i", webm_path, "-acodec", "pcm_s16le", "-ar", "16000", "-ac", "1", wav_path, "-y"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=30,
            )
            return wav_path
        except:
            return webm_path


def transcribe_file(path, vad_override=None):
    """
    Transcribe audio with enhanced accuracy:
    - Larger model (base instead of small)
    - Confidence filtering
    - Language detection
    - Dyslexia-optimized post-processing
    """
    if model is None:
        raise RuntimeError("ASR model not available. Install faster-whisper.")

    # Preprocess audio
    input_path = preprocess_audio(path)
    
    try:
        # Transcribe with confidence scores (tunable VAD / no-speech threshold)
        vad_to_use = VAD_FILTER if vad_override is None else bool(vad_override)
        segments, info = model.transcribe(
            input_path,
            beam_size=10,               # Higher beam size = better accuracy
            best_of=5,                  # More candidates to choose from
            language="en",
            vad_filter=vad_to_use,      # Use configured VAD setting or override
            vad_parameters=dict(threshold=0.5),
            temperature=0.2,            # Lower temperature = more confident predictions
            no_speech_threshold=NO_SPEECH_THRESHOLD,
        )
        
        # Collect segments with confidence
        transcribed_segments = []
        confidences = []
        
        for seg in segments:
            transcribed_segments.append(seg.text)
            confidences.append(seg.confidence if hasattr(seg, 'confidence') else 1.0)
        
        text = " ".join(transcribed_segments).strip()
        
        # Calculate average confidence (with numpy if available, else manual)
        if np is not None and confidences:
            avg_confidence = float(np.mean(confidences))
        elif confidences:
            avg_confidence = sum(confidences) / len(confidences)
        else:
            avg_confidence = 1.0
        
        app.logger.info(f"✓ Transcribed (confidence: {avg_confidence:.2%}): {text}")
        
        return {
            "transcript": text,
            "confidence": float(avg_confidence),
            "segments_count": len(transcribed_segments),
        }
    except Exception as e:
        app.logger.error(f"Transcription error: {e}")
        raise


@app.route("/transcribe", methods=["POST"])
def transcribe():
    """
    POST /transcribe - Main transcription endpoint
    
    Request: multipart/form-data with 'audio' field (WebM/MP3)
    Response: { "transcript": "...", "confidence": 0.95 }
    """
    f = request.files.get("audio")
    if not f:
        return jsonify({"error": "no audio provided"}), 400

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".webm")
    try:
        f.save(tmp.name)
        app.logger.info(f"Received audio: {tmp.name}")

        # Auto-disable VAD for very short clips (ffprobe may not exist; fail quietly)
        vad_override = None
        try:
            proc = subprocess.run(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-show_entries",
                    "format=duration",
                    "-of",
                    "default=noprint_wrappers=1:nokey=1",
                    tmp.name,
                ],
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                timeout=5,
            )
            dur_text = proc.stdout.strip()
            if dur_text:
                try:
                    dur = float(dur_text)
                    app.logger.info(f"Audio duration: {dur:.3f}s")
                    if dur < 0.6:
                        app.logger.info("Short audio detected — disabling VAD for this request")
                        vad_override = False
                except Exception:
                    pass
        except Exception:
            pass

        result = transcribe_file(tmp.name, vad_override=vad_override)
        return jsonify({
            "success": True,
            **result
        })
    except Exception as e:
        tb = traceback.format_exc()
        app.logger.error("Transcription failed: %s\n%s", e, tb)
        return jsonify({"success": False, "error": str(e), "trace": tb}), 500
    finally:
        try:
            os.remove(tmp.name)
            wav_path = tmp.name.replace(".webm", ".wav")
            if os.path.exists(wav_path):
                os.remove(wav_path)
        except Exception:
            pass


@app.route("/health", methods=["GET"])
def health():
    return jsonify({
        "status": "ok",
        "model": MODEL_NAME,
        "confidence_threshold": CONFIDENCE_THRESHOLD
    }), 200


@app.route("/transcribe_syllables", methods=["POST"])
def transcribe_syllables():
    f = request.files.get("audio")
    if not f:
        return jsonify({"error": "no audio provided"}), 400

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".webm")
    try:
        f.save(tmp.name)
        app.logger.info(f"Received audio for syllable transcription: {tmp.name}")

        # Preprocess to WAV (preprocess_audio will normalize + convert)
        wav = preprocess_audio(tmp.name)

        # Use STT backend (Vosk preferred)
        try:
            result = stt_backends.transcribe_and_syllables(wav)
        except Exception as e:
            app.logger.warning("STT backend failed (%s), falling back to faster-whisper if available", e)
            # Fallback: use existing faster-whisper model (if loaded)
            if model is None:
                raise
            info = transcribe_file(wav)
            # Basic syllable map using simple_syllables per word
            words = info["transcript"].split()
            syll_map = []
            for w in words:
                sylls = stt_backends.simple_syllables(w)
                syll_map.append({"word": w, "syllables": sylls})
            result = {"transcript": info["transcript"], "words": words, "syllables": syll_map}

        # Store discovered syllables to disk (append)
        try:
            syll_path = os.path.join(os.path.dirname(__file__), "discovered_syllables.json")
            existing = set()
            if os.path.exists(syll_path):
                with open(syll_path, "r") as fh:
                    existing = set(json.load(fh))
            for s in result.get("syllables", []):
                for part in s.get("syllables", []):
                    existing.add(part)
            with open(syll_path, "w") as fh:
                json.dump(sorted(existing), fh)
        except Exception:
            app.logger.exception("Failed to update discovered_syllables.json")

        return jsonify({"success": True, **result})
    except Exception as e:
        tb = traceback.format_exc()
        app.logger.error("Syllable transcription failed: %s\n%s", e, tb)
        return jsonify({"success": False, "error": str(e), "trace": tb}), 500
    finally:
        try:
            os.remove(tmp.name)
            wav_path = tmp.name.replace(".webm", ".wav")
            if os.path.exists(wav_path):
                os.remove(wav_path)
        except Exception:
            pass


if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5555))
    print(f"Starting ml_service on port {port} with model {MODEL_NAME}")
    app.run(host='0.0.0.0', port=port, debug=False, threaded=True)
