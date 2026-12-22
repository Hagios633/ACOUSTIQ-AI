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

V2_DETAILS = (
    ROOT / "results" / "motor_signature"
    / "full_recording_temporal" / "spectral_consistency_v2"
    / "motor_spectral_v2_details.csv"
)

OUTPUT_DIR = (
    ROOT / "results" / "motor_signature"
    / "full_recording_temporal" / "spectral_localization_v1"
)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

DETAIL_OUTPUT = OUTPUT_DIR / "motor_subband_localization_details.csv"
PAIRED_OUTPUT = OUTPUT_DIR / "motor_subband_localization_pairs.csv"
SUMMARY_OUTPUT = OUTPUT_DIR / "motor_subband_localization_summary.csv"
REPORT_OUTPUT = OUTPUT_DIR / "motor_subband_localization_report.txt"

LOW_FREQ = 20
HIGH_FREQ = 7500

SUBBANDS = [
    (1000, 1250),
    (1250, 1500),
    (1500, 1750),
    (1750, 2000),
    (2000, 2250),
    (2250, 2500),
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


def calculate_subband_shares(audio, start, end):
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

    total_mask = (
        (frequencies >= LOW_FREQ)
        & (frequencies <= HIGH_FREQ)
    )

    total_energy = float(
        np.trapezoid(
            power[total_mask],
            frequencies[total_mask],
        )
    )

    if total_energy <= 0:
        return None

    result = {
        "duration_seconds": len(segment) / RATE,
        "rms": float(np.sqrt(np.mean(segment ** 2))),
    }

    for low, high in SUBBANDS:
        mask = (
            (frequencies >= low)
            & (frequencies < high)
        )

        if np.sum(mask) < 2:
            return None

        band_energy = float(
            np.trapezoid(
                power[mask],
                frequencies[mask],
            )
        )

        band_name = f"{low}_{high}_hz"

        result[f"{band_name}_energy_share_percent"] = (
            band_energy / total_energy * 100
        )

    return result


def main():
    print("=" * 72)
    print("ACOUSTIQ AI - MOTOR SPECTRAL LOCALIZATION V1")
    print("FIXED 250 Hz SUB-BAND COMPARISON")
    print("=" * 72)

    if not AUDIO_FILE.exists():
        raise FileNotFoundError(AUDIO_FILE)

    if not V2_DETAILS.exists():
        raise FileNotFoundError(V2_DETAILS)

    v2_df = pd.read_csv(V2_DETAILS)

    required = {
        "event_number",
        "region",
        "start_seconds",
        "end_seconds",
        "control_status",
    }

    missing = required - set(v2_df.columns)

    if missing:
        raise ValueError(
            f"V2 details file is missing columns: {sorted(missing)}"
        )

    print("\nDecoding original faulty recording...")
    audio = decode(AUDIO_FILE)

    print(f"Recording duration: {len(audio) / RATE:.3f}s")

    event_rows = v2_df[
        (v2_df["region"] == "event")
        & (v2_df["control_status"] == "event")
    ].copy()

    clean_controls = v2_df[
        v2_df["control_status"] == "clean_control"
    ].copy()

    if event_rows.empty:
        raise ValueError("No valid event rows found in V2 details.")

    if clean_controls.empty:
        raise ValueError("No clean controls found in V2 details.")

    detail_rows = []
    paired_rows = []

    subband_metrics = [
        f"{low}_{high}_hz_energy_share_percent"
        for low, high in SUBBANDS
    ]

    for _, event in event_rows.iterrows():
        number = int(event["event_number"])
        start = float(event["start_seconds"])
        end = float(event["end_seconds"])

        print(
            f"\nEvent {number}: {start:.3f}s - {end:.3f}s"
        )

        event_features = calculate_subband_shares(
            audio, start, end
        )

        if event_features is None:
            print("  Skipped: insufficient event samples.")
            continue

        event_detail = {
            "event_number": number,
            "region": "event",
            "start_seconds": start,
            "end_seconds": end,
            "control_status": "event",
        }
        event_detail.update(event_features)
        detail_rows.append(event_detail)

        event_controls = clean_controls[
            clean_controls["event_number"] == number
        ]

        for _, control in event_controls.iterrows():
            control_region = str(control["region"])
            control_start = float(control["start_seconds"])
            control_end = float(control["end_seconds"])

            control_features = calculate_subband_shares(
                audio,
                control_start,
                control_end,
            )

            if control_features is None:
                print(
                    f"  {control_region}: skipped, insufficient samples."
                )
                continue

            control_detail = {
                "event_number": number,
                "region": control_region,
                "start_seconds": control_start,
                "end_seconds": control_end,
                "control_status": "clean_control",
            }
            control_detail.update(control_features)
            detail_rows.append(control_detail)

            for metric in subband_metrics:
                event_value = float(event_features[metric])
                control_value = float(control_features[metric])

                delta = event_value - control_value

                percent_delta = (
                    delta / abs(control_value) * 100
                    if abs(control_value) > 1e-12
                    else None
                )

                paired_rows.append({
                    "event_number": number,
                    "control_region": control_region,
                    "event_start_seconds": start,
                    "event_end_seconds": end,
                    "metric": metric,
                    "event_value": event_value,
                    "control_value": control_value,
                    "absolute_delta_percentage_points": delta,
                    "percent_delta": percent_delta,
                })

            print(
                f"  {control_region}: clean control analysed."
            )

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
                group["absolute_delta_percentage_points"],
                errors="coerce",
            ).dropna()

            percentages = pd.to_numeric(
                group["percent_delta"],
                errors="coerce",
            ).dropna()

            summary_rows.append({
                "control_region": region,
                "subband": metric,
                "valid_pairs": len(deltas),
                "median_event_minus_control_pp": (
                    float(deltas.median()) if len(deltas) else None
                ),
                "mean_event_minus_control_pp": (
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

    report = [
        "ACOUSTIQ AI - MOTOR SPECTRAL LOCALIZATION V1",
        "=" * 72,
        "",
        "METHOD",
        "-" * 72,
        "Original faulty recording decoded to mono at 16 kHz.",
        "The V2 event and clean-control selections were reused.",
        "The 1-2.5 kHz band was divided into six fixed 250 Hz sub-bands.",
        "Each sub-band's energy was expressed as a percentage of total",
        "20-7500 Hz spectral energy.",
        "Each event was compared only with its V2-approved clean controls.",
        "Delta is event share minus control share, in percentage points.",
        "",
        "DATA COUNTS",
        "-" * 72,
        f"Events available: {len(event_rows)}",
        f"Clean controls available: {len(clean_controls)}",
        f"Valid paired sub-band comparisons: {len(paired_df)}",
        "",
        "SUB-BAND COMPARISON",
        "-" * 72,
        summary_df.to_string(index=False)
        if not summary_df.empty
        else "No valid comparisons.",
        "",
        "LIMITATIONS",
        "-" * 72,
        "Short event durations limit true frequency resolution.",
        "The 250 Hz bands are broad descriptive regions, not fault frequencies.",
        "Only one faulty recording and two healthy recordings are available.",
        "The analysis does not establish a specific mechanical fault.",
    ]

    REPORT_OUTPUT.write_text(
        "\n".join(report),
        encoding="utf-8",
    )

    print("\n" + "=" * 72)
    print("SUB-BAND COMPARISON SUMMARY")
    print("=" * 72)

    if summary_df.empty:
        print("No valid comparisons.")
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
