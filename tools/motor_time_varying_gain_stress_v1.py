from pathlib import Path
from io import BytesIO
import subprocess

import numpy as np
import pandas as pd
import soundfile as sf
from scipy import signal
import imageio_ffmpeg


ROOT = Path(__file__).resolve().parent.parent

RATE = 16000
WINDOW = 1600
HOP = 400

BANDS = {
    "1000_1250_hz": (1000, 1250),
    "1000_1500_hz": (1000, 1500),
}

RECORDINGS = [
    {
        "file": "good motor.m4a",
        "condition": "healthy",
        "path": ROOT / "data" / "field_recordings" / "healthy" / "good motor.m4a",
    },
    {
        "file": "good motor1.m4a",
        "condition": "healthy",
        "path": ROOT / "data" / "field_recordings" / "healthy" / "good motor1.m4a",
    },
    {
        "file": "faulty_30kw_drive_bearing.m4a",
        "condition": "faulty",
        "path": ROOT / "data" / "field_recordings" / "faulty" / "faulty_30kw_drive_bearing.m4a",
    },
]

THRESHOLD_FACTORS = [1.00, 1.25]
METRICS = ["raw_band_rms", "normalized_band_rms"]

OUTPUT_DIR = (
    ROOT
    / "results"
    / "motor_signature"
    / "full_recording_temporal"
    / "time_varying_gain_stress_v1"
)

OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

SUMMARY_OUTPUT = OUTPUT_DIR / "time_varying_gain_summary.csv"
THRESHOLD_OUTPUT = OUTPUT_DIR / "time_varying_gain_thresholds.csv"
INVARIANCE_OUTPUT = OUTPUT_DIR / "time_varying_gain_invariance.csv"
REPORT_OUTPUT = OUTPUT_DIR / "time_varying_gain_report.txt"


def decode(path):
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()

    command = [
        ffmpeg,
        "-v", "error",
        "-i", str(path),
        "-f", "wav",
        "-ac", "1",
        "-ar", str(RATE),
        "pipe:1",
    ]

    result = subprocess.run(
        command,
        capture_output=True,
        check=True,
    )

    audio, sample_rate = sf.read(
        BytesIO(result.stdout),
        dtype="float32",
    )

    if sample_rate != RATE:
        raise ValueError(
            f"Unexpected sample rate: {sample_rate}"
        )

    if audio.ndim != 1:
        raise ValueError(
            f"Expected mono audio: {path}"
        )

    return audio.astype(np.float64)


def create_gain_profiles(audio):
    duration = len(audio) / RATE
    times = np.arange(len(audio), dtype=np.float64) / RATE

    profiles = {}

    # Slow sinusoidal gain drift: +/- 6 dB.
    slow_6_db = 6.0 * np.sin(
        2.0 * np.pi * 0.08 * times
    )

    profiles["slow_drift_6db"] = (
        10.0 ** (slow_6_db / 20.0)
    )

    # Larger slow sinusoidal gain drift: +/- 12 dB.
    slow_12_db = 12.0 * np.sin(
        2.0 * np.pi * 0.05 * times
    )

    profiles["slow_drift_12db"] = (
        10.0 ** (slow_12_db / 20.0)
    )

    # Alternating -6 dB / +6 dB levels with 0.5-second
    # linear transitions around each six-second boundary.
    knot_times = [0.0]
    knot_db = [-6.0]

    current_db = -6.0
    boundary = 6.0

    while boundary < duration:
        next_db = 6.0 if current_db == -6.0 else -6.0

        knot_times.append(max(0.0, boundary - 0.25))
        knot_db.append(current_db)

        knot_times.append(boundary + 0.25)
        knot_db.append(next_db)

        current_db = next_db
        boundary += 6.0

    knot_times.append(duration)
    knot_db.append(current_db)

    stepped_db = np.interp(
        times,
        knot_times,
        knot_db,
    )

    profiles["stepped_gain_6db"] = (
        10.0 ** (stepped_db / 20.0)
    )

    profiles["original"] = np.ones(
        len(audio),
        dtype=np.float64,
    )

    return profiles


def calculate_band_rms(audio, low, high):
    sos = signal.butter(
        4,
        [low, high],
        btype="bandpass",
        fs=RATE,
        output="sos",
    )

    filtered = signal.sosfiltfilt(
        sos,
        audio,
    )

    frames = np.lib.stride_tricks.sliding_window_view(
        filtered,
        WINDOW,
    )[::HOP]

    values = np.sqrt(
        np.mean(
            np.square(frames),
            axis=1,
        )
    )

    times = (
        np.arange(len(values), dtype=np.float64)
        * HOP
        / RATE
    )

    return times, values


def calculate_features(audio):
    broadband_times, broadband_values = calculate_band_rms(
        audio,
        20,
        7500,
    )

    result = {}

    for band_name, (low, high) in BANDS.items():
        times, band_values = calculate_band_rms(
            audio,
            low,
            high,
        )

        if len(times) != len(broadband_times):
            raise ValueError(
                f"Window mismatch for {band_name}"
            )

        if not np.allclose(times, broadband_times):
            raise ValueError(
                f"Timestamp mismatch for {band_name}"
            )

        normalized_values = (
            band_values
            / np.maximum(broadband_values, 1e-12)
        )

        result[band_name] = {
            "times": times,
            "raw_band_rms": band_values,
            "normalized_band_rms": normalized_values,
        }

    return result


def robust_threshold(values):
    median = float(np.median(values))

    mad = float(
        np.median(
            np.abs(values - median)
        )
    )

    robust_sigma = 1.4826 * mad

    threshold = median + 3.0 * robust_sigma

    return threshold, median, robust_sigma


def main():
    print("=" * 78)
    print("ACOUSTIQ AI - TIME-VARYING GAIN STRESS VALIDATION V1")
    print("=" * 78)

    audio_data = {}
    profiles = {}

    for recording in RECORDINGS:
        name = recording["file"]
        path = recording["path"]

        if not path.exists():
            raise FileNotFoundError(path)

        print(f"\nDecoding: {name}")

        audio = decode(path)

        audio_data[name] = {
            "audio": audio,
            "condition": recording["condition"],
            "duration": len(audio) / RATE,
        }

        print(
            f"  Condition: {recording['condition']}"
            f" | Duration: {len(audio) / RATE:.3f}s"
        )

        gain_profiles = create_gain_profiles(audio)

        profiles[name] = {}

        for profile_name, gain_envelope in gain_profiles.items():
            print(f"  Analysing gain profile: {profile_name}")

            modified_audio = audio * gain_envelope

            profiles[name][profile_name] = calculate_features(
                modified_audio
            )

    healthy_names = [
        item["file"]
        for item in RECORDINGS
        if item["condition"] == "healthy"
    ]

    summary_rows = []
    threshold_rows = []
    invariance_rows = []

    profile_names = [
        "original",
        "slow_drift_6db",
        "slow_drift_12db",
        "stepped_gain_6db",
    ]

    print("\n" + "=" * 78)
    print("ORIGINAL HEALTHY BASELINE THRESHOLDS")
    print("=" * 78)

    for band_name in BANDS:

        for metric in METRICS:

            for baseline_name in healthy_names:

                baseline_values = profiles[
                    baseline_name
                ]["original"][band_name][metric]

                base_threshold, median, robust_sigma = (
                    robust_threshold(baseline_values)
                )

                for factor in THRESHOLD_FACTORS:
                    threshold = base_threshold * factor

                    threshold_rows.append({
                        "band": band_name,
                        "metric": metric,
                        "baseline_recording": baseline_name,
                        "threshold_factor": factor,
                        "baseline_median": median,
                        "baseline_robust_sigma": robust_sigma,
                        "base_threshold": base_threshold,
                        "applied_threshold": threshold,
                    })

                    print(
                        f"\n{band_name} | {metric}"
                        f"\nBaseline: {baseline_name}"
                        f"\nFactor: {factor:.2f}"
                        f"\nThreshold: {threshold:.10f}"
                    )

                    for recording in RECORDINGS:
                        test_name = recording["file"]
                        condition = recording["condition"]

                        for profile_name in profile_names:
                            values = profiles[
                                test_name
                            ][profile_name][band_name][metric]

                            above_count = int(
                                np.sum(values > threshold)
                            )

                            above_percent = (
                                above_count / len(values) * 100
                                if len(values)
                                else 0
                            )

                            summary_rows.append({
                                "band": band_name,
                                "metric": metric,
                                "baseline_recording": baseline_name,
                                "threshold_factor": factor,
                                "threshold": threshold,
                                "test_recording": test_name,
                                "condition": condition,
                                "gain_profile": profile_name,
                                "windows_above_threshold": above_count,
                                "windows_above_threshold_percent": above_percent,
                                "median_window_value": float(np.median(values)),
                                "maximum_window_value": float(np.max(values)),
                            })

    print("\n" + "=" * 78)
    print("FEATURE CHANGE UNDER TIME-VARYING GAIN")
    print("=" * 78)

    for recording in RECORDINGS:
        name = recording["file"]
        condition = recording["condition"]

        for band_name in BANDS:
            for metric in METRICS:

                reference = profiles[
                    name
                ]["original"][band_name][metric]

                for profile_name in profile_names:
                    values = profiles[
                        name
                    ][profile_name][band_name][metric]

                    absolute_difference = np.abs(
                        values - reference
                    )

                    relative_difference = (
                        absolute_difference
                        / np.maximum(np.abs(reference), 1e-12)
                        * 100.0
                    )

                    row = {
                        "recording": name,
                        "condition": condition,
                        "band": band_name,
                        "metric": metric,
                        "gain_profile": profile_name,
                        "mean_absolute_difference": float(
                            np.mean(absolute_difference)
                        ),
                        "median_absolute_difference": float(
                            np.median(absolute_difference)
                        ),
                        "p95_absolute_difference": float(
                            np.percentile(absolute_difference, 95)
                        ),
                        "maximum_absolute_difference": float(
                            np.max(absolute_difference)
                        ),
                        "p95_relative_difference_percent": float(
                            np.percentile(relative_difference, 95)
                        ),
                    }

                    invariance_rows.append(row)

                    if metric == "normalized_band_rms":
                        print(
                            f"{name} | {band_name} | {profile_name}"
                            f" | Mean absolute difference: "
                            f"{row['mean_absolute_difference']:.8f}"
                            f" | P95 relative difference: "
                            f"{row['p95_relative_difference_percent']:.4f}%"
                        )

    summary_df = pd.DataFrame(summary_rows)
    threshold_df = pd.DataFrame(threshold_rows)
    invariance_df = pd.DataFrame(invariance_rows)

    summary_df.to_csv(
        SUMMARY_OUTPUT,
        index=False,
    )

    threshold_df.to_csv(
        THRESHOLD_OUTPUT,
        index=False,
    )

    invariance_df.to_csv(
        INVARIANCE_OUTPUT,
        index=False,
    )

    print("\n" + "=" * 78)
    print("NORMALIZED THRESHOLD TRANSFER SUMMARY")
    print("=" * 78)

    normalized_summary = summary_df[
        summary_df["metric"] == "normalized_band_rms"
    ]

    print(
        normalized_summary[
            [
                "band",
                "baseline_recording",
                "threshold_factor",
                "test_recording",
                "condition",
                "gain_profile",
                "windows_above_threshold_percent",
            ]
        ].to_string(index=False)
    )

    report = [
        "ACOUSTIQ AI - TIME-VARYING GAIN STRESS VALIDATION V1",
        "=" * 78,
        "",
        "METHOD",
        "-" * 78,
        "Original recordings decoded to mono at 16 kHz.",
        "Candidate bands: 1000-1250 Hz and 1000-1500 Hz.",
        "Broadband reference: 20-7500 Hz.",
        "Fourth-order Butterworth bandpass filters.",
        "Window size: 100 ms.",
        "Hop size: 25 ms.",
        "Raw metric: candidate band RMS.",
        "Normalized metric: candidate band RMS / broadband RMS.",
        "Gain profiles:",
        "  Original: constant 0 dB.",
        "  Slow drift: sinusoidal +/- 6 dB at 0.08 Hz.",
        "  Slow drift: sinusoidal +/- 12 dB at 0.05 Hz.",
        "  Stepped gain: alternating -6 dB and +6 dB with 0.5-second ramps.",
        "Thresholds calculated from original healthy recordings only.",
        "Threshold factors: 1.00 and 1.25.",
        "",
        "INTERPRETATION",
        "-" * 78,
        "This is a synthetic time-varying gain stress test.",
        "It is not a recording from an actual microphone AGC system.",
        "Time-varying gain can alter spectral ratios through modulation",
        "and interactions with the analysis filters and window boundaries.",
        "A stable normalized feature under this test would be encouraging,",
        "but would not prove resistance to real microphone AGC.",
        "",
        "LIMITATIONS",
        "-" * 78,
        "Only two healthy recordings and one faulty recording are available.",
        "The gain profiles are simulated rather than measured from the camera.",
        "No specific mechanical fault is diagnosed.",
        "Results are exploratory, not validated alarm thresholds.",
        "",
        "NORMALIZED THRESHOLD SUMMARY",
        "-" * 78,
        normalized_summary.to_string(index=False),
        "",
        "FEATURE INVARIANCE SUMMARY",
        "-" * 78,
        invariance_df.to_string(index=False),
    ]

    REPORT_OUTPUT.write_text(
        "\n".join(report),
        encoding="utf-8",
    )

    print("\nOUTPUT FILES")
    print(SUMMARY_OUTPUT)
    print(THRESHOLD_OUTPUT)
    print(INVARIANCE_OUTPUT)
    print(REPORT_OUTPUT)

    print("\nTIME-VARYING GAIN STRESS VALIDATION COMPLETED")


if __name__ == "__main__":
    main()
