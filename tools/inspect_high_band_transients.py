from pathlib import Path
import subprocess

import imageio_ffmpeg
import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from scipy.signal import butter, sosfiltfilt


PROJECT_ROOT = Path(__file__).resolve().parents[1]

SAMPLE_RATE = 16000
WINDOW_SECONDS = 0.100
HOP_SECONDS = 0.025

WINDOW_SAMPLES = int(WINDOW_SECONDS * SAMPLE_RATE)
HOP_SAMPLES = int(HOP_SECONDS * SAMPLE_RATE)

SEGMENTS = [
    {
        "condition": "healthy",
        "source": "good motor.m4a",
        "path": PROJECT_ROOT / "data" / "field_recordings" / "healthy" / "good motor.m4a",
        "segment_number": 27,
        "start_seconds": 27.0,
        "end_seconds": 29.0,
    },
    {
        "condition": "healthy",
        "source": "good motor1.m4a",
        "path": PROJECT_ROOT / "data" / "field_recordings" / "healthy" / "good motor1.m4a",
        "segment_number": 28,
        "start_seconds": 28.0,
        "end_seconds": 30.0,
    },
    {
        "condition": "faulty",
        "source": "faulty_30kw_drive_bearing.m4a",
        "path": PROJECT_ROOT / "data" / "field_recordings" / "faulty" / "faulty_30kw_drive_bearing.m4a",
        "segment_number": 0,
        "start_seconds": 0.0,
        "end_seconds": 2.0,
    },
]

BANDS = {
    "upper_1000_2500": (1000.0, 2500.0),
    "high_2500_7500": (2500.0, 7500.0),
}

OUTPUT_DIR = (
    PROJECT_ROOT
    / "results"
    / "motor_signature"
    / "outlier_inspection"
    / "temporal_analysis"
)


def decode_audio(path):
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()

    command = [
        ffmpeg_exe,
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(SAMPLE_RATE),
        "-f",
        "f32le",
        "pipe:1",
    ]

    result = subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=True,
    )

    audio = np.frombuffer(result.stdout, dtype=np.float32).copy()

    if audio.size == 0:
        raise RuntimeError(f"No audio samples decoded from: {path}")

    return audio


def bandpass_filter(audio, low_hz, high_hz):
    nyquist = SAMPLE_RATE / 2.0

    sos = butter(
        4,
        [low_hz / nyquist, high_hz / nyquist],
        btype="bandpass",
        output="sos",
    )

    return sosfiltfilt(sos, audio)


def calculate_sliding_rms(signal):
    values = []
    times = []

    last_start = len(signal) - WINDOW_SAMPLES

    for start in range(0, last_start + 1, HOP_SAMPLES):
        frame = signal[start:start + WINDOW_SAMPLES]

        rms = float(
            np.sqrt(np.mean(np.square(frame, dtype=np.float64)))
        )

        values.append(rms)
        times.append(
            (start + WINDOW_SAMPLES / 2) / SAMPLE_RATE
        )

    return np.asarray(times), np.asarray(values)


def calculate_summary(values):
    values = np.asarray(values, dtype=np.float64)
    energy = np.square(values)

    median = float(np.median(values))
    mean = float(np.mean(values))
    maximum = float(np.max(values))

    p90 = float(np.percentile(values, 90))
    p95 = float(np.percentile(values, 95))

    standard_deviation = float(np.std(values))

    cv = standard_deviation / mean if mean > 0 else 0.0
    max_to_median = maximum / median if median > 0 else 0.0

    top_count = max(1, int(np.ceil(len(energy) * 0.10)))
    largest_energy = np.sort(energy)[-top_count:]

    total_energy = float(np.sum(energy))

    top_share = (
        float(np.sum(largest_energy) / total_energy)
        if total_energy > 0
        else 0.0
    )

    return {
        "window_count": int(len(values)),
        "median_rms": median,
        "mean_rms": mean,
        "p90_rms": p90,
        "p95_rms": p95,
        "maximum_rms": maximum,
        "coefficient_of_variation": cv,
        "maximum_to_median": max_to_median,
        "top_10_percent_energy_share": top_share,
    }


def main():
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    print("=" * 65)
    print("ACOUSTIQ AI - HIGH-BAND TRANSIENT INSPECTION")
    print("=" * 65)

    print(f"Sample rate: {SAMPLE_RATE} Hz")
    print(f"Window: {WINDOW_SECONDS * 1000:.0f} ms")
    print(f"Hop: {HOP_SECONDS * 1000:.0f} ms")
    print()

    profiles = []
    summaries = []

    for item in SEGMENTS:
        audio_path = item["path"]

        if not audio_path.exists():
            raise FileNotFoundError(
                f"Recording not found: {audio_path}"
            )

        print(f"Decoding: {item['source']}")

        audio = decode_audio(audio_path)

        duration = len(audio) / SAMPLE_RATE
        print(f"  Duration: {duration:.2f} seconds")

        start_sample = int(item["start_seconds"] * SAMPLE_RATE)
        end_sample = int(item["end_seconds"] * SAMPLE_RATE)

        if end_sample > len(audio):
            raise ValueError(
                f"Requested segment exceeds recording duration: "
                f"{item['source']}"
            )

        segment_profiles = {}

        for band_name, (low_hz, high_hz) in BANDS.items():
            print(
                f"  Filtering {band_name}: "
                f"{low_hz:.0f}-{high_hz:.0f} Hz"
            )

            filtered_audio = bandpass_filter(
                audio,
                low_hz,
                high_hz,
            )

            segment = filtered_audio[start_sample:end_sample]

            times, rms_values = calculate_sliding_rms(segment)

            segment_profiles[band_name] = (times, rms_values)

            stats = calculate_summary(rms_values)

            summaries.append({
                "condition": item["condition"],
                "source": item["source"],
                "segment_number": item["segment_number"],
                "segment_start_seconds": item["start_seconds"],
                "segment_end_seconds": item["end_seconds"],
                "band": band_name,
                "low_frequency_hz": low_hz,
                "high_frequency_hz": high_hz,
                **stats,
            })

            print(f"    Median RMS: {stats['median_rms']:.6f}")
            print(f"    P95 RMS: {stats['p95_rms']:.6f}")
            print(
                "    Top 10% windows' energy share: "
                f"{stats['top_10_percent_energy_share']:.1%}"
            )

        upper_times, upper_rms = segment_profiles["upper_1000_2500"]
        high_times, high_rms = segment_profiles["high_2500_7500"]

        if not np.allclose(upper_times, high_times):
            raise RuntimeError("Band time windows do not match.")

        ratio = upper_rms / np.maximum(high_rms, 1e-12)

        for index, relative_time in enumerate(upper_times):
            profiles.append({
                "condition": item["condition"],
                "source": item["source"],
                "segment_number": item["segment_number"],
                "segment_start_seconds": item["start_seconds"],
                "time_within_segment_seconds": float(relative_time),
                "recording_time_seconds": (
                    item["start_seconds"] + float(relative_time)
                ),
                "upper_1000_2500_rms": float(upper_rms[index]),
                "high_2500_7500_rms": float(high_rms[index]),
                "upper_to_high_rms_ratio": float(ratio[index]),
            })

        print()

    profile_df = pd.DataFrame(profiles)
    summary_df = pd.DataFrame(summaries)

    profile_csv = OUTPUT_DIR / "high_band_temporal_profile.csv"
    summary_csv = OUTPUT_DIR / "high_band_temporal_summary.csv"
    summary_txt = OUTPUT_DIR / "high_band_temporal_summary.txt"

    profile_df.to_csv(profile_csv, index=False)
    summary_df.to_csv(summary_csv, index=False)

    # Plot 1: Actual band RMS over time.
    fig, axes = plt.subplots(
        nrows=3,
        ncols=1,
        figsize=(13, 11),
        sharex=True,
    )

    for axis, item in zip(axes, SEGMENTS):
        subset = profile_df[
            profile_df["source"] == item["source"]
        ]

        axis.plot(
            subset["time_within_segment_seconds"],
            subset["upper_1000_2500_rms"],
            label="1.0-2.5 kHz",
            linewidth=1.5,
        )

        axis.plot(
            subset["time_within_segment_seconds"],
            subset["high_2500_7500_rms"],
            label="2.5-7.5 kHz",
            linewidth=1.5,
        )

        axis.set_title(
            f"{item['condition'].upper()} - {item['source']} "
            f"(segment {item['segment_number']})"
        )

        axis.set_ylabel("Filtered RMS")
        axis.grid(True, alpha=0.3)
        axis.legend(loc="upper right")

    axes[-1].set_xlabel("Time within selected segment (seconds)")

    fig.suptitle(
        "Motor Frequency-Band Energy Over Time",
        fontsize=14,
    )

    fig.tight_layout()

    profile_plot = OUTPUT_DIR / "high_band_temporal_profile.png"

    fig.savefig(profile_plot, dpi=160, bbox_inches="tight")
    plt.close(fig)

    # Plot 2: Band RMS normalised to its own median.
    fig, axes = plt.subplots(
        nrows=3,
        ncols=1,
        figsize=(13, 11),
        sharex=True,
    )

    for axis, item in zip(axes, SEGMENTS):
        subset = profile_df[
            profile_df["source"] == item["source"]
        ]

        upper = subset["upper_1000_2500_rms"].to_numpy()
        high = subset["high_2500_7500_rms"].to_numpy()

        upper_median = max(float(np.median(upper)), 1e-12)
        high_median = max(float(np.median(high)), 1e-12)

        axis.plot(
            subset["time_within_segment_seconds"],
            upper / upper_median,
            label="1.0-2.5 kHz / median",
            linewidth=1.5,
        )

        axis.plot(
            subset["time_within_segment_seconds"],
            high / high_median,
            label="2.5-7.5 kHz / median",
            linewidth=1.5,
        )

        axis.axhline(1.0, linestyle="--", linewidth=1, alpha=0.6)

        axis.set_title(
            f"{item['condition'].upper()} - {item['source']}"
        )

        axis.set_ylabel("Relative RMS")
        axis.grid(True, alpha=0.3)
        axis.legend(loc="upper right")

    axes[-1].set_xlabel("Time within selected segment (seconds)")

    fig.suptitle(
        "Relative Frequency-Band Energy",
        fontsize=14,
    )

    fig.tight_layout()

    comparison_plot = (
        OUTPUT_DIR / "high_band_temporal_comparison.png"
    )

    fig.savefig(comparison_plot, dpi=160, bbox_inches="tight")
    plt.close(fig)

    # Text report.
    lines = [
        "ACOUSTIQ AI - HIGH-BAND TRANSIENT INSPECTION",
        "=" * 55,
        "",
        f"Sample rate: {SAMPLE_RATE} Hz",
        f"Window length: {WINDOW_SECONDS * 1000:.0f} ms",
        f"Hop length: {HOP_SECONDS * 1000:.0f} ms",
        "",
        "SELECTED RECORDINGS",
        "-" * 55,
    ]

    for item in SEGMENTS:
        lines.append(
            f"{item['condition'].upper()} | {item['source']} | "
            f"segment {item['segment_number']} | "
            f"{item['start_seconds']:.1f}-"
            f"{item['end_seconds']:.1f}s"
        )

    lines.extend(["", "TEMPORAL ENERGY SUMMARY", "-" * 55])

    for _, row in summary_df.iterrows():
        lines.extend([
            "",
            f"{row['condition'].upper()} - {row['source']}",
            f"Band: {row['band']} "
            f"({row['low_frequency_hz']:.0f}-"
            f"{row['high_frequency_hz']:.0f} Hz)",
            f"Window count: {row['window_count']}",
            f"Median RMS: {row['median_rms']:.8f}",
            f"P90 RMS: {row['p90_rms']:.8f}",
            f"P95 RMS: {row['p95_rms']:.8f}",
            f"Maximum RMS: {row['maximum_rms']:.8f}",
            (
                "Coefficient of variation: "
                f"{row['coefficient_of_variation']:.4f}"
            ),
            (
                "Maximum / median RMS: "
                f"{row['maximum_to_median']:.4f}"
            ),
            (
                "Top 10% windows' share of band energy: "
                f"{row['top_10_percent_energy_share']:.2%}"
            ),
        ])

    lines.extend([
        "",
        "INTERPRETATION NOTES",
        "-" * 55,
        "High top-10% energy concentration suggests that a small",
        "number of windows carry much of the band's energy.",
        "Lower concentration suggests more distributed energy.",
        "",
        "A high maximum-to-median ratio indicates peaks relative",
        "to typical window levels. It does not prove a mechanical",
        "impact or bearing defect.",
        "",
        "The 100 ms windows track energy changes over time.",
        "They are not intended to resolve narrow frequency lines",
        "or identify bearing characteristic frequencies.",
        "",
        "This is exploratory analysis of three selected segments.",
        "It is not a calibrated fault diagnosis.",
    ])

    summary_txt.write_text("\n".join(lines), encoding="utf-8")

    print("=" * 65)
    print("ANALYSIS COMPLETED")
    print("=" * 65)
    print(f"Output folder: {OUTPUT_DIR}")
    print()
    print("Generated files:")
    print(f"  {profile_csv.name}")
    print(f"  {summary_csv.name}")
    print(f"  {summary_txt.name}")
    print(f"  {profile_plot.name}")
    print(f"  {comparison_plot.name}")


if __name__ == "__main__":
    main()
