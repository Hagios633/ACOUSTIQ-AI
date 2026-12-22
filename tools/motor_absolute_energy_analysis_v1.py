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
    / "full_recording_temporal" / "absolute_energy_v1"
)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

DETAIL_OUTPUT = OUTPUT_DIR / "motor_absolute_energy_details.csv"
PAIRED_OUTPUT = OUTPUT_DIR / "motor_absolute_energy_pairs.csv"
SUMMARY_OUTPUT = OUTPUT_DIR / "motor_absolute_energy_summary.csv"
REPORT_OUTPUT = OUTPUT_DIR / "motor_absolute_energy_report.txt"

BANDS = {
    "1000_1250_hz": (1000, 1250),
    "1250_1500_hz": (1250, 1500),
    "1000_1500_hz": (1000, 1500),
}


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


def integrate_power(frequencies, power, low, high):
    mask = (
        (frequencies >= low)
        & (frequencies < high)
    )

    if np.sum(mask) < 2:
        return None

    return float(
        np.trapezoid(
            power[mask],
            frequencies[mask],
        )
    )


def calculate_features(audio, start, end):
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

    total_power = integrate_power(
        frequencies, power, 20, 7500
    )

    if total_power is None or total_power <= 0:
        return None

    result = {
        "duration_seconds": len(segment) / RATE,
        "waveform_rms": float(
            np.sqrt(np.mean(segment ** 2))
        ),
        "total_20_7500hz_power": total_power,
        "total_20_7500hz_rms": float(np.sqrt(total_power)),
    }

    for name, (low, high) in BANDS.items():
        band_power = integrate_power(
            frequencies, power, low, high
        )

        if band_power is None:
            return None

        result[f"{name}_power"] = band_power
        result[f"{name}_rms"] = float(
            np.sqrt(max(band_power, 0))
        )
        result[f"{name}_share_percent"] = (
            band_power / total_power * 100
        )

    return result


def main():
    print("=" * 72)
    print("ACOUSTIQ AI - MOTOR ABSOLUTE ENERGY ANALYSIS V1")
    print("ABSOLUTE BAND POWER VS RELATIVE ENERGY SHARE")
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

    events = v2_df[
        (v2_df["region"] == "event")
        & (v2_df["control_status"] == "event")
    ].copy()

    controls = v2_df[
        v2_df["control_status"] == "clean_control"
    ].copy()

    if events.empty or controls.empty:
        raise ValueError("Events or clean controls are missing.")

    print("\nDecoding original faulty recording...")
    audio = decode(AUDIO_FILE)
    print(f"Recording duration: {len(audio) / RATE:.3f}s")
    print(f"Events available: {len(events)}")
    print(f"Clean controls available: {len(controls)}")

    detail_rows = []
    paired_rows = []

    metric_names = [
        "1000_1250_hz",
        "1250_1500_hz",
        "1000_1500_hz",
    ]

    for _, event in events.iterrows():
        number = int(event["event_number"])
        event_start = float(event["start_seconds"])
        event_end = float(event["end_seconds"])

        event_features = calculate_features(
            audio, event_start, event_end
        )

        if event_features is None:
            print(f"Event {number}: skipped, insufficient samples.")
            continue

        event_row = {
            "event_number": number,
            "region": "event",
            "start_seconds": event_start,
            "end_seconds": event_end,
            "control_status": "event",
        }
        event_row.update(event_features)
        detail_rows.append(event_row)

        event_controls = controls[
            controls["event_number"] == number
        ]

        print(
            f"\nEvent {number}: "
            f"{event_start:.3f}s - {event_end:.3f}s"
        )

        for _, control in event_controls.iterrows():
            region = str(control["region"])
            control_start = float(control["start_seconds"])
            control_end = float(control["end_seconds"])

            control_features = calculate_features(
                audio, control_start, control_end
            )

            if control_features is None:
                print(f"  {region}: skipped.")
                continue

            control_row = {
                "event_number": number,
                "region": region,
                "start_seconds": control_start,
                "end_seconds": control_end,
                "control_status": "clean_control",
            }
            control_row.update(control_features)
            detail_rows.append(control_row)

            for metric in metric_names:
                power_key = f"{metric}_power"
                rms_key = f"{metric}_rms"
                share_key = f"{metric}_share_percent"

                event_power = event_features[power_key]
                control_power = control_features[power_key]

                event_rms = event_features[rms_key]
                control_rms = control_features[rms_key]

                event_share = event_features[share_key]
                control_share = control_features[share_key]

                power_ratio_db = (
                    10 * np.log10(event_power / control_power)
                    if control_power > 0 and event_power > 0
                    else None
                )

                paired_rows.append({
                    "event_number": number,
                    "control_region": region,
                    "metric": metric,
                    "event_power": event_power,
                    "control_power": control_power,
                    "event_band_rms": event_rms,
                    "control_band_rms": control_rms,
                    "event_share_percent": event_share,
                    "control_share_percent": control_share,
                    "absolute_share_delta_pp": (
                        event_share - control_share
                    ),
                    "absolute_power_ratio_db": power_ratio_db,
                    "event_waveform_rms": (
                        event_features["waveform_rms"]
                    ),
                    "control_waveform_rms": (
                        control_features["waveform_rms"]
                    ),
                    "event_total_band_rms": (
                        event_features["total_20_7500hz_rms"]
                    ),
                    "control_total_band_rms": (
                        control_features["total_20_7500hz_rms"]
                    ),
                })

            print(f"  {region}: absolute energy analysed.")

    detail_df = pd.DataFrame(detail_rows)
    paired_df = pd.DataFrame(paired_rows)

    if paired_df.empty:
        raise ValueError("No valid paired comparisons were produced.")

    detail_df.to_csv(DETAIL_OUTPUT, index=False)
    paired_df.to_csv(PAIRED_OUTPUT, index=False)

    summary_rows = []

    for (region, metric), group in paired_df.groupby(
        ["control_region", "metric"]
    ):
        power_db = pd.to_numeric(
            group["absolute_power_ratio_db"],
            errors="coerce",
        ).dropna()

        share_delta = pd.to_numeric(
            group["absolute_share_delta_pp"],
            errors="coerce",
        ).dropna()

        summary_rows.append({
            "control_region": region,
            "metric": metric,
            "valid_pairs": len(group),
            "median_absolute_power_change_db": (
                float(power_db.median()) if len(power_db) else None
            ),
            "mean_absolute_power_change_db": (
                float(power_db.mean()) if len(power_db) else None
            ),
            "positive_absolute_power_pairs": int(
                (power_db > 0).sum()
            ),
            "negative_absolute_power_pairs": int(
                (power_db < 0).sum()
            ),
            "median_share_change_pp": (
                float(share_delta.median())
                if len(share_delta) else None
            ),
            "positive_share_pairs": int(
                (share_delta > 0).sum()
            ),
        })

    summary_df = pd.DataFrame(summary_rows)
    summary_df.to_csv(SUMMARY_OUTPUT, index=False)

    report = [
        "ACOUSTIQ AI - MOTOR ABSOLUTE ENERGY ANALYSIS V1",
        "=" * 72,
        "",
        "PURPOSE",
        "-" * 72,
        "Determine whether the observed 1000-1500 Hz energy-share",
        "increase is accompanied by an increase in absolute band power.",
        "",
        "METHOD",
        "-" * 72,
        "Original faulty recording decoded to mono at 16 kHz.",
        "The V2 event and clean-control selections were reused.",
        "Welch PSD was integrated over 20-7500 Hz and the target bands.",
        "Absolute power change is expressed as 10*log10(event/control).",
        "Relative share change is expressed in percentage points.",
        "",
        "DATA COUNTS",
        "-" * 72,
        f"Events available: {len(events)}",
        f"Clean controls available: {len(controls)}",
        f"Valid paired metric comparisons: {len(paired_df)}",
        "",
        "SUMMARY",
        "-" * 72,
        summary_df.to_string(index=False),
        "",
        "LIMITATIONS",
        "-" * 72,
        "The analysis uses one faulty recording and the same selected",
        "events and controls as earlier experiments.",
        "Absolute acoustic power at the microphone is not mechanical",
        "vibration power and depends on recording gain and conditions.",
        "The results do not establish a specific mechanical fault.",
    ]

    REPORT_OUTPUT.write_text(
        "\n".join(report),
        encoding="utf-8",
    )

    print("\nABSOLUTE ENERGY SUMMARY")
    print("=" * 72)
    print(summary_df.to_string(index=False))

    print("\nOUTPUT FILES")
    print(DETAIL_OUTPUT)
    print(PAIRED_OUTPUT)
    print(SUMMARY_OUTPUT)
    print(REPORT_OUTPUT)

    print("\nABSOLUTE ENERGY ANALYSIS COMPLETED")


if __name__ == "__main__":
    main()
