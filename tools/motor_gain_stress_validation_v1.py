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

BROADBAND = (20, 7500)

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

GAIN_DB_VALUES = [-12, -6, 0, 6, 12]
THRESHOLD_FACTORS = [1.00, 1.25]

MIN_EVENT_DURATION = 0.100
MAX_GAP_SECONDS = 0.100

OUTPUT_DIR = (
    ROOT
    / "results"
    / "motor_signature"
    / "full_recording_temporal"
    / "gain_stress_validation_v1"
)

OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

SUMMARY_OUTPUT = OUTPUT_DIR / "gain_stress_summary.csv"
THRESHOLD_OUTPUT = OUTPUT_DIR / "gain_stress_thresholds.csv"
INVARIANCE_OUTPUT = OUTPUT_DIR / "gain_normalization_invariance.csv"
REPORT_OUTPUT = OUTPUT_DIR / "gain_stress_report.txt"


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

    return audio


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

    if len(filtered) < WINDOW:
        raise ValueError("Recording is shorter than one analysis window.")

    frames = np.lib.stride_tricks.sliding_window_view(
        filtered,
        WINDOW,
    )[::HOP]

    values = np.sqrt(
        np.mean(
            np.square(frames, dtype=np.float64),
            axis=1,
        )
    )

    times = (
        np.arange(len(values), dtype=np.float64)
        * HOP
        / RATE
    )

    return times, values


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


def detect_events(times, values, threshold):
    mask = values > threshold

    active = np.flatnonzero(mask)

    if len(active) == 0:
        return []

    max_gap_frames = int(
        round(
            MAX_GAP_SECONDS
            / (HOP / RATE)
        )
    )

    split_positions = np.where(
        np.diff(active) > max_gap_frames + 1
    )[0] + 1

    groups = np.split(
        active,
        split_positions,
    )

    events = []

    for group in groups:
        first = int(group[0])
        last = int(group[-1])

        start_seconds = float(times[first])

        end_seconds = float(
            times[last] + WINDOW / RATE
        )

        duration = end_seconds - start_seconds

        if duration < MIN_EVENT_DURATION:
            continue

        events.append({
            "start_seconds": start_seconds,
            "end_seconds": end_seconds,
            "duration_seconds": duration,
            "peak_value": float(np.max(values[group])),
            "median_value": float(np.median(values[group])),
            "window_count": len(group),
        })

    return events


def main():
    print("=" * 78)
    print("ACOUSTIQ AI - CONTROLLED GAIN STRESS VALIDATION V1")
    print("RAW RMS VS BROADBAND-NORMALIZED BAND RMS")
    print("=" * 78)

    audio_data = {}

    for recording in RECORDINGS:
        path = recording["path"]

        if not path.exists():
            raise FileNotFoundError(path)

        print(f"\nDecoding: {recording['file']}")

        audio = decode(path)

        audio_data[recording["file"]] = {
            "condition": recording["condition"],
            "audio": audio,
            "duration": len(audio) / RATE,
            "original_peak": float(np.max(np.abs(audio))),
        }

        print(
            f"  Condition: {recording['condition']}"
            f" | Duration: {len(audio) / RATE:.3f}s"
            f" | Original peak: {np.max(np.abs(audio)):.6f}"
        )

    print("\nCalculating original healthy baselines and gain variants.")

    profiles = {}

    gain_multipliers = {
        gain_db: 10.0 ** (gain_db / 20.0)
        for gain_db in GAIN_DB_VALUES
    }

    for recording in RECORDINGS:
        name = recording["file"]

        original_audio = audio_data[name]["audio"]

        profiles[name] = {}

        for gain_db, multiplier in gain_multipliers.items():
            print(
                f"\nProcessing {name} at {gain_db:+d} dB"
            )

            scaled_audio = (
                original_audio.astype(np.float64)
                * multiplier
            )

            broadband_times, broadband_values = calculate_band_rms(
                scaled_audio,
                *BROADBAND,
            )

            profiles[name][gain_db] = {
                "bands": {},
            }

            for band_name, (low, high) in BANDS.items():
                times, band_values = calculate_band_rms(
                    scaled_audio,
                    low,
                    high,
                )

                if len(times) != len(broadband_times):
                    raise ValueError(
                        f"Window mismatch: {name}, {band_name}, {gain_db}"
                    )

                if not np.allclose(times, broadband_times):
                    raise ValueError(
                        f"Timestamp mismatch: {name}, {band_name}, {gain_db}"
                    )

                normalized_values = (
                    band_values
                    / np.maximum(broadband_values, 1e-12)
                )

                profiles[name][gain_db]["bands"][band_name] = {
                    "times": times,
                    "raw_band_rms": band_values,
                    "normalized_band_rms": normalized_values,
                }

    healthy_names = [
        item["file"]
        for item in RECORDINGS
        if item["condition"] == "healthy"
    ]

    summary_rows = []
    threshold_rows = []
    invariance_rows = []

    print("\n" + "=" * 78)
    print("ORIGINAL HEALTHY BASELINE THRESHOLDS")
    print("=" * 78)

    for band_name, (low, high) in BANDS.items():

        for metric in (
            "raw_band_rms",
            "normalized_band_rms",
        ):

            for baseline_name in healthy_names:

                baseline_values = profiles[
                    baseline_name
                ][0]["bands"][band_name][metric]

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

                        for gain_db in GAIN_DB_VALUES:

                            band_profile = profiles[
                                test_name
                            ][gain_db]["bands"][band_name]

                            times = band_profile["times"]
                            values = band_profile[metric]

                            events = detect_events(
                                times,
                                values,
                                threshold,
                            )

                            duration = audio_data[
                                test_name
                            ]["duration"]

                            total_event_duration = sum(
                                event["duration_seconds"]
                                for event in events
                            )

                            occupancy = (
                                total_event_duration
                                / duration
                                * 100
                                if duration > 0
                                else 0
                            )

                            above_count = int(
                                np.sum(values > threshold)
                            )

                            above_percent = (
                                above_count / len(values) * 100
                                if len(values)
                                else 0
                            )

                            longest_event = max(
                                (
                                    event["duration_seconds"]
                                    for event in events
                                ),
                                default=0,
                            )

                            summary_rows.append({
                                "band": band_name,
                                "low_frequency_hz": low,
                                "high_frequency_hz": high,
                                "metric": metric,
                                "baseline_recording": baseline_name,
                                "threshold_factor": factor,
                                "threshold": threshold,
                                "test_recording": test_name,
                                "condition": condition,
                                "test_gain_db": gain_db,
                                "gain_multiplier": gain_multipliers[gain_db],
                                "event_count": len(events),
                                "event_occupancy_percent": occupancy,
                                "windows_above_threshold": above_count,
                                "windows_above_threshold_percent": above_percent,
                                "longest_event_seconds": longest_event,
                                "maximum_window_value": float(np.max(values)),
                                "median_window_value": float(np.median(values)),
                            })

    print("\n" + "=" * 78)
    print("NORMALIZED FEATURE GAIN INVARIANCE")
    print("=" * 78)

    for recording in RECORDINGS:
        name = recording["file"]

        for band_name in BANDS:

            reference = profiles[
                name
            ][0]["bands"][band_name]["normalized_band_rms"]

            for gain_db in GAIN_DB_VALUES:
                values = profiles[
                    name
                ][gain_db]["bands"][band_name]["normalized_band_rms"]

                absolute_difference = np.abs(
                    values - reference
                )

                max_difference = float(
                    np.max(absolute_difference)
                )

                mean_difference = float(
                    np.mean(absolute_difference)
                )

                max_relative_difference_percent = (
                    float(
                        np.max(
                            absolute_difference
                            / np.maximum(
                                np.abs(reference),
                                1e-12,
                            )
                        )
                    )
                    * 100
                )

                invariance_rows.append({
                    "recording": name,
                    "condition": recording["condition"],
                    "band": band_name,
                    "gain_db": gain_db,
                    "maximum_absolute_difference": max_difference,
                    "mean_absolute_difference": mean_difference,
                    "maximum_relative_difference_percent": (
                        max_relative_difference_percent
                    ),
                })

                print(
                    f"{name} | {band_name} | {gain_db:+d} dB"
                    f" | Max absolute difference: {max_difference:.12f}"
                    f" | Max relative difference: "
                    f"{max_relative_difference_percent:.8f}%"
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
    print("GAIN STRESS SUMMARY")
    print("=" * 78)

    grouped = (
        summary_df
        .groupby(
            [
                "band",
                "metric",
                "baseline_recording",
                "threshold_factor",
                "test_gain_db",
            ],
            as_index=False,
        )
        .agg(
            maximum_healthy_occupancy_percent=(
                "event_occupancy_percent",
                lambda values: values[
                    summary_df.loc[
                        values.index,
                        "condition"
                    ].eq("healthy")
                ].max()
            ),
            faulty_occupancy_percent=(
                "event_occupancy_percent",
                lambda values: values[
                    summary_df.loc[
                        values.index,
                        "condition"
                    ].eq("faulty")
                ].max()
            ),
        )
    )

    print(
        grouped.to_string(index=False)
    )

    report = [
        "ACOUSTIQ AI - CONTROLLED GAIN STRESS VALIDATION V1",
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
        "Gain variants: -12, -6, 0, +6 and +12 dB.",
        "Gain was applied digitally to the original decoded waveform.",
        "No clipping or amplitude limiting was applied.",
        "Thresholds were calculated from original 0 dB healthy recordings.",
        "Each healthy recording independently supplies a baseline.",
        "Threshold factors: 1.00 and 1.25.",
        "",
        "INTERPRETATION",
        "-" * 78,
        "This experiment tests resistance to fixed broadband gain scaling.",
        "It does not simulate microphone automatic gain control.",
        "It does not establish real-world recording invariance.",
        "A constant gain multiplier affects both numerator and denominator",
        "of the normalized ratio equally under ideal linear processing.",
        "Therefore normalized ratios are expected to remain nearly invariant.",
        "Real microphone AGC may be time-varying, nonlinear or frequency-dependent.",
        "",
        "LIMITATIONS",
        "-" * 78,
        "Only two healthy recordings and one faulty recording are available.",
        "The recordings do not establish general fault detection performance.",
        "Broadband normalization is not a calibrated physical measurement.",
        "No specific mechanical fault is diagnosed by this experiment.",
        "Results are exploratory and are not validated alarm thresholds.",
        "",
        "SUMMARY",
        "-" * 78,
        grouped.to_string(index=False),
        "",
        "NORMALIZATION INVARIANCE",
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

    print("\nCONTROLLED GAIN STRESS VALIDATION COMPLETED")


if __name__ == "__main__":
    main()
