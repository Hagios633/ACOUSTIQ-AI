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

BANDS = {
    "1000_1250_hz": (1000, 1250),
    "1000_1500_hz": (1000, 1500),
}

THRESHOLD_FACTORS = [1.0, 1.25]

OUTPUT_DIR = (
    ROOT / "results" / "motor_signature"
    / "full_recording_temporal"
    / "healthy_baseline_transfer_v1"
)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

SUMMARY_OUTPUT = OUTPUT_DIR / "healthy_baseline_transfer_summary.csv"
THRESHOLD_OUTPUT = OUTPUT_DIR / "healthy_baseline_transfer_thresholds.csv"
EVENT_OUTPUT = OUTPUT_DIR / "healthy_baseline_transfer_events.csv"
REPORT_OUTPUT = OUTPUT_DIR / "healthy_baseline_transfer_report.txt"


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

    for start in range(0, len(filtered) - WINDOW + 1, HOP):
        segment = filtered[start:start + WINDOW]
        values.append(float(np.sqrt(np.mean(segment ** 2))))
        times.append(start / RATE)

    return np.asarray(times), np.asarray(values)


def robust_threshold(values):
    median = float(np.median(values))
    mad = float(np.median(np.abs(values - median)))
    robust_sigma = 1.4826 * mad

    return median + 3.0 * robust_sigma, median, robust_sigma


def detect_events(times, values, threshold):
    active_indices = np.flatnonzero(values > threshold)

    if len(active_indices) == 0:
        return []

    max_gap_frames = int(round(MAX_GAP_SECONDS * RATE / HOP))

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
        end_seconds = float(times[last] + WINDOW / RATE)
        duration = end_seconds - start_seconds

        if duration < MIN_EVENT_DURATION:
            continue

        events.append({
            "start_seconds": start_seconds,
            "end_seconds": end_seconds,
            "duration_seconds": duration,
            "peak_rms": float(np.max(values[group])),
            "median_rms": float(np.median(values[group])),
            "window_count": len(group),
        })

    return events


def main():
    print("=" * 76)
    print("ACOUSTIQ AI - HEALTHY BASELINE TRANSFER VALIDATION V1")
    print("LEAVE-ONE-HEALTHY-RECORDING-OUT")
    print("=" * 76)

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
        }

        print(
            f"  Condition: {recording['condition']}"
            f" | Duration: {len(audio) / RATE:.3f}s"
        )

    band_profiles = {}

    for band_name, (low, high) in BANDS.items():
        print(f"\nPreparing band: {band_name} ({low}-{high} Hz)")

        band_profiles[band_name] = {}

        for recording in RECORDINGS:
            name = recording["file"]
            times, values = calculate_band_rms(
                audio_data[name]["audio"],
                low,
                high,
            )

            band_profiles[band_name][name] = (times, values)

    summary_rows = []
    threshold_rows = []
    event_rows = []

    healthy_names = [
        item["file"]
        for item in RECORDINGS
        if item["condition"] == "healthy"
    ]

    for band_name in BANDS:
        print("\n" + "=" * 76)
        print(f"BASELINE TRANSFER: {band_name}")
        print("=" * 76)

        for baseline_name in healthy_names:
            baseline_values = band_profiles[band_name][baseline_name][1]

            base_threshold, median, robust_sigma = robust_threshold(
                baseline_values
            )

            for factor in THRESHOLD_FACTORS:
                threshold = base_threshold * factor

                threshold_rows.append({
                    "band": band_name,
                    "baseline_recording": baseline_name,
                    "threshold_factor": factor,
                    "baseline_window_count": len(baseline_values),
                    "baseline_median_rms": median,
                    "baseline_robust_sigma": robust_sigma,
                    "base_threshold": base_threshold,
                    "applied_threshold": threshold,
                })

                print(
                    f"\nBaseline: {baseline_name}"
                    f" | Factor: {factor:.2f}"
                    f" | Threshold: {threshold:.8f}"
                )

                for recording in RECORDINGS:
                    test_name = recording["file"]
                    condition = recording["condition"]

                    times, values = band_profiles[band_name][test_name]

                    events = detect_events(times, values, threshold)

                    duration = audio_data[test_name]["duration"]
                    total_event_duration = sum(
                        event["duration_seconds"] for event in events
                    )

                    occupancy = (
                        total_event_duration / duration * 100
                        if duration > 0 else 0
                    )

                    above_count = int(np.sum(values > threshold))
                    above_percent = (
                        above_count / len(values) * 100
                        if len(values) else 0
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
                        "baseline_recording": baseline_name,
                        "threshold_factor": factor,
                        "test_recording": test_name,
                        "condition": condition,
                        "threshold": threshold,
                        "event_count": len(events),
                        "total_event_duration_seconds": total_event_duration,
                        "event_occupancy_percent": occupancy,
                        "windows_above_threshold": above_count,
                        "windows_above_threshold_percent": above_percent,
                        "longest_event_seconds": longest_event,
                        "maximum_window_rms": float(np.max(values)),
                        "median_window_rms": float(np.median(values)),
                    })

                    for number, event in enumerate(events, start=1):
                        event_rows.append({
                            "band": band_name,
                            "baseline_recording": baseline_name,
                            "threshold_factor": factor,
                            "threshold": threshold,
                            "test_recording": test_name,
                            "condition": condition,
                            "event_number": number,
                            **event,
                        })

                    print(
                        f"  {test_name} ({condition}): "
                        f"{len(events)} events | "
                        f"{occupancy:.2f}% occupancy | "
                        f"{above_percent:.2f}% windows above threshold"
                    )

    summary_df = pd.DataFrame(summary_rows)
    threshold_df = pd.DataFrame(threshold_rows)
    event_df = pd.DataFrame(event_rows)

    summary_df.to_csv(SUMMARY_OUTPUT, index=False)
    threshold_df.to_csv(THRESHOLD_OUTPUT, index=False)
    event_df.to_csv(EVENT_OUTPUT, index=False)

    report = [
        "ACOUSTIQ AI - HEALTHY BASELINE TRANSFER VALIDATION V1",
        "=" * 76,
        "",
        "METHOD",
        "-" * 76,
        "Each healthy recording independently supplies a baseline.",
        "Threshold = baseline median + 3 robust sigma.",
        "Robust sigma = 1.4826 multiplied by median absolute deviation.",
        "Threshold factors tested: 1.00 and 1.25.",
        "Each threshold is tested against both healthy recordings and the faulty recording.",
        "Bandpass filtering, window size, hop size and event grouping follow",
        "the localized band temporal validation experiment.",
        "",
        "SUMMARY",
        "-" * 76,
        summary_df.to_string(index=False),
        "",
        "LIMITATIONS",
        "-" * 76,
        "Only two healthy recordings and one faulty recording are available.",
        "The two baseline tests are not independent external validation.",
        "A threshold trained on one healthy recording may be sensitive to",
        "that recording's operating and acoustic conditions.",
        "The analysis does not establish a specific mechanical fault.",
        "The results are exploratory and should not be treated as a",
        "validated operational alarm threshold.",
    ]

    REPORT_OUTPUT.write_text(
        "\n".join(report),
        encoding="utf-8",
    )

    print("\n" + "=" * 76)
    print("BASELINE TRANSFER SUMMARY")
    print("=" * 76)
    print(
        summary_df[
            [
                "band",
                "baseline_recording",
                "threshold_factor",
                "test_recording",
                "condition",
                "event_count",
                "event_occupancy_percent",
                "windows_above_threshold_percent",
            ]
        ].to_string(index=False)
    )

    print("\nOUTPUT FILES")
    print(SUMMARY_OUTPUT)
    print(THRESHOLD_OUTPUT)
    print(EVENT_OUTPUT)
    print(REPORT_OUTPUT)

    print("\nHEALTHY BASELINE TRANSFER VALIDATION COMPLETED")


if __name__ == "__main__":
    main()
