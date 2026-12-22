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

FAULTY_AUDIO = (
    ROOT / "data" / "field_recordings" / "faulty"
    / "faulty_30kw_drive_bearing.m4a"
)

EVENT_FILE = (
    ROOT / "results" / "motor_signature"
    / "full_recording_temporal" / "threshold_persistence"
    / "motor_threshold_persistence_events.csv"
)

OUTPUT_DIR = (
    ROOT / "results" / "motor_signature"
    / "full_recording_temporal" / "spectral_consistency"
)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

DETAIL_OUTPUT = OUTPUT_DIR / "motor_event_spectral_details.csv"
SUMMARY_OUTPUT = OUTPUT_DIR / "motor_event_spectral_summary.csv"
REPORT_OUTPUT = OUTPUT_DIR / "motor_event_spectral_report.txt"

TARGET_FACTOR = 1.25
TARGET_BAND = "upper_1000_2500"

LOW_FREQ = 20
UPPER_LOW = 1000
UPPER_HIGH = 2500
HIGH_LOW = 2500
HIGH_HIGH = 7500
ANALYSIS_HIGH = 7500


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


def get_segment(audio, start, end):
    first = max(0, int(round(start * RATE)))
    last = min(len(audio), int(round(end * RATE)))

    if last <= first:
        return np.array([], dtype=np.float32)

    return audio[first:last]


def spectral_features(audio, start, end):
    segment = get_segment(audio, start, end)

    if len(segment) < int(0.080 * RATE):
        return None

    frequencies, power = signal.welch(
        segment,
        fs=RATE,
        window="hann",
        nperseg=min(len(segment), 4096),
        noverlap=None,
        nfft=8192,
        detrend="constant",
        scaling="density",
    )

    valid = (
        (frequencies >= LOW_FREQ)
        & (frequencies <= ANALYSIS_HIGH)
    )

    upper = (
        (frequencies >= UPPER_LOW)
        & (frequencies < UPPER_HIGH)
    )

    high = (
        (frequencies >= HIGH_LOW)
        & (frequencies <= HIGH_HIGH)
    )

    valid_f = frequencies[valid]
    valid_p = power[valid]

    upper_f = frequencies[upper]
    upper_p = power[upper]

    high_p = power[high]

    if len(upper_p) == 0 or np.sum(valid_p) <= 0:
        return None

    upper_energy = float(np.sum(upper_p))
    high_energy = float(np.sum(high_p))
    total_energy = float(np.sum(valid_p))

    peak_index = int(np.argmax(upper_p))
    dominant_frequency = float(upper_f[peak_index])

    centroid = float(
        np.sum(upper_f * upper_p) / (upper_energy + 1e-20)
    )

    peak_indices, _ = signal.find_peaks(upper_p)

    if len(peak_indices):
        strongest = peak_indices[
            np.argsort(upper_p[peak_indices])[-3:][::-1]
        ]
    else:
        strongest = np.array([peak_index])

    top_peaks = [
        float(upper_f[index]) for index in strongest
    ]

    while len(top_peaks) < 3:
        top_peaks.append(None)

    return {
        "start_seconds": start,
        "end_seconds": end,
        "duration_seconds": len(segment) / RATE,
        "rms": float(np.sqrt(np.mean(segment ** 2))),
        "dominant_upper_frequency_hz": dominant_frequency,
        "upper_spectral_centroid_hz": centroid,
        "upper_energy_share_percent": (
            upper_energy / total_energy * 100
        ),
        "high_energy_share_percent": (
            high_energy / total_energy * 100
        ),
        "upper_peak_1_hz": top_peaks[0],
        "upper_peak_2_hz": top_peaks[1],
        "upper_peak_3_hz": top_peaks[2],
    }


def overlaps_event(start, end, events):
    for event in events:
        event_start = float(event["start_seconds"])
        event_end = float(event["end_seconds"])

        if start < event_end and end > event_start:
            return True

    return False


def main():
    print("=" * 70)
    print("ACOUSTIQ AI - MOTOR EVENT SPECTRAL CONSISTENCY V1")
    print("=" * 70)

    if not FAULTY_AUDIO.exists():
        raise FileNotFoundError(FAULTY_AUDIO)

    if not EVENT_FILE.exists():
        raise FileNotFoundError(EVENT_FILE)

    events_df = pd.read_csv(EVENT_FILE)

    events_df["condition"] = events_df["condition"].astype(str)

    selected = events_df[
        (events_df["condition"].str.lower() == "faulty")
        & (events_df["band"] == TARGET_BAND)
        & np.isclose(
            events_df["threshold_factor"],
            TARGET_FACTOR,
        )
    ].copy()

    selected = selected.sort_values(
        "start_seconds"
    ).reset_index(drop=True)

    if selected.empty:
        raise ValueError(
            "No faulty upper-band events found at threshold factor 1.25."
        )

    print(f"\nSelected events: {len(selected)}")
    print(f"Threshold factor: {TARGET_FACTOR:.2f}x")
    print(f"Band: {TARGET_BAND}")

    print("\nDecoding original faulty recording...")
    audio = decode(FAULTY_AUDIO)

    recording_duration = len(audio) / RATE
    print(f"Recording duration: {recording_duration:.3f}s")

    event_records = selected.to_dict("records")
    detail_rows = []

    for number, event in enumerate(event_records, start=1):
        start = float(event["start_seconds"])
        end = float(event["end_seconds"])
        duration = end - start

        print(
            f"Analysing event {number}/{len(event_records)}: "
            f"{start:.3f}s - {end:.3f}s"
        )

        event_features = spectral_features(
            audio, start, end
        )

        if event_features is None:
            print("  Skipped: insufficient audio samples.")
            continue

        previous_start = start - duration
        previous_end = start

        next_start = end
        next_end = end + duration

        controls = [
            ("before", previous_start, previous_end),
            ("after", next_start, next_end),
        ]

        for control_name, control_start, control_end in controls:
            row = {
                "event_number": number,
                "threshold_factor": TARGET_FACTOR,
                "region": control_name,
                "event_start_seconds": start,
                "event_end_seconds": end,
                "event_duration_seconds": duration,
                "control_overlaps_detected_event": False,
            }

            if (
                control_start < 0
                or control_end > recording_duration
            ):
                row["region_available"] = False
                detail_rows.append(row)
                continue

            row["region_available"] = True

            row["control_overlaps_detected_event"] = overlaps_event(
                control_start,
                control_end,
                event_records,
            )

            features = spectral_features(
                audio,
                control_start,
                control_end,
            )

            if features is None:
                row["region_available"] = False
                detail_rows.append(row)
                continue

            row.update(features)
            detail_rows.append(row)

        event_row = {
            "event_number": number,
            "threshold_factor": TARGET_FACTOR,
            "region": "event",
            "event_start_seconds": start,
            "event_end_seconds": end,
            "event_duration_seconds": duration,
            "region_available": True,
            "control_overlaps_detected_event": True,
        }

        event_row.update(event_features)
        detail_rows.append(event_row)

    detail_df = pd.DataFrame(detail_rows)
    detail_df.to_csv(DETAIL_OUTPUT, index=False)

    available = detail_df[
        detail_df["region_available"] == True
    ].copy()

    summary_rows = []

    metrics = [
        "dominant_upper_frequency_hz",
        "upper_spectral_centroid_hz",
        "upper_energy_share_percent",
        "high_energy_share_percent",
        "rms",
    ]

    for region in ["event", "before", "after"]:
        subset = available[
            available["region"] == region
        ]

        for metric in metrics:
            values = pd.to_numeric(
                subset[metric],
                errors="coerce",
            ).dropna()

            summary_rows.append({
                "region": region,
                "metric": metric,
                "sample_count": len(values),
                "median": (
                    float(values.median())
                    if len(values) else None
                ),
                "mean": (
                    float(values.mean())
                    if len(values) else None
                ),
                "minimum": (
                    float(values.min())
                    if len(values) else None
                ),
                "maximum": (
                    float(values.max())
                    if len(values) else None
                ),
            })

    summary_df = pd.DataFrame(summary_rows)
    summary_df.to_csv(SUMMARY_OUTPUT, index=False)

    event_spectra = available[
        available["region"] == "event"
    ].copy()

    frequencies = pd.to_numeric(
        event_spectra["dominant_upper_frequency_hz"],
        errors="coerce",
    ).dropna()

    report = [
        "ACOUSTIQ AI - MOTOR EVENT SPECTRAL CONSISTENCY V1",
        "=" * 70,
        "",
        "METHOD",
        "-" * 70,
        "Original faulty M4A decoded to mono at 16 kHz.",
        "The nine 1.25x upper-band events were taken from the existing event CSV.",
        "Welch power spectral density was calculated from original waveform segments.",
        "Each event was compared with equal-duration audio before and after it.",
        "Frequency resolution is limited by the short event durations.",
        "Control regions may overlap another detected event; this is flagged in the CSV.",
        "",
        "EVENT DOMINANT FREQUENCY RESULTS",
        "-" * 70,
    ]

    for _, row in event_spectra.iterrows():
        report.append(
            f"Event {int(row['event_number'])}: "
            f"{row['event_start_seconds']:.3f}-"
            f"{row['event_end_seconds']:.3f}s | "
            f"dominant={row['dominant_upper_frequency_hz']:.1f}Hz | "
            f"centroid={row['upper_spectral_centroid_hz']:.1f}Hz | "
            f"upper share={row['upper_energy_share_percent']:.2f}% | "
            f"high share={row['high_energy_share_percent']:.2f}%"
        )

    report.extend([
        "",
        "EVENT DOMINANT FREQUENCY DISTRIBUTION",
        "-" * 70,
        f"Valid event spectra: {len(frequencies)}",
    ])

    if len(frequencies):
        report.extend([
            f"Median: {frequencies.median():.2f} Hz",
            f"Mean: {frequencies.mean():.2f} Hz",
            f"Minimum: {frequencies.min():.2f} Hz",
            f"Maximum: {frequencies.max():.2f} Hz",
            f"Standard deviation: {frequencies.std():.2f} Hz",
        ])

    report.extend([
        "",
        "REGION COMPARISON",
        "-" * 70,
        summary_df.to_string(index=False),
        "",
        "LIMITATIONS",
        "-" * 70,
        "Only one faulty recording and two healthy recordings are available.",
        "This experiment analyses spectral consistency within the faulty recording.",
        "It does not establish that a spectral peak is caused by a bearing defect.",
        "Short event windows limit frequency resolution.",
        "Welch spectral peaks are descriptive and are not bearing fault frequencies.",
        "Further validation requires additional independently recorded motors.",
    ])

    REPORT_OUTPUT.write_text(
        "\n".join(report),
        encoding="utf-8",
    )

    print("\nEVENT SPECTRAL RESULTS")

    if not event_spectra.empty:
        print(
            event_spectra[
                [
                    "event_number",
                    "event_start_seconds",
                    "event_end_seconds",
                    "dominant_upper_frequency_hz",
                    "upper_spectral_centroid_hz",
                    "upper_energy_share_percent",
                    "high_energy_share_percent",
                ]
            ].to_string(index=False)
        )

    print("\nREGION SUMMARY")
    print(summary_df.to_string(index=False))

    print("\nOUTPUT FILES")
    print(DETAIL_OUTPUT)
    print(SUMMARY_OUTPUT)
    print(REPORT_OUTPUT)

    print("\nANALYSIS COMPLETED")


if __name__ == "__main__":
    main()
