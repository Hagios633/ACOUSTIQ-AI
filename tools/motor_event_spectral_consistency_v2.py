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

AUDIO_FILE = (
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
    / "full_recording_temporal" / "spectral_consistency_v2"
)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

DETAIL_OUTPUT = OUTPUT_DIR / "motor_spectral_v2_details.csv"
PAIRED_OUTPUT = OUTPUT_DIR / "motor_spectral_v2_paired_comparison.csv"
SUMMARY_OUTPUT = OUTPUT_DIR / "motor_spectral_v2_summary.csv"
REPORT_OUTPUT = OUTPUT_DIR / "motor_spectral_v2_report.txt"

TARGET_FACTOR = 1.25
TARGET_BAND = "upper_1000_2500"

LOW_FREQ = 20
UPPER_LOW = 1000
UPPER_HIGH = 2500
HIGH_LOW = 2500
HIGH_HIGH = 7500
ANALYSIS_HIGH = 7500

METRICS = [
    "dominant_upper_frequency_hz",
    "upper_spectral_centroid_hz",
    "upper_energy_share_percent",
    "high_energy_share_percent",
    "rms",
]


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

    nperseg = min(len(segment), 4096)

    frequencies, power = signal.welch(
        segment,
        fs=RATE,
        window="hann",
        nperseg=nperseg,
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

    return {
        "duration_seconds": len(segment) / RATE,
        "nperseg_samples": nperseg,
        "nominal_frequency_resolution_hz": RATE / nperseg,
        "rms": float(np.sqrt(np.mean(segment ** 2))),
        "dominant_upper_frequency_hz": dominant_frequency,
        "upper_spectral_centroid_hz": centroid,
        "upper_energy_share_percent": (
            upper_energy / total_energy * 100
        ),
        "high_energy_share_percent": (
            high_energy / total_energy * 100
        ),
    }


def overlaps_event(start, end, events):
    for event in events:
        event_start = float(event["start_seconds"])
        event_end = float(event["end_seconds"])

        if start < event_end and end > event_start:
            return True

    return False


def main():
    print("=" * 72)
    print("ACOUSTIQ AI - MOTOR EVENT SPECTRAL CONSISTENCY V2")
    print("CLEAN CONTROL COMPARISON")
    print("=" * 72)

    if not AUDIO_FILE.exists():
        raise FileNotFoundError(AUDIO_FILE)

    if not EVENT_FILE.exists():
        raise FileNotFoundError(EVENT_FILE)

    events_df = pd.read_csv(EVENT_FILE)

    required_columns = {
        "condition",
        "band",
        "threshold_factor",
        "start_seconds",
        "end_seconds",
    }

    missing = required_columns - set(events_df.columns)

    if missing:
        raise ValueError(
            f"Event CSV is missing required columns: {sorted(missing)}"
        )

    selected = events_df[
        (events_df["condition"].astype(str).str.lower() == "faulty")
        & (events_df["band"] == TARGET_BAND)
        & np.isclose(
            pd.to_numeric(
                events_df["threshold_factor"],
                errors="coerce",
            ),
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

    event_records = selected.to_dict("records")

    print(f"\nSelected events: {len(event_records)}")
    print(f"Threshold factor: {TARGET_FACTOR:.2f}x")
    print(f"Band: {TARGET_BAND}")

    print("\nDecoding original faulty recording...")
    audio = decode(AUDIO_FILE)

    recording_duration = len(audio) / RATE
    print(f"Recording duration: {recording_duration:.3f}s")

    detail_rows = []
    paired_rows = []

    clean_control_count = 0
    rejected_overlap_count = 0
    unavailable_count = 0

    for number, event in enumerate(event_records, start=1):
        start = float(event["start_seconds"])
        end = float(event["end_seconds"])
        duration = end - start

        print(
            f"\nEvent {number}/{len(event_records)}: "
            f"{start:.3f}s - {end:.3f}s"
        )

        event_features = spectral_features(audio, start, end)

        if event_features is None:
            print("  Event skipped: insufficient samples.")
            continue

        event_row = {
            "event_number": number,
            "region": "event",
            "start_seconds": start,
            "end_seconds": end,
            "control_status": "event",
        }
        event_row.update(event_features)
        detail_rows.append(event_row)

        controls = [
            ("before", start - duration, start),
            ("after", end, end + duration),
        ]

        for control_name, control_start, control_end in controls:
            row = {
                "event_number": number,
                "region": control_name,
                "start_seconds": control_start,
                "end_seconds": control_end,
                "control_status": "",
                "overlaps_detected_event": False,
            }

            if (
                control_start < 0
                or control_end > recording_duration
            ):
                row["control_status"] = "outside_recording"
                unavailable_count += 1
                detail_rows.append(row)

                print(f"  {control_name}: rejected (outside recording)")
                continue

            overlap = overlaps_event(
                control_start,
                control_end,
                event_records,
            )

            row["overlaps_detected_event"] = overlap

            if overlap:
                row["control_status"] = "overlaps_detected_event"
                rejected_overlap_count += 1
                detail_rows.append(row)

                print(f"  {control_name}: rejected (overlaps another event)")
                continue

            control_features = spectral_features(
                audio,
                control_start,
                control_end,
            )

            if control_features is None:
                row["control_status"] = "insufficient_samples"
                unavailable_count += 1
                detail_rows.append(row)

                print(f"  {control_name}: rejected (insufficient samples)")
                continue

            row["control_status"] = "clean_control"
            row.update(control_features)
            detail_rows.append(row)

            clean_control_count += 1

            print(f"  {control_name}: accepted as clean control")

            for metric in METRICS:
                event_value = float(event_features[metric])
                control_value = float(control_features[metric])

                absolute_delta = event_value - control_value

                if abs(control_value) > 1e-12:
                    percent_delta = (
                        absolute_delta / abs(control_value) * 100
                    )
                else:
                    percent_delta = None

                paired_rows.append({
                    "event_number": number,
                    "control_region": control_name,
                    "event_start_seconds": start,
                    "event_end_seconds": end,
                    "metric": metric,
                    "event_value": event_value,
                    "control_value": control_value,
                    "absolute_delta": absolute_delta,
                    "percent_delta": percent_delta,
                })

    detail_df = pd.DataFrame(detail_rows)
    detail_df.to_csv(DETAIL_OUTPUT, index=False)

    paired_df = pd.DataFrame(paired_rows)
    paired_df.to_csv(PAIRED_OUTPUT, index=False)

    summary_rows = []

    if not paired_df.empty:
        for (region, metric), group in paired_df.groupby(
            ["control_region", "metric"]
        ):
            deltas = pd.to_numeric(
                group["absolute_delta"],
                errors="coerce",
            ).dropna()

            percentages = pd.to_numeric(
                group["percent_delta"],
                errors="coerce",
            ).dropna()

            summary_rows.append({
                "control_region": region,
                "metric": metric,
                "valid_pairs": len(deltas),
                "median_event_minus_control": (
                    float(deltas.median()) if len(deltas) else None
                ),
                "mean_event_minus_control": (
                    float(deltas.mean()) if len(deltas) else None
                ),
                "median_percent_change": (
                    float(percentages.median())
                    if len(percentages) else None
                ),
                "positive_delta_count": int((deltas > 0).sum()),
                "negative_delta_count": int((deltas < 0).sum()),
                "zero_delta_count": int((deltas == 0).sum()),
            })

    summary_df = pd.DataFrame(summary_rows)
    summary_df.to_csv(SUMMARY_OUTPUT, index=False)

    event_spectra = detail_df[
        (detail_df["region"] == "event")
        & (detail_df["control_status"] == "event")
    ].copy()

    dominant = pd.to_numeric(
        event_spectra["dominant_upper_frequency_hz"],
        errors="coerce",
    ).dropna()

    report = [
        "ACOUSTIQ AI - MOTOR EVENT SPECTRAL CONSISTENCY V2",
        "=" * 72,
        "",
        "METHOD",
        "-" * 72,
        "Original faulty M4A decoded to mono at 16 kHz.",
        "The existing 1.25x threshold event list was used unchanged.",
        "Each event was compared with equal-duration audio before and after it.",
        "Control windows overlapping any selected detected event were rejected.",
        "Paired differences were calculated only for accepted clean controls.",
        "Positive delta means the event metric is higher than its control.",
        "",
        "DATA COUNTS",
        "-" * 72,
        f"Selected events: {len(event_records)}",
        f"Events with valid spectral measurements: {len(event_spectra)}",
        f"Accepted clean control windows: {clean_control_count}",
        f"Rejected overlapping controls: {rejected_overlap_count}",
        f"Unavailable or insufficient controls: {unavailable_count}",
        f"Valid paired metric comparisons: {len(paired_df)}",
        "",
        "EVENT DOMINANT FREQUENCIES",
        "-" * 72,
    ]

    for _, row in event_spectra.iterrows():
        report.append(
            f"Event {int(row['event_number'])}: "
            f"{row['start_seconds']:.3f}-{row['end_seconds']:.3f}s | "
            f"dominant={row['dominant_upper_frequency_hz']:.2f}Hz | "
            f"centroid={row['upper_spectral_centroid_hz']:.2f}Hz | "
            f"upper share={row['upper_energy_share_percent']:.2f}%"
        )

    if len(dominant):
        report.extend([
            "",
            f"Median dominant frequency: {dominant.median():.2f} Hz",
            f"Minimum dominant frequency: {dominant.min():.2f} Hz",
            f"Maximum dominant frequency: {dominant.max():.2f} Hz",
        ])

    report.extend([
        "",
        "CLEAN PAIRED COMPARISON SUMMARY",
        "-" * 72,
        summary_df.to_string(index=False)
        if not summary_df.empty
        else "No valid clean control comparisons were available.",
        "",
        "INTERPRETATION NOTES",
        "-" * 72,
        "A positive event-minus-control delta indicates a higher event value.",
        "A negative delta indicates a lower event value.",
        "Before and after comparisons are kept separate.",
        "The same event can contribute one valid pair on each side.",
        "Short segments limit true spectral frequency resolution.",
        "Zero-padding to 8192 points interpolates the spectrum but does not",
        "create additional physical frequency resolution.",
        "",
        "LIMITATIONS",
        "-" * 72,
        "Only one faulty recording and two healthy recordings are available.",
        "This is an exploratory within-recording comparison.",
        "The selected events are not independent motor recordings.",
        "Recurring spectral peaks are not confirmed bearing defect frequencies.",
        "No bearing geometry or verified rotational speed is available.",
        "This analysis does not establish a bearing-fault diagnosis.",
    ])

    REPORT_OUTPUT.write_text(
        "\n".join(report),
        encoding="utf-8",
    )

    print("\n" + "=" * 72)
    print("CLEAN CONTROL COUNTS")
    print("=" * 72)
    print(f"Accepted clean controls: {clean_control_count}")
    print(f"Rejected overlapping controls: {rejected_overlap_count}")
    print(f"Unavailable controls: {unavailable_count}")
    print(f"Valid paired comparisons: {len(paired_df)}")

    print("\nPAIRED COMPARISON SUMMARY")
    if summary_df.empty:
        print("No valid paired comparisons.")
    else:
        print(summary_df.to_string(index=False))

    print("\nOUTPUT FILES")
    print(DETAIL_OUTPUT)
    print(PAIRED_OUTPUT)
    print(SUMMARY_OUTPUT)
    print(REPORT_OUTPUT)

    print("\nANALYSIS COMPLETED")


if __name__ == "__main__":
    main()
