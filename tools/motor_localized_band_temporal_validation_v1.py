from pathlib import Path
from io import BytesIO
import subprocess

import numpy as np
import pandas as pd
import soundfile as sf
import imageio_ffmpeg
from scipy import signal


ROOT = Path(__file__).resolve().parents[1]
RATE = 16000

WINDOW = 1600
HOP = 400
MIN_EVENT_DURATION = 0.100
MAX_GAP_SECONDS = 0.100

RECORDINGS = [
    {
        "file": "good motor.m4a",
        "condition": "healthy",
        "path": ROOT / "data" / "field_recordings"
        / "healthy" / "good motor.m4a",
    },
    {
        "file": "good motor1.m4a",
        "condition": "healthy",
        "path": ROOT / "data" / "field_recordings"
        / "healthy" / "good motor1.m4a",
    },
    {
        "file": "faulty_30kw_drive_bearing.m4a",
        "condition": "faulty",
        "path": ROOT / "data" / "field_recordings"
        / "faulty" / "faulty_30kw_drive_bearing.m4a",
    },
]

BANDS = {
    "lower_candidate_1000_1250": (1000, 1250),
    "combined_candidate_1000_1500": (1000, 1500),
}

OUTPUT_DIR = (
    ROOT / "results" / "motor_signature"
    / "full_recording_temporal"
    / "localized_band_validation_v1"
)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

PROFILE_OUTPUT = OUTPUT_DIR / "localized_band_temporal_profiles.csv"
SUMMARY_OUTPUT = OUTPUT_DIR / "localized_band_temporal_summary.csv"
EVENT_OUTPUT = OUTPUT_DIR / "localized_band_detected_events.csv"
THRESHOLD_OUTPUT = OUTPUT_DIR / "localized_band_thresholds.csv"
REPORT_OUTPUT = OUTPUT_DIR / "localized_band_validation_report.txt"


def decode(path):
    command = [
        imageio_ffmpeg.get_ffmpeg_exe(),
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

    audio, rate = sf.read(
        BytesIO(result.stdout),
        dtype="float32",
    )

    if audio.ndim > 1:
        audio = audio.mean(axis=1)

    if rate != RATE:
        raise ValueError(f"Unexpected sample rate: {rate}")

    return audio


def calculate_band_rms(audio, low, high):
    sos = signal.butter(
        4,
        [low, high],
        btype="bandpass",
        fs=RATE,
        output="sos",
    )

    filtered = signal.sosfiltfilt(sos, audio)

    values = []
    times = []

    for start in range(
        0,
        len(filtered) - WINDOW + 1,
        HOP,
    ):
        segment = filtered[start:start + WINDOW]

        values.append(
            float(np.sqrt(np.mean(segment ** 2)))
        )

        times.append(start / RATE)

    return np.asarray(times), np.asarray(values)


def robust_threshold(values):
    median = float(np.median(values))
    mad = float(np.median(np.abs(values - median)))
    robust_sigma = 1.4826 * mad

    return median + 3.0 * robust_sigma, median, robust_sigma


def detect_events(times, values, threshold):
    active = values > threshold

    active_indices = np.flatnonzero(active)

    if len(active_indices) == 0:
        return []

    max_gap_frames = int(
        round(MAX_GAP_SECONDS * RATE / HOP)
    )

    groups = []
    current = [int(active_indices[0])]

    for index in active_indices[1:]:
        index = int(index)

        if index - current[-1] <= max_gap_frames + 1:
            current.append(index)
        else:
            groups.append(current)
            current = [index]

    groups.append(current)

    events = []

    for group in groups:
        first = group[0]
        last = group[-1]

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
            "peak_rms": float(np.max(values[group])),
            "median_rms": float(np.median(values[group])),
            "mean_rms": float(np.mean(values[group])),
            "window_count": len(group),
        })

    return events


def main():
    print("=" * 76)
    print("ACOUSTIQ AI - LOCALIZED BAND TEMPORAL VALIDATION V1")
    print("HEALTHY-ONLY ROBUST THRESHOLDS")
    print("=" * 76)

    recordings_data = {}

    for recording in RECORDINGS:
        path = recording["path"]

        if not path.exists():
            raise FileNotFoundError(path)

        print(f"\nDecoding: {recording['file']}")

        audio = decode(path)

        print(
            f"  Condition: {recording['condition']}"
            f" | Duration: {len(audio) / RATE:.3f}s"
        )

        recordings_data[recording["file"]] = {
            "condition": recording["condition"],
            "audio": audio,
        }

    profile_rows = []
    threshold_rows = []
    event_rows = []
    summary_rows = []

    for band_name, (low, high) in BANDS.items():
        print("\n" + "=" * 76)
        print(f"ANALYSING {band_name}: {low}-{high} Hz")
        print("=" * 76)

        band_values = {}

        for recording in RECORDINGS:
            name = recording["file"]
            data = recordings_data[name]

            times, values = calculate_band_rms(
                data["audio"], low, high
            )

            band_values[name] = (times, values)

        healthy_values = np.concatenate([
            band_values[recording["file"]][1]
            for recording in RECORDINGS
            if recording["condition"] == "healthy"
        ])

        threshold, healthy_median, robust_sigma = (
            robust_threshold(healthy_values)
        )

        threshold_rows.append({
            "band": band_name,
            "low_frequency_hz": low,
            "high_frequency_hz": high,
            "healthy_window_count": len(healthy_values),
            "healthy_median_rms": healthy_median,
            "healthy_robust_sigma": robust_sigma,
            "threshold_median_plus_3mad": threshold,
        })

        print(f"Healthy pooled median: {healthy_median:.8f}")
        print(f"Healthy robust sigma: {robust_sigma:.8f}")
        print(f"Threshold: {threshold:.8f}")

        for recording in RECORDINGS:
            name = recording["file"]
            condition = recording["condition"]

            times, values = band_values[name]

            events = detect_events(
                times,
                values,
                threshold,
            )

            duration_seconds = len(
                recordings_data[name]["audio"]
            ) / RATE

            total_event_duration = sum(
                event["duration_seconds"]
                for event in events
            )

            occupancy = (
                total_event_duration / duration_seconds * 100
                if duration_seconds > 0 else 0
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
                "recording": name,
                "condition": condition,
                "recording_duration_seconds": duration_seconds,
                "window_count": len(values),
                "threshold": threshold,
                "event_count": len(events),
                "total_event_duration_seconds": (
                    total_event_duration
                ),
                "occupancy_percent": occupancy,
                "longest_event_seconds": longest_event,
                "maximum_window_rms": float(np.max(values)),
                "median_window_rms": float(np.median(values)),
                "windows_above_threshold": int(
                    np.sum(values > threshold)
                ),
            })

            for time_value, rms_value in zip(times, values):
                profile_rows.append({
                    "recording": name,
                    "condition": condition,
                    "band": band_name,
                    "time_seconds": float(time_value),
                    "band_rms": float(rms_value),
                    "threshold": threshold,
                    "above_threshold": bool(
                        rms_value > threshold
                    ),
                })

            for number, event in enumerate(events, start=1):
                event_rows.append({
                    "recording": name,
                    "condition": condition,
                    "band": band_name,
                    "event_number": number,
                    **event,
                })

            print(
                f"\n{name} ({condition})"
                f"\n  Events: {len(events)}"
                f"\n  Total event duration: "
                f"{total_event_duration:.3f}s"
                f"\n  Occupancy: {occupancy:.3f}%"
                f"\n  Longest event: {longest_event:.3f}s"
                f"\n  Maximum window RMS: {np.max(values):.8f}"
            )

    profile_df = pd.DataFrame(profile_rows)
    summary_df = pd.DataFrame(summary_rows)
    event_df = pd.DataFrame(event_rows)
    threshold_df = pd.DataFrame(threshold_rows)

    profile_df.to_csv(PROFILE_OUTPUT, index=False)
    summary_df.to_csv(SUMMARY_OUTPUT, index=False)
    event_df.to_csv(EVENT_OUTPUT, index=False)
    threshold_df.to_csv(THRESHOLD_OUTPUT, index=False)

    report = [
        "ACOUSTIQ AI - LOCALIZED BAND TEMPORAL VALIDATION V1",
        "=" * 76,
        "",
        "METHOD",
        "-" * 76,
        "Original recordings decoded to mono at 16 kHz.",
        "Fourth-order Butterworth bandpass filtering was used.",
        "Window size: 100 ms.",
        "Hop size: 25 ms.",
        "Threshold: pooled healthy median + 3 robust sigma.",
        "Robust sigma: 1.4826 multiplied by median absolute deviation.",
        "Thresholds were calculated separately for each candidate band.",
        "Event gaps up to 100 ms were bridged.",
        "Events shorter than 100 ms were discarded.",
        "",
        "THRESHOLDS",
        "-" * 76,
        threshold_df.to_string(index=False),
        "",
        "RECORDING SUMMARY",
        "-" * 76,
        summary_df.to_string(index=False),
        "",
        "LIMITATIONS",
        "-" * 76,
        "Only two healthy recordings and one faulty recording are available.",
        "Thresholds are exploratory and derived from the same two healthy",
        "recordings used in earlier analyses.",
        "A detected acoustic event does not establish a mechanical fault.",
        "Recording gain mode remains unconfirmed.",
        "This is not independent validation on a separate motor.",
    ]

    REPORT_OUTPUT.write_text(
        "\n".join(report),
        encoding="utf-8",
    )

    print("\n" + "=" * 76)
    print("FINAL TEMPORAL SUMMARY")
    print("=" * 76)
    print(summary_df.to_string(index=False))

    print("\nOUTPUT FILES")
    print(PROFILE_OUTPUT)
    print(SUMMARY_OUTPUT)
    print(EVENT_OUTPUT)
    print(THRESHOLD_OUTPUT)
    print(REPORT_OUTPUT)

    print("\nLOCALIZED BAND TEMPORAL VALIDATION COMPLETED")


if __name__ == "__main__":
    main()
