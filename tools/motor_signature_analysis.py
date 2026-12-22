
from pathlib import Path
import json
import math
import subprocess

import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
import imageio_ffmpeg

from scipy.signal import welch


# ============================================================
# ACOUSTIQ AI - MOTOR SIGNATURE ANALYSIS V1.1
# ============================================================

ROOT = Path(__file__).resolve().parent.parent

RECORDINGS = ROOT / "data" / "field_recordings"
HEALTHY_DIR = RECORDINGS / "healthy"
FAULTY_DIR = RECORDINGS / "faulty"

INPUT_CSV = ROOT / "results" / "field_motor" / "motor_segments.csv"
OUTPUT_DIR = ROOT / "results" / "motor_signature"

SAMPLE_RATE = 16000

HEALTHY_FILES = [
    HEALTHY_DIR / "good motor.m4a",
    HEALTHY_DIR / "good motor1.m4a",
]

FAULTY_FILE = FAULTY_DIR / "faulty_30kw_drive_bearing.m4a"

FEATURES = [
    "upper_1000_2500",
    "high_2500_7500",
    "hf_envelope_peak_ratio_db",
    "spectral_centroid_hz",
]

WEIGHTS = {
    "upper_1000_2500": 0.45,
    "high_2500_7500": 0.25,
    "hf_envelope_peak_ratio_db": 0.20,
    "spectral_centroid_hz": 0.10,
}

FEATURE_FLOORS = {
    "upper_1000_2500": 0.5,
    "high_2500_7500": 0.5,
    "hf_envelope_peak_ratio_db": 0.5,
    "spectral_centroid_hz": 50.0,
}


# ============================================================
# INPUT VALIDATION
# ============================================================

def ensure_inputs():
    required = [
        INPUT_CSV,
        *HEALTHY_FILES,
        FAULTY_FILE,
    ]

    missing = [str(path) for path in required if not path.exists()]

    if missing:
        raise FileNotFoundError(
            "Required files are missing:\n" +
            "\n".join(missing)
        )

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


# ============================================================
# LOAD ORIGINAL RECORDING SEGMENTS
# ============================================================

def load_original_segments():
    df = pd.read_csv(INPUT_CSV)

    required_columns = [
        "source",
        "condition",
        "scenario",
        *FEATURES,
    ]

    missing = [
        column for column in required_columns
        if column not in df.columns
    ]

    if missing:
        raise ValueError(
            "CSV is missing required columns: "
            + ", ".join(missing)
        )

    # Normalize text fields.
    for column in ["condition", "scenario"]:
        df[column] = (
            df[column]
            .astype(str)
            .str.strip()
            .str.lower()
        )

    # IMPORTANT:
    # Only original recordings are used.
    # Synthetic noise rows remain untouched in the source CSV.
    df = df[
        (df["scenario"] == "original")
        & (df["condition"].isin(["healthy", "faulty"]))
    ].copy()

    for feature in FEATURES:
        df[feature] = pd.to_numeric(
            df[feature],
            errors="coerce",
        )

    df = df.dropna(subset=FEATURES)

    if df.empty:
        raise ValueError(
            "No valid original healthy/faulty segments found."
        )

    return df


# ============================================================
# GROUP RECORDINGS
# ============================================================

def group_recordings(df):
    groups = {}

    for source, group in df.groupby("source"):
        name = str(source)

        groups[name] = {
            "condition": str(group["condition"].iloc[0]),
            "rows": group.copy(),
        }

    return groups


# ============================================================
# HEALTHY MOTOR BASELINE
# ============================================================

def median_absolute_deviation(values):
    values = np.asarray(values, dtype=float)
    median = np.median(values)

    return float(
        np.median(np.abs(values - median))
    )


def build_healthy_baseline(groups):
    healthy_groups = {
        name: item
        for name, item in groups.items()
        if item["condition"] == "healthy"
    }

    if len(healthy_groups) < 2:
        raise ValueError(
            "At least two healthy recordings are required."
        )

    baseline = {}

    for feature in FEATURES:
        recording_medians = {}
        recording_mads = []

        for name, item in healthy_groups.items():
            values = item["rows"][feature].to_numpy(dtype=float)

            recording_medians[name] = float(
                np.median(values)
            )

            recording_mads.append(
                median_absolute_deviation(values)
            )

        median_values = list(recording_medians.values())

        reference = float(np.median(median_values))

        within_scale = (
            1.4826 * float(np.median(recording_mads))
        )

        between_scale = (
            max(median_values) - min(median_values)
        ) / 2

        scale = max(
            within_scale,
            between_scale,
            FEATURE_FLOORS[feature],
        )

        baseline[feature] = {
            "reference": reference,
            "scale": float(scale),
            "healthy_recording_medians": recording_medians,
            "within_recording_scale": float(within_scale),
            "between_recording_scale": float(between_scale),
        }

    return baseline, healthy_groups


# ============================================================
# EXPLORATORY ANOMALY INDEX
# ============================================================

def calculate_anomaly_scores(df, baseline):
    results = df.copy()

    weighted_score = np.zeros(len(results), dtype=float)

    for feature in FEATURES:
        reference = baseline[feature]["reference"]
        scale = baseline[feature]["scale"]

        deviation = (
            (results[feature] - reference) / scale
        ).clip(lower=0)

        results[feature + "_anomaly"] = deviation

        weighted_score += (
            deviation.to_numpy() * WEIGHTS[feature]
        )

    # This is an exploratory index, not a probability.
    results["anomaly_index"] = weighted_score * 25.0

    return results


# ============================================================
# AUDIO DECODING
# ============================================================

def decode_audio(path):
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

    process = subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )

    if process.returncode != 0:
        raise RuntimeError(
            f"Audio decoding failed for {path.name}:\n"
            + process.stderr.decode(
                "utf-8",
                errors="replace",
            )
        )

    audio = np.frombuffer(
        process.stdout,
        dtype=np.float32,
    ).copy()

    if len(audio) == 0:
        raise ValueError(
            f"No audio samples found in {path.name}"
        )

    return audio


# ============================================================
# FREQUENCY SPECTRUM
# ============================================================

def calculate_spectrum(path):
    audio = decode_audio(path)

    nperseg = min(8192, len(audio))

    frequencies, power = welch(
        audio,
        fs=SAMPLE_RATE,
        nperseg=nperseg,
        noverlap=nperseg // 2,
    )

    power_db = 10 * np.log10(
        np.maximum(power, 1e-15)
    )

    return frequencies, power_db


def create_spectrum_plot():
    recordings = [
        (HEALTHY_FILES[0], "Healthy recording 1"),
        (HEALTHY_FILES[1], "Healthy recording 2"),
        (FAULTY_FILE, "Faulty recording"),
    ]

    plt.figure(figsize=(13, 7))

    for path, label in recordings:
        frequencies, power_db = calculate_spectrum(path)

        plt.plot(
            frequencies,
            power_db,
            linewidth=1,
            label=label,
        )

    plt.xlim(0, 7500)
    plt.xlabel("Frequency (Hz)")
    plt.ylabel("Power spectral density (dB/Hz)")
    plt.title("30 kW Motor Frequency Spectrum Comparison")
    plt.grid(True, alpha=0.3)
    plt.legend()
    plt.tight_layout()

    output = OUTPUT_DIR / "motor_frequency_spectrum.png"

    plt.savefig(output, dpi=160)
    plt.close()

    print("Created:", output)


# ============================================================
# FEATURE COMPARISON
# ============================================================

def create_feature_plot(groups):
    data = []
    labels = []

    for name, item in groups.items():
        values = item["rows"]["upper_1000_2500"]

        data.append(values.to_numpy(dtype=float))

        labels.append(
            f"{item['condition'].title()}\n{name}"
        )

    plt.figure(figsize=(12, 6))

    plt.boxplot(
        data,
        tick_labels=labels,
        showfliers=True,
    )

    plt.ylabel("Relative power: 1–2.5 kHz")
    plt.title("Healthy vs Faulty Motor - Upper Frequency Band")
    plt.xticks(rotation=15, ha="right")
    plt.grid(axis="y", alpha=0.3)
    plt.tight_layout()

    output = OUTPUT_DIR / "upper_band_comparison.png"

    plt.savefig(output, dpi=160)
    plt.close()

    print("Created:", output)


# ============================================================
# EXPORT SEGMENT SCORES
# ============================================================

def export_segment_scores(scored):
    output = OUTPUT_DIR / "motor_segment_scores.csv"

    scored.to_csv(
        output,
        index=False,
        float_format="%.6f",
    )

    print("Created:", output)


# ============================================================
# JSON REPORT
# ============================================================

def build_report(scored, baseline, healthy_groups, groups):
    recording_summary = {}

    for name, item in groups.items():
        group = item["rows"]

        recording_summary[name] = {
            "condition": item["condition"],
            "segment_count": int(len(group)),
            "features": {},
        }

        for feature in FEATURES:
            recording_summary[name]["features"][feature] = {
                "median": float(group[feature].median()),
                "p10": float(group[feature].quantile(0.10)),
                "p90": float(group[feature].quantile(0.90)),
            }

    condition_summary = {}

    for condition in ["healthy", "faulty"]:
        subset = scored[
            scored["condition"] == condition
        ]

        if subset.empty:
            continue

        condition_summary[condition] = {
            "segment_count": int(len(subset)),
            "median_anomaly_index": float(
                subset["anomaly_index"].median()
            ),
            "p90_anomaly_index": float(
                subset["anomaly_index"].quantile(0.90)
            ),
            "median_features": {
                feature: float(subset[feature].median())
                for feature in FEATURES
            },
        }

    report = {
        "project": "ACOUSTIQ AI",
        "analysis": "Motor Signature Analysis V1.1",
        "sample_rate_hz": SAMPLE_RATE,

        "source_csv": str(INPUT_CSV),

        "data_selection": {
            "scenario_used": "original",
            "original_segment_count": int(len(scored)),
            "synthetic_noise_segments_excluded": True,
        },

        "recording_conditions": {
            "motor_power": "30 kW",
            "load": "No load",
            "camera": "Same camera",
            "microphone_distance": "Same distance",
            "audio_gain_mode": "Not confirmed",
        },

        "healthy_baseline": baseline,
        "recordings": recording_summary,
        "condition_summary": condition_summary,

        "healthy_recording_count": len(healthy_groups),

        "faulty_recording_count": sum(
            1 for item in groups.values()
            if item["condition"] == "faulty"
        ),

        "limitations": [
            "Only two unique healthy recordings are available.",
            "Only one faulty recording is available.",
            "Overlapping time windows are not independent motor tests.",
            "Synthetic noise mixing does not reproduce every factory condition.",
            "Bearing geometry and designation are unknown.",
            "The anomaly index is exploratory, not a failure probability.",
            "The analysis does not establish a confirmed bearing diagnosis.",
        ],
    }

    output = OUTPUT_DIR / "motor_signature_report.json"

    with output.open("w", encoding="utf-8") as file:
        json.dump(
            report,
            file,
            indent=4,
            allow_nan=False,
        )

    print("Created:", output)


# ============================================================
# MAIN
# ============================================================

def main():
    print("\n========================================")
    print(" ACOUSTIQ AI - MOTOR SIGNATURE V1.1")
    print("========================================\n")

    ensure_inputs()

    print("Loading original recording segments...")

    df = load_original_segments()

    print(f"Original segments loaded: {len(df)}")

    groups = group_recordings(df)

    print("\nRecording breakdown:")

    for name, item in groups.items():
        print(
            f"  {item['condition'].upper():8} "
            f"{name}: {len(item['rows'])} segments"
        )

    print("\nBuilding healthy motor baseline...")

    baseline, healthy_groups = build_healthy_baseline(groups)

    print("\nHealthy baseline references:")

    for feature, values in baseline.items():
        print(
            f"  {feature}: "
            f"{values['reference']:.4f} "
            f"(scale: {values['scale']:.4f})"
        )

    print("\nCalculating anomaly scores...")

    scored = calculate_anomaly_scores(df, baseline)

    export_segment_scores(scored)

    print("\nGenerating frequency spectrum...")

    create_spectrum_plot()

    print("\nGenerating feature comparison...")

    create_feature_plot(groups)

    print("\nBuilding JSON report...")

    build_report(
        scored,
        baseline,
        healthy_groups,
        groups,
    )

    print("\n========================================")
    print(" ANALYSIS COMPLETED")
    print("========================================")

    print("\nOutput folder:")
    print(OUTPUT_DIR)

    print("\nGenerated files:")

    for path in sorted(OUTPUT_DIR.iterdir()):
        print(" ", path.name)

    print(
        "\nNOTE: The anomaly index is exploratory. "
        "It is not a probability of bearing failure."
    )


if __name__ == "__main__":
    main()
