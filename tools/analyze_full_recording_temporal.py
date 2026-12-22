from pathlib import Path
from io import BytesIO
import subprocess

import numpy as np
import pandas as pd
import soundfile as sf
import imageio_ffmpeg
import matplotlib.pyplot as plt
from scipy import signal

ROOT = Path(__file__).resolve().parent.parent
RATE = 16000
WINDOW = 1600
HOP = 400

RECORDINGS = [
    ("good motor.m4a", "healthy",
     ROOT / "data/field_recordings/healthy/good motor.m4a"),
    ("good motor1.m4a", "healthy",
     ROOT / "data/field_recordings/healthy/good motor1.m4a"),
    ("faulty_30kw_drive_bearing.m4a", "faulty",
     ROOT / "data/field_recordings/faulty/faulty_30kw_drive_bearing.m4a"),
]

BANDS = {
    "upper_1000_2500": (1000, 2500),
    "high_2500_7500": (2500, 7500),
}

OUT = ROOT / "results/motor_signature/full_recording_temporal"
OUT.mkdir(parents=True, exist_ok=True)


def decode(path):
    command = [
        imageio_ffmpeg.get_ffmpeg_exe(),
        "-v", "error", "-i", str(path),
        "-f", "wav", "-ac", "1", "-ar", str(RATE), "pipe:1"
    ]
    result = subprocess.run(command, capture_output=True, check=True)
    audio, rate = sf.read(BytesIO(result.stdout), dtype="float32")
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    if rate != RATE:
        raise ValueError(f"Unexpected sample rate: {rate}")
    return audio


def band_rms(audio, low, high):
    sos = signal.butter(
        4, [low, high], btype="bandpass",
        fs=RATE, output="sos"
    )
    filtered = signal.sosfiltfilt(sos, audio)

    starts = np.arange(0, len(filtered) - WINDOW + 1, HOP)
    values = np.array([
        np.sqrt(np.mean(filtered[s:s + WINDOW] ** 2))
        for s in starts
    ])
    times = starts / RATE
    return times, values


def get_threshold(values):
    median = np.median(values)
    mad = np.median(np.abs(values - median))
    robust_sigma = 1.4826 * mad
    return float(median + 3.0 * robust_sigma)


def detect_events(values, threshold, source, condition, band):
    mask = values > threshold
    indices = np.flatnonzero(mask)
    if len(indices) == 0:
        return []

    max_gap = int(0.100 / (HOP / RATE))
    groups = []
    start = previous = int(indices[0])

    for index in indices[1:]:
        current = int(index)
        if current - previous > max_gap + 1:
            groups.append((start, previous))
            start = current
        previous = current

    groups.append((start, previous))

    events = []
    for first, last in groups:
        start_time = first * HOP / RATE
        end_time = last * HOP / RATE + WINDOW / RATE
        duration = end_time - start_time

        if duration < 0.100:
            continue

        events.append({
            "source": source,
            "condition": condition,
            "band": band,
            "start_seconds": start_time,
            "end_seconds": end_time,
            "duration_seconds": duration,
            "peak_rms": float(np.max(values[first:last + 1])),
        })

    return events


def main():
    print("=" * 60)
    print("ACOUSTIQ AI - FULL RECORDING TEMPORAL ANALYSIS")
    print("=" * 60)

    recordings = []

    for source, condition, path in RECORDINGS:
        if not path.exists():
            raise FileNotFoundError(f"Missing recording: {path}")

        print(f"\nDecoding {source}")
        audio = decode(path)
        print(f"Duration: {len(audio) / RATE:.2f} seconds")

        profile = pd.DataFrame()

        for band, (low, high) in BANDS.items():
            times, values = band_rms(audio, low, high)
            profile["time_seconds"] = times
            profile[f"{band}_rms"] = values

        profile["source"] = source
        profile["condition"] = condition

        recordings.append({
            "source": source,
            "condition": condition,
            "duration": len(audio) / RATE,
            "profile": profile,
        })

    # Healthy-only reference thresholds.
    thresholds = {}

    print("\nHEALTHY BASELINE THRESHOLDS")
    for band in BANDS:
        column = f"{band}_rms"
        healthy = np.concatenate([
            r["profile"][column].to_numpy()
            for r in recordings if r["condition"] == "healthy"
        ])
        thresholds[band] = get_threshold(healthy)
        print(f"{band}: {thresholds[band]:.8f}")

    summaries = []
    events = []
    profiles = []

    for recording in recordings:
        profile = recording["profile"].copy()
        print(f"\n{recording['condition'].upper()}: {recording['source']}")

        for band in BANDS:
            column = f"{band}_rms"
            values = profile[column].to_numpy()
            threshold = thresholds[band]

            detected = detect_events(
                values, threshold,
                recording["source"],
                recording["condition"],
                band
            )
            events.extend(detected)

            mask = values > threshold
            total_energy = np.sum(values ** 2)
            top_n = max(1, int(np.ceil(len(values) * 0.10)))
            top_energy = np.sum(np.sort(values ** 2)[-top_n:])

            summary = {
                "source": recording["source"],
                "condition": recording["condition"],
                "band": band,
                "duration_seconds": recording["duration"],
                "median_rms": float(np.median(values)),
                "p95_rms": float(np.percentile(values, 95)),
                "maximum_rms": float(np.max(values)),
                "coefficient_of_variation": float(
                    np.std(values) / (np.mean(values) + 1e-12)
                ),
                "threshold": threshold,
                "event_window_count": int(mask.sum()),
                "event_count": len(detected),
                "total_event_duration_seconds": sum(
                    e["duration_seconds"] for e in detected
                ),
                "longest_event_seconds": max(
                    (e["duration_seconds"] for e in detected),
                    default=0.0
                ),
                "top_10_percent_energy_share": float(
                    top_energy / total_energy if total_energy else 0
                ),
            }
            summaries.append(summary)

            profile[f"{band}_event"] = mask

            print(
                f"{band}: median={summary['median_rms']:.6f}, "
                f"P95={summary['p95_rms']:.6f}, "
                f"events={summary['event_count']}, "
                f"total event duration="
                f"{summary['total_event_duration_seconds']:.2f}s, "
                f"longest={summary['longest_event_seconds']:.2f}s"
            )

        upper = profile["upper_1000_2500_rms"].to_numpy()
        high = profile["high_2500_7500_rms"].to_numpy()

        correlation = float(np.corrcoef(upper, high)[0, 1])
        profile["upper_high_correlation"] = correlation
        profile["upper_to_high_ratio"] = upper / (high + 1e-12)
        profile["both_bands_event"] = (
            profile["upper_1000_2500_event"]
            & profile["high_2500_7500_event"]
        )

        print(f"Upper/high band correlation: {correlation:.4f}")
        print(
            "Simultaneous event windows:",
            int(profile["both_bands_event"].sum())
        )

        profiles.append(profile)

    summary_df = pd.DataFrame(summaries)
    events_df = pd.DataFrame(events)
    profile_df = pd.concat(profiles, ignore_index=True)

    summary_df.to_csv(OUT / "full_recording_temporal_summary.csv", index=False)
    events_df.to_csv(OUT / "full_recording_detected_events.csv", index=False)
    profile_df.to_csv(OUT / "full_recording_temporal_profile.csv", index=False)

    # Plot all three recordings.
    fig, axes = plt.subplots(3, 1, figsize=(16, 12))

    for ax, recording in zip(axes, recordings):
        p = recording["profile"]

        ax.plot(
            p["time_seconds"], p["upper_1000_2500_rms"],
            label="Upper band 1-2.5 kHz"
        )
        ax.plot(
            p["time_seconds"], p["high_2500_7500_rms"],
            label="High band 2.5-7.5 kHz"
        )

        ax.axhline(
            thresholds["upper_1000_2500"],
            linestyle="--",
            label="Upper healthy threshold"
        )
        ax.axhline(
            thresholds["high_2500_7500"],
            linestyle=":",
            label="High healthy threshold"
        )

        ax.set_title(
            f"{recording['condition'].upper()} - {recording['source']}"
        )
        ax.set_ylabel("Window RMS")
        ax.grid(True, alpha=0.25)
        ax.legend()

    axes[-1].set_xlabel("Time (seconds)")
    fig.suptitle("ACOUSTIQ AI - Full Recording Band Energy")
    fig.tight_layout()
    fig.savefig(OUT / "full_recording_band_energy.png", dpi=160)
    plt.close(fig)

    # Human-readable report.
    with open(
        OUT / "full_recording_temporal_report.txt",
        "w", encoding="utf-8"
    ) as report:
        report.write("ACOUSTIQ AI - FULL RECORDING TEMPORAL ANALYSIS\n")
        report.write("=" * 60 + "\n\n")
        report.write("Healthy-only thresholds:\n")

        for band, threshold in thresholds.items():
            report.write(f"{band}: {threshold:.8f}\n")

        report.write("\nRECORDING SUMMARY\n")

        for row in summaries:
            report.write(
                f"\n{row['condition'].upper()} - {row['source']}\n"
                f"Band: {row['band']}\n"
                f"Median RMS: {row['median_rms']:.8f}\n"
                f"P95 RMS: {row['p95_rms']:.8f}\n"
                f"Maximum RMS: {row['maximum_rms']:.8f}\n"
                f"Event count: {row['event_count']}\n"
                f"Total event duration: "
                f"{row['total_event_duration_seconds']:.3f}s\n"
                f"Longest event: {row['longest_event_seconds']:.3f}s\n"
                f"Top 10% energy share: "
                f"{row['top_10_percent_energy_share']:.4f}\n"
            )

        report.write("\nDETECTED EVENTS\n")

        for event in events:
            report.write(
                f"{event['condition'].upper()} | {event['source']} | "
                f"{event['band']} | "
                f"{event['start_seconds']:.3f}s - "
                f"{event['end_seconds']:.3f}s | "
                f"duration={event['duration_seconds']:.3f}s | "
                f"peak={event['peak_rms']:.8f}\n"
            )

        report.write(
            "\nLIMITATIONS\n"
            "Only three recordings are available. Thresholds are exploratory, "
            "not calibrated diagnostic limits. Acoustic events do not prove "
            "a mechanical defect or identify a bearing fault frequency.\n"
        )

    print("\nANALYSIS COMPLETED")
    print(f"Results saved to: {OUT}")


if __name__ == "__main__":
    main()
