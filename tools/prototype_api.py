from pathlib import Path
from io import BytesIO
import json
import tempfile

import numpy as np
import pandas as pd
import soundfile as sf
import imageio_ffmpeg

from scipy.signal import butter, sosfiltfilt

from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from tools.analyze_field_recordings import (
    SAMPLE_RATE,
    FRAME_LENGTH,
    HOP_LENGTH,
    analyze_frame,
)

ROOT = Path(__file__).resolve().parent.parent
RESULTS = ROOT / "results" / "integrated_motor_assessment_v1"
RECORDINGS = ROOT / "data" / "field_recordings"

BASELINE_PATH = RESULTS / "motor_signature_baseline.json"
REFERENCE_PATH = RESULTS / "integrated_motor_assessment.csv"

FEATURE_MAP = {
    "upper_1000_2500": "upper_1000_2500",
    "high_2500_7500": "high_2500_7500",
    "envelope_ratio_db": "hf_envelope_peak_ratio_db",
    "centroid": "spectral_centroid_hz",
}

WEIGHTS = {
    "upper_1000_2500": 0.45,
    "high_2500_7500": 0.25,
    "envelope_ratio_db": 0.20,
    "centroid": 0.10,
}

RATE = 16000
WINDOW = 1600
HOP = 400
MAX_GAP = 4
MIN_EVENT = 4

app = FastAPI(
    title="ACOUSTIQ AI Motor Assessment API",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


def load_frozen_reference():
    if not BASELINE_PATH.exists():
        raise RuntimeError(
            f"Missing frozen Motor Signature baseline: {BASELINE_PATH}"
        )

    if not REFERENCE_PATH.exists():
        raise RuntimeError(
            f"Missing integrated V1.1 reference results: {REFERENCE_PATH}"
        )

    with BASELINE_PATH.open("r", encoding="utf-8") as file:
        baseline = json.load(file)

    reference = pd.read_csv(REFERENCE_PATH)

    healthy = reference[
        reference["condition"].astype(str).str.lower() == "healthy"
    ]

    if len(healthy) < 2:
        raise RuntimeError(
            "At least two healthy reference recordings are required."
        )

    return (
        baseline,
        float(healthy["motor_signature_anomaly_index"].max()),
        float(healthy["temporal_occupancy_percent"].max()),
    )


BASELINE, MAX_HEALTHY_SCORE, MAX_HEALTHY_OCCUPANCY = (
    load_frozen_reference()
)


def decode_uploaded_audio(path):
    command = [
        imageio_ffmpeg.get_ffmpeg_exe(),
        "-v", "error",
        "-i", str(path),
        "-vn",
        "-ac", "1",
        "-ar", str(RATE),
        "-f", "f32le",
        "-acodec", "pcm_f32le",
        "pipe:1",
    ]

    import subprocess

    result = subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )

    if result.returncode != 0:
        raise ValueError(
            result.stderr.decode("utf-8", errors="replace")
        )

    # Match the original validated field-analysis decoder: direct float32 PCM.
    # WAV's default 16-bit quantisation changes the frozen Motor Signature outputs.
    audio = np.frombuffer(result.stdout, dtype=np.float32).copy()
    audio = np.nan_to_num(audio)

    if len(audio) == 0:
        raise ValueError("Unable to decode valid 16 kHz audio.")

    return np.asarray(audio, dtype=np.float64)


def extract_segments(audio):
    if len(audio) < FRAME_LENGTH:
        raise ValueError(
            "Recording must be at least two seconds long."
        )

    rows = []

    for number, start in enumerate(
        range(0, len(audio) - FRAME_LENGTH + 1, HOP_LENGTH)
    ):
        frame = audio[start:start + FRAME_LENGTH]
        features = analyze_frame(frame)

        rows.append({
            "segment": number,
            "start_seconds": round(start / RATE, 3),
            **features,
        })

    return rows


def score_segments(rows):
    scores = []

    for row in rows:
        weighted_score = 0.0

        for feature in FEATURE_MAP:
            source_column = FEATURE_MAP[feature]
            reference = BASELINE[feature]["reference"]
            scale = BASELINE[feature]["scale"]

            value = float(row[source_column])
            deviation = max(0.0, (value - reference) / scale)

            weighted_score += deviation * WEIGHTS[feature]

        scores.append(weighted_score * 25.0)

    return scores


def filtered_rms(audio, low, high):
    sos = butter(
        4,
        [low, high],
        btype="bandpass",
        fs=RATE,
        output="sos",
    )

    filtered = sosfiltfilt(sos, audio)

    if len(filtered) < WINDOW:
        return np.array([], dtype=float)

    starts = np.arange(
        0,
        len(filtered) - WINDOW + 1,
        HOP,
    )

    return np.asarray([
        np.sqrt(np.mean(filtered[i:i + WINDOW] ** 2))
        for i in starts
    ])


def normalized_profile(audio):
    band = filtered_rms(audio, 1000, 1250)
    broadband = filtered_rms(audio, 20, 7500)

    count = min(len(band), len(broadband))

    if count == 0:
        return np.array([], dtype=float)

    return band[:count] / np.maximum(
        broadband[:count],
        1e-12,
    )


def median_absolute_deviation(values):
    values = np.asarray(values, dtype=float)
    median = np.median(values)
    return float(np.median(np.abs(values - median)))


def robust_sigma(values):
    values = np.asarray(values, dtype=float)
    values = values[np.isfinite(values)]

    if not len(values):
        return 0.0

    return 1.4826 * median_absolute_deviation(values)


def find_events(values, threshold):
    active = values > threshold

    groups = []
    start = None
    previous = None

    for index, is_active in enumerate(active):
        if is_active:
            if start is None:
                start = index
            elif index - previous > MAX_GAP + 1:
                groups.append((start, previous))
                start = index

            previous = index

    if start is not None:
        groups.append((start, previous))

    events = []

    for first, last in groups:
        if last - first + 1 < MIN_EVENT:
            continue

        events.append({
            "start_seconds": round(first * HOP / RATE, 3),
            "end_seconds": round(
                (last * HOP + WINDOW) / RATE, 3
            ),
            "duration_seconds": round(
                ((last - first) * HOP + WINDOW) / RATE, 3
            ),
            "peak_normalized_rms": float(
                np.max(values[first:last + 1])
            ),
        })

    return events


def build_temporal_reference():
    healthy_paths = [
        RECORDINGS / "healthy" / "good motor.m4a",
        RECORDINGS / "healthy" / "good motor1.m4a",
    ]

    profiles = []

    for path in healthy_paths:
        if not path.exists():
            raise RuntimeError(
                f"Missing healthy temporal reference: {path}"
            )

        audio = decode_uploaded_audio(path)

        profile = normalized_profile(audio)

        if len(profile) == 0:
            raise RuntimeError(
                f"Empty healthy temporal profile: {path.name}"
            )

        profiles.append(profile)

    pooled = np.concatenate(profiles)
    median = float(np.median(pooled))
    sigma = robust_sigma(pooled)

    return median + 3.0 * sigma


# Frozen by Temporal Persistence Analysis V1; do not recalculate at service startup.
TEMPORAL_THRESHOLD = 0.21075299202770115


@app.get("/api/health")
def health():
    return {
        "status": "ready",
        "prototype": "ACOUSTIQ AI Motor Assessment V1",
        "motor_signature_baseline": "frozen V1.1",
        "temporal_threshold": TEMPORAL_THRESHOLD,
        "healthy_signature_reference": MAX_HEALTHY_SCORE,
        "healthy_temporal_reference": MAX_HEALTHY_OCCUPANCY,
    }


@app.post("/api/analyze")
async def analyze_upload(file: UploadFile = File(...)):
    filename = file.filename or "recording"

    allowed = {".wav", ".m4a", ".mp3", ".flac", ".ogg"}

    if Path(filename).suffix.lower() not in allowed:
        raise HTTPException(
            status_code=400,
            detail="Supported formats: WAV, M4A, MP3, FLAC and OGG.",
        )

    content = await file.read()

    if not content:
        raise HTTPException(
            status_code=400,
            detail="The uploaded recording is empty.",
        )

    if len(content) > 100 * 1024 * 1024:
        raise HTTPException(
            status_code=413,
            detail="Maximum upload size is 100 MB.",
        )

    temp_path = None

    try:
        suffix = Path(filename).suffix.lower()

        with tempfile.NamedTemporaryFile(
            suffix=suffix,
            delete=False,
        ) as temporary:
            temporary.write(content)
            temp_path = Path(temporary.name)

        audio = decode_uploaded_audio(temp_path)

        segments = extract_segments(audio)
        segment_scores = score_segments(segments)

        temporal_profile = normalized_profile(audio)

        if len(temporal_profile) == 0:
            raise ValueError(
                "Recording is too short for temporal analysis."
            )

        events = find_events(
            temporal_profile,
            TEMPORAL_THRESHOLD,
        )

        duration = len(temporal_profile) * HOP / RATE

        event_duration = sum(
            event["duration_seconds"]
            for event in events
        )

        occupancy = (
            100.0 * event_duration / duration
            if duration
            else 0.0
        )

        signature_median = float(np.median(segment_scores))
        signature_p90 = float(np.percentile(segment_scores, 90))
        signature_max = float(np.max(segment_scores))

        signature_high = (
            signature_median > MAX_HEALTHY_SCORE
        )

        temporal_high = (
            occupancy > MAX_HEALTHY_OCCUPANCY
        )

        if signature_high and temporal_high:
            agreement = "Both evidence channels elevated"
        elif signature_high:
            agreement = "Motor Signature evidence elevated"
        elif temporal_high:
            agreement = "Temporal evidence elevated"
        else:
            agreement = "Neither evidence channel elevated"

        features = {}

        for feature in FEATURE_MAP:
            source_column = FEATURE_MAP[feature]

            values = [
                float(row[source_column])
                for row in segments
            ]

            features[feature] = {
                "median": float(np.median(values)),
                "p90": float(np.percentile(values, 90)),
            }

        return {
            "filename": filename,
            "sample_rate_hz": RATE,
            "recording_duration_seconds": round(
                len(audio) / RATE, 2
            ),
            "segment_count": len(segments),
            "motor_signature": {
                "median_anomaly_index": signature_median,
                "p90_anomaly_index": signature_p90,
                "maximum_anomaly_index": signature_max,
                "healthy_reference_maximum": MAX_HEALTHY_SCORE,
                "elevated_vs_healthy_reference": signature_high,
                "features": features,
            },
            "temporal_analysis": {
                "frequency_band_hz": "1000-1250",
                "threshold": TEMPORAL_THRESHOLD,
                "event_count": len(events),
                "event_duration_seconds": round(event_duration, 3),
                "occupancy_percent": round(occupancy, 3),
                "healthy_reference_maximum_occupancy_percent":
                    MAX_HEALTHY_OCCUPANCY,
                "elevated_vs_healthy_reference": temporal_high,
                "events": events,
            },
            "evidence_agreement": agreement,
            "interpretation": (
                "Experimental acoustic comparison only. "
                "This result is not a confirmed fault diagnosis, "
                "failure probability, or maintenance safety decision."
            ),
            "limitations": [
                "The frozen reference contains two healthy recordings and one faulty-labelled recording.",
                "The healthy reference is not a validated universal operating threshold.",
                "The uploaded recording's load, speed, microphone position and gain may differ.",
                "No component-specific bearing diagnosis is made.",
            ],
        }

    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(
            status_code=422,
            detail=str(error),
        ) from error
    finally:
        if temp_path and temp_path.exists():
            temp_path.unlink()
