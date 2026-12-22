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

THRESHOLD_FACTORS = [1.0, 1.25]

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

METRICS = [
    "raw_band_rms",
    "normalized_band_rms",
]

OUTPUT_DIR = (
    ROOT / "results" / "motor_signature"
    / "full_recording_temporal"
    / "gain_normalization_transfer_v1"
)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

SUMMARY_OUTPUT = OUTPUT_DIR / "gain_normalization_transfer_summary.csv"
THRESHOLD_OUTPUT = OUTPUT_DIR / "gain_normalization_transfer_thresholds.csv"
EVENT_OUTPUT = OUTPUT_DIR / "gain_normalization_transfer_events.csv"
PROFILE_OUTPUT = OUTPUT_DIR / "gain_normalization_transfer_profiles.csv"
REPORT_OUTPUT = OUTPUT_DIR / "gain_normalization_transfer_report.txt"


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


def windowed_rms(audio):
    values = []
    times = []

    for start in range(0, len(audio) - WINDOW + 1, HOP):
        segment = audio[start:start + WINDOW]

        values.append(
            float(np.sqrt(np.mean(segment ** 2)))
        )

        times.append(start / RATE)

    return np.asarray(times), np.asarray(values)


def calculate_band_rms(audio, low, high):
    sos = signal.butter(
        4,
        [low, high],
        btype="bandpass",
        fs=RATE,
        output="sos",
    )

    filtered = signal.sosfiltfilt(sos, audio)

    return windowed_rms(filtered)


def calculate_broadband_rms(audio):
    sos = signal.butter(
        4,
        [20, 7500],
        btype="bandpass",
        fs=RATE,
        output="sos",
    )

    filtered = signal.sosfiltfilt(sos, audio)

    return windowed_rms(filtered)


def robust_threshold(values):
    median = float(np.median(values))
    mad = float(np.median(np.abs(values - median)))
    robust_sigma = 1.4826 * mad

    return median + 3.0 * robust_sigma, median, robust_sigma


def detect_events(times, values, threshold):
    active_indices = np.flatnonzero(values > threshold)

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
        end_seconds = float(times[last] + WINDOW / RATE)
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
    print("ACOUSTIQ AI - GAIN NORMALIZATION TRANSFER VALIDATION V1")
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
        }

        print(
            f"  Condition: {recording['condition']}"
            f" | Duration: {len(audio) / RATE:.3f}s"
        )

    profiles = {}

    for recording in RECORDINGS:
        name = recording["file"]
        audio = audio_data[name]["audio"]

        print(f"\nCalculating broadband RMS: {name}")

        broadband_times, broadband_values = calculate_broadband_rms(audio)

        profiles[name] = {
            "broadband_times": broadband_times,
            "broadband_rms": broadband_values,
            "bands": {},
        }

        for band_name, (low, high) in BANDS.items():
            print(f"  Calculating {band_name}")

            times, band_values = calculate_band_rms(
                audio,
                low,
                high,
            )

            if len(times) != len(broadband_times):
                raise ValueError(
                    f"Window mismatch for {name}, {band_name}"
                )

            if not np.allclose(times, broadband_times):
                raise ValueError(
                    f"Timestamp mismatch for {name}, {band_name}"
                )

            normalized_values = (
                band_values / np.maximum(broadband_values, 1e-12)
            )

            profiles[name]["bands"][band_name] = {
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
    event_rows = []
    profile_rows = []

    print("\n" + "=" * 78)
    print("LEAVE-ONE-HEALTHY-RECORDING-OUT BASELINE TRANSFER")
    print("=" * 78)

    for band_name, (low, high) in BANDS.items():

        for metric in METRICS:

            print("\n" + "-" * 78)
            print(f"BAND: {band_name} | METRIC: {metric}")
            print("-" * 78)

            for baseline_name in healthy_names:

                baseline_values = profiles[baseline_name]["bands"][
                    band_name
                ][metric]

                base_threshold, median, robust_sigma = robust_threshold(
                    baseline_values
                )

                for factor in THRESHOLD_FACTORS:

                    threshold = base_threshold * factor

                    threshold_rows.append({
                        "band": band_name,
                        "low_frequency_hz": low,
                        "high_frequency_hz": high,
                        "metric": metric,
                        "baseline_recording": baseline_name,
                        "threshold_factor": factor,
                        "baseline_window_count": len(baseline_values),
                        "baseline_median": median,
                        "baseline_robust_sigma": robust_sigma,
                        "base_threshold": base_threshold,
                        "applied_threshold": threshold,
                    })

                    print(
                        f"\nBaseline: {baseline_name}"
                        f" | Factor: {factor:.2f}"
                        f" | Threshold: {threshold:.10f}"
                    )

                    for recording in RECORDINGS:

                        test_name = recording["file"]
                        condition = recording["condition"]

                        band_profile = profiles[test_name]["bands"][
                            band_name
                        ]

                        times = band_profile["times"]
                        values = band_profile[metric]

                        events = detect_events(
                            times,
                            values,
                            threshold,
                        )

                        duration = audio_data[test_name]["duration"]

                        total_event_duration = sum(
                            event["duration_seconds"]
                            for event in events
                        )

                        occupancy = (
                            total_event_duration / duration * 100
                            if duration > 0 else 0
                        )

                        above_count = int(
                            np.sum(values > threshold)
                        )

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
                            "metric": metric,
                            "baseline_recording": baseline_name,
                            "threshold_factor": factor,
                            "test_recording": test_name,
                            "condition": condition,
                            "threshold": threshold,
                            "event_count": len(events),
                            "total_event_duration_seconds": (
                                total_event_duration
                            ),
                            "event_occupancy_percent": occupancy,
                            "windows_above_threshold": above_count,
                            "windows_above_threshold_percent": (
                                above_percent
                            ),
                            "longest_event_seconds": longest_event,
                            "maximum_window_value": float(np.max(values)),
                            "median_window_value": float(np.median(values)),
                        })

                        for number, event in enumerate(events, start=1):
                            event_rows.append({
                                "band": band_name,
                                "metric": metric,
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

    for recording in RECORDINGS:
        name = recording["file"]
        condition = recording["condition"]

        for band_name in BANDS:
            band_profile = profiles[name]["bands"][band_name]

            for metric in METRICS:
                values = band_profile[metric]
                times = band_profile["times"]

                for time_value, metric_value in zip(times, values):
                    profile_rows.append({
                        "recording": name,
                        "condition": condition,
                        "band": band_name,
                        "metric": metric,
                        "time_seconds": float(time_value),
                        "value": float(metric_value),
                    })

    summary_df = pd.DataFrame(summary_rows)
    threshold_df = pd.DataFrame(threshold_rows)
    event_df = pd.DataFrame(event_rows)
    profile_df = pd.DataFrame(profile_rows)

    summary_df.to_csv(SUMMARY_OUTPUT, index=False)
    threshold_df.to_csv(THRESHOLD_OUTPUT, index=False)
    event_df.to_csv(EVENT_OUTPUT, index=False)
    profile_df.to_csv(PROFILE_OUTPUT, index=False)

    report = [
        "ACOUSTIQ AI - GAIN NORMALIZATION TRANSFER VALIDATION V1",
        "=" * 78,
        "",
        "METHOD",
        "-" * 78,
        "Original recordings decoded to mono at 16 kHz.",
        "Candidate bands: 1000-1250 Hz and 1000-1500 Hz.",
        "Broadband reference: 20-7500 Hz.",
        "Fourth-order Butterworth bandpass filters were used.",
        "Window size: 100 ms.",
        "Hop size: 25 ms.",
        "Raw metric: candidate band RMS.",
        "Normalized metric: candidate band RMS / broadband RMS.",
        "Threshold: baseline median + 3 robust sigma.",
        "Robust sigma: 1.4826 multiplied by median absolute deviation.",
        "Each healthy recording independently supplies a baseline.",
        "Threshold factors tested: 1.00 and 1.25.",
        "Each threshold is tested against both healthy recordings and the faulty recording.",
        "Event gaps up to 100 ms were bridged.",
        "Events shorter than 100 ms were discarded.",
        "",
        "SUMMARY",
        "-" * 78,
        summary_df.to_string(index=False),
        "",
        "LIMITATIONS",
        "-" * 78,
        "Only two healthy recordings and one faulty recording are available.",
        "The two healthy recordings may differ in microphone gain, acoustic",
        "conditions, motor sound characteristics or other recording factors.",
        "Broadband normalization may reduce overall level differences but",
        "cannot guarantee removal of automatic gain control effects.",
        "The normalized ratio is not a calibrated physical measurement.",
        "The analysis does not establish a specific mechanical fault.",
        "Results are exploratory and are not validated alarm thresholds.",
    ]

    REPORT_OUTPUT.write_text(
        "\n".join(report),
        encoding="utf-8",
    )

    print("\n" + "=" * 78)
    print("TRANSFER VALIDATION SUMMARY")
    print("=" * 78)

    display_columns = [
        "band",
        "metric",
        "baseline_recording",
        "threshold_factor",
        "test_recording",
        "condition",
        "event_count",
        "event_occupancy_percent",
        "windows_above_threshold_percent",
    ]

    print(
        summary_df[display_columns].to_string(index=False)
    )

    print("\nOUTPUT FILES")
    print(SUMMARY_OUTPUT)
    print(THRESHOLD_OUTPUT)
    print(EVENT_OUTPUT)
    print(PROFILE_OUTPUT)
    print(REPORT_OUTPUT)

    print("\nGAIN NORMALIZATION TRANSFER VALIDATION COMPLETED")


if __name__ == "__main__":
    main()
