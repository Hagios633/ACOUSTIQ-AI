
from pathlib import Path
import csv
import json
import subprocess

import numpy as np
import scipy.signal as sig
from scipy.stats import kurtosis
import imageio_ffmpeg


# ============================================================
# ACOUSTIQ AI
# INDUSTRIAL FIELD MOTOR ACOUSTIC ANALYSIS
# ============================================================

PROJECT = Path(__file__).resolve().parent.parent
DATA = PROJECT / "data" / "field_recordings"
OUTPUT = PROJECT / "results" / "field_motor"

SAMPLE_RATE = 16000
FRAME_SECONDS = 2.0
HOP_SECONDS = 1.0

FRAME_LENGTH = int(SAMPLE_RATE * FRAME_SECONDS)
HOP_LENGTH = int(SAMPLE_RATE * HOP_SECONDS)

FILES = {
    "background": [
        DATA / "background" / "factory_background.m4a",
    ],
    "healthy": [
        DATA / "healthy" / "good motor.m4a",
        DATA / "healthy" / "good motor1.m4a",
    ],
    "faulty": [
        DATA / "faulty" / "faulty_30kw_drive_bearing.m4a",
    ],
}

BANDS = {
    "low_20_250": (20, 250),
    "mid_250_1000": (250, 1000),
    "upper_1000_2500": (1000, 2500),
    "high_2500_7500": (2500, 7500),
}

NOISE_SNR_LEVELS = [20, 10, 0]


# ------------------------------------------------------------
# AUDIO DECODING
# ------------------------------------------------------------

def load_audio(path):
    """Decode M4A audio to mono, 16 kHz, float32."""

    if not path.exists():
        raise FileNotFoundError(f"Recording not found: {path}")

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()

    command = [
        ffmpeg,
        "-v", "error",
        "-i", str(path),
        "-f", "f32le",
        "-acodec", "pcm_f32le",
        "-ac", "1",
        "-ar", str(SAMPLE_RATE),
        "pipe:1",
    ]

    result = subprocess.run(
        command,
        capture_output=True,
        check=True,
    )

    audio = np.frombuffer(result.stdout, dtype=np.float32).copy()

    if audio.size == 0:
        raise ValueError(f"No audio data decoded from: {path}")

    audio = np.nan_to_num(audio)

    return audio


# ------------------------------------------------------------
# BASIC SIGNAL FEATURES
# ------------------------------------------------------------

def calculate_band_power(frequencies, power, low, high):
    mask = (frequencies >= low) & (frequencies < high)

    if np.count_nonzero(mask) < 2:
        return 0.0

    return float(np.trapezoid(power[mask], frequencies[mask]))


def analyze_frame(frame):
    """Extract comparative acoustic features from one frame."""

    frame = np.asarray(frame, dtype=np.float64)

    frame = frame - np.mean(frame)

    rms = float(np.sqrt(np.mean(frame ** 2)))

    peak = float(np.max(np.abs(frame))) if frame.size else 0.0

    crest_factor = peak / (rms + 1e-12)

    rms_db = 20 * np.log10(rms + 1e-12)

    raw_kurtosis = float(kurtosis(frame, fisher=False))

    frequencies, power = sig.welch(
        frame,
        fs=SAMPLE_RATE,
        nperseg=min(4096, len(frame)),
        scaling="density",
    )

    total_power = calculate_band_power(
        frequencies, power, 20, 7500
    )

    total_power = max(total_power, 1e-15)

    band_percentages = {}

    for name, (low, high) in BANDS.items():
        band_power = calculate_band_power(
            frequencies, power, low, high
        )

        band_percentages[name] = float(
            100.0 * band_power / total_power
        )

    centroid = float(
        np.sum(frequencies * power) /
        (np.sum(power) + 1e-15)
    )

    # High-frequency envelope analysis.
    # This is a comparative feature, not a bearing diagnosis.

    sos = sig.butter(
        4,
        [2500, 7500],
        btype="bandpass",
        fs=SAMPLE_RATE,
        output="sos",
    )

    try:
        filtered = sig.sosfiltfilt(sos, frame)
        envelope = np.abs(sig.hilbert(filtered))
        envelope = envelope - np.mean(envelope)

        env_frequencies, env_power = sig.welch(
            envelope,
            fs=SAMPLE_RATE,
            nperseg=min(2048, len(envelope)),
            scaling="density",
        )

        env_mask = (
            (env_frequencies >= 5) &
            (env_frequencies <= 500)
        )

        if np.any(env_mask):
            selected_freq = env_frequencies[env_mask]
            selected_power = env_power[env_mask]

            peak_index = int(np.argmax(selected_power))

            envelope_peak_frequency = float(
                selected_freq[peak_index]
            )

            envelope_peak_ratio_db = float(
                10 * np.log10(
                    (selected_power[peak_index] + 1e-15) /
                    (np.median(selected_power) + 1e-15)
                )
            )
        else:
            envelope_peak_frequency = 0.0
            envelope_peak_ratio_db = 0.0

    except ValueError:
        envelope_peak_frequency = 0.0
        envelope_peak_ratio_db = 0.0

    return {
        "rms": rms,
        "rms_db": float(rms_db),
        "crest_factor": float(crest_factor),
        "kurtosis": raw_kurtosis,
        "spectral_centroid_hz": centroid,
        **band_percentages,
        "hf_envelope_peak_hz": envelope_peak_frequency,
        "hf_envelope_peak_ratio_db": envelope_peak_ratio_db,
    }


# ------------------------------------------------------------
# SEGMENTATION AND RECORDING ANALYSIS
# ------------------------------------------------------------

def analyze_recording(audio, source, condition, scenario="original"):
    rows = []

    if len(audio) < FRAME_LENGTH:
        raise ValueError(
            f"{source} is shorter than the required "
            f"{FRAME_SECONDS}-second analysis frame."
        )

    segment_number = 0

    for start in range(
        0,
        len(audio) - FRAME_LENGTH + 1,
        HOP_LENGTH,
    ):
        segment = audio[start:start + FRAME_LENGTH]

        features = analyze_frame(segment)

        row = {
            "source": source,
            "condition": condition,
            "scenario": scenario,
            "segment": segment_number,
            "start_seconds": round(start / SAMPLE_RATE, 3),
            **features,
        }

        rows.append(row)
        segment_number += 1

    return rows


# ------------------------------------------------------------
# STATISTICAL SUMMARIES
# ------------------------------------------------------------

FEATURE_NAMES = [
    "rms",
    "rms_db",
    "crest_factor",
    "kurtosis",
    "spectral_centroid_hz",
    "low_20_250",
    "mid_250_1000",
    "upper_1000_2500",
    "high_2500_7500",
    "hf_envelope_peak_hz",
    "hf_envelope_peak_ratio_db",
]


def summarise_rows(rows):
    summary = {
        "segment_count": len(rows),
    }

    for feature in FEATURE_NAMES:
        values = np.array(
            [row[feature] for row in rows],
            dtype=float,
        )

        summary[feature] = {
            "median": float(np.median(values)),
            "mean": float(np.mean(values)),
            "std": float(np.std(values)),
        }

    return summary


def combine_rows(row_groups):
    combined = []

    for group in row_groups:
        combined.extend(group)

    return combined


# ------------------------------------------------------------
# SYNTHETIC FACTORY BACKGROUND MIXING
# ------------------------------------------------------------

def mix_at_snr(signal_audio, background_audio, snr_db, rng):
    """Mix a recording with factory background at a target RMS SNR."""

    signal_audio = np.asarray(
        signal_audio,
        dtype=np.float32,
    )

    background_audio = np.asarray(
        background_audio,
        dtype=np.float32,
    )

    background_audio = (
        background_audio - np.mean(background_audio)
    )

    if len(background_audio) < len(signal_audio):
        repeats = int(
            np.ceil(len(signal_audio) / len(background_audio))
        )
        background_audio = np.tile(
            background_audio,
            repeats,
        )

    max_start = len(background_audio) - len(signal_audio)

    start = int(rng.integers(0, max_start + 1))

    noise = background_audio[
        start:start + len(signal_audio)
    ].copy()

    signal_rms = np.sqrt(
        np.mean(signal_audio ** 2)
    )

    noise_rms = np.sqrt(
        np.mean(noise ** 2)
    )

    if noise_rms < 1e-12:
        return signal_audio.copy()

    target_noise_rms = (
        signal_rms / (10 ** (snr_db / 20))
    )

    noise = noise * (
        target_noise_rms / noise_rms
    )

    return signal_audio + noise


def run_noise_tests(
    recordings,
    background_audio,
    rng,
    all_rows,
):
    results = {}

    for condition in ["healthy", "faulty"]:
        results[condition] = {}

        for recording_name, audio in recordings[condition]:

            recording_key = recording_name

            results[condition][recording_key] = {}

            for snr_db in NOISE_SNR_LEVELS:

                mixed = mix_at_snr(
                    audio,
                    background_audio,
                    snr_db,
                    rng,
                )

                scenario = f"synthetic_noise_{snr_db}dB"

                rows = analyze_recording(
                    mixed,
                    recording_name,
                    condition,
                    scenario,
                )

                all_rows.extend(rows)

                results[condition][recording_key][
                    f"{snr_db}dB"
                ] = summarise_rows(rows)

    return results


# ------------------------------------------------------------
# OUTPUT
# ------------------------------------------------------------

def save_csv(rows, path):
    if not rows:
        raise ValueError("No analysis rows available for CSV output.")

    fieldnames = list(rows[0].keys())

    with path.open(
        "w",
        newline="",
        encoding="utf-8",
    ) as file:
        writer = csv.DictWriter(
            file,
            fieldnames=fieldnames,
        )

        writer.writeheader()
        writer.writerows(rows)


def save_json(data, path):
    with path.open(
        "w",
        encoding="utf-8",
    ) as file:
        json.dump(
            data,
            file,
            indent=4,
            allow_nan=False,
        )


# ------------------------------------------------------------
# MAIN WORKFLOW
# ------------------------------------------------------------

def main():
    OUTPUT.mkdir(
        parents=True,
        exist_ok=True,
    )

    print("=" * 65)
    print("ACOUSTIQ AI - INDUSTRIAL MOTOR FIELD ANALYSIS")
    print("=" * 65)

    rng = np.random.default_rng(42)

    loaded = {
        "background": [],
        "healthy": [],
        "faulty": [],
    }

    recordings = {
        "healthy": [],
        "faulty": [],
    }

    # Load each unique recording once.

    for condition, paths in FILES.items():

        for path in paths:

            audio = load_audio(path)

            name = path.name

            loaded[condition].append(
                (name, audio)
            )

            if condition in recordings:
                recordings[condition].append(
                    (name, audio)
                )

            duration = len(audio) / SAMPLE_RATE

            print(
                f"Loaded {condition}: {name} "
                f"({duration:.2f} seconds)"
            )

    background_audio = loaded["background"][0][1]

    # Analyse original recordings.

    all_rows = []

    original_rows = {
        "background": [],
        "healthy": {},
        "faulty": {},
    }

    for condition in ["background", "healthy", "faulty"]:

        for name, audio in loaded[condition]:

            rows = analyze_recording(
                audio,
                name,
                condition,
                "original",
            )

            all_rows.extend(rows)

            if condition == "background":
                original_rows["background"].extend(rows)

            else:
                original_rows[condition][name] = rows

            print(
                f"Analysed {condition}: {name} "
                f"({len(rows)} segments)"
            )

    # Summarise each healthy and faulty recording separately.

    healthy_summaries = {
        name: summarise_rows(rows)
        for name, rows in original_rows["healthy"].items()
    }

    faulty_summaries = {
        name: summarise_rows(rows)
        for name, rows in original_rows["faulty"].items()
    }

    # Combined summaries are useful for initial comparison.
    # They do not prove that a bearing fault has been detected.

    combined_healthy = combine_rows(
        list(original_rows["healthy"].values())
    )

    combined_faulty = combine_rows(
        list(original_rows["faulty"].values())
    )

    background_summary = summarise_rows(
        original_rows["background"]
    )

    # Test healthy and faulty recordings under simulated
    # background noise at different signal-to-noise ratios.

    noise_results = run_noise_tests(
        recordings,
        background_audio,
        rng,
        all_rows,
    )

    comparison = {
        "healthy": summarise_rows(combined_healthy),
        "faulty": summarise_rows(combined_faulty),
    }

    report = {
        "project": "ACOUSTIQ AI",
        "analysis_type": "Comparative industrial motor acoustic analysis",
        "sample_rate_hz": SAMPLE_RATE,
        "frame_seconds": FRAME_SECONDS,
        "hop_seconds": HOP_SECONDS,
        "recordings": {
            "background": [
                name for name, _ in loaded["background"]
            ],
            "healthy": [
                name for name, _ in loaded["healthy"]
            ],
            "faulty": [
                name for name, _ in loaded["faulty"]
            ],
        },
        "background_summary": background_summary,
        "individual_healthy_summaries": healthy_summaries,
        "individual_faulty_summaries": faulty_summaries,
        "combined_healthy_vs_faulty": comparison,
        "synthetic_background_noise_tests": noise_results,
        "limitations": [
            "This is comparative acoustic analysis, not a trained fault classifier.",
            "The two healthy recordings are not enough to establish generalisation.",
            "Synthetic noise mixing does not reproduce every real factory condition.",
            "SNR values are based on recording RMS, not calibrated sound pressure levels.",
            "Microphone position, gain, motor load and operating speed may affect results.",
            "Bearing fault frequencies require the actual bearing geometry and designation.",
            "No confirmed bearing diagnosis is made by this script.",
        ],
    }

    csv_path = OUTPUT / "motor_segments.csv"
    json_path = OUTPUT / "motor_comparison.json"

    save_csv(all_rows, csv_path)
    save_json(report, json_path)

    print()
    print("=" * 65)
    print("ANALYSIS COMPLETED")
    print("=" * 65)

    print(f"CSV results:  {csv_path}")
    print(f"JSON report:  {json_path}")
    print(f"Total segments: {len(all_rows)}")

    print()
    print("Combined healthy vs faulty median comparison:")

    for feature in FEATURE_NAMES:
        healthy_value = comparison["healthy"][feature]["median"]
        faulty_value = comparison["faulty"][feature]["median"]

        print(
            f"{feature}: "
            f"healthy={healthy_value:.4f}, "
            f"faulty={faulty_value:.4f}"
        )

    print()
    print(
        "Interpretation: comparative measurements only. "
        "No confirmed bearing diagnosis or trained classifier."
    )


if __name__ == "__main__":
    main()
