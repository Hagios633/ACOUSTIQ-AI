from pathlib import Path
import sys
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
TOOLS_DIR = ROOT / "tools"
sys.path.insert(0, str(TOOLS_DIR))

# Reuse the existing detector without changing or executing its main analysis.
import analyze_full_recording_temporal as detector

BASE_DIR = ROOT / "results" / "motor_signature" / "full_recording_temporal"
PROFILE_FILE = BASE_DIR / "full_recording_temporal_profile.csv"

OUTPUT_DIR = BASE_DIR / "threshold_persistence"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

EVENT_OUTPUT = OUTPUT_DIR / "motor_threshold_persistence_events.csv"
SUMMARY_OUTPUT = OUTPUT_DIR / "motor_threshold_persistence_summary.csv"
REPORT_OUTPUT = OUTPUT_DIR / "motor_threshold_persistence_report.txt"

THRESHOLD_FACTORS = [0.75, 1.00, 1.25, 1.50, 2.00]

BANDS = [
    "upper_1000_2500",
    "high_2500_7500",
]


def calculate_healthy_threshold(values):
    values = np.asarray(values, dtype=float)
    values = values[np.isfinite(values)]

    median = np.median(values)
    mad = np.median(np.abs(values - median))
    robust_sigma = 1.4826 * mad

    return float(median + 3.0 * robust_sigma)


def main():
    print("=" * 70)
    print("ACOUSTIQ AI - MOTOR THRESHOLD PERSISTENCE ANALYSIS V1")
    print("=" * 70)

    if not PROFILE_FILE.exists():
        raise FileNotFoundError(PROFILE_FILE)

    profile = pd.read_csv(PROFILE_FILE)

    required_columns = [
        "time_seconds",
        "source",
        "condition",
        "upper_1000_2500_rms",
        "high_2500_7500_rms",
    ]

    missing = [
        column for column in required_columns
        if column not in profile.columns
    ]

    if missing:
        raise ValueError(f"Missing profile columns: {missing}")

    profile["time_seconds"] = pd.to_numeric(
        profile["time_seconds"], errors="coerce"
    )

    recordings = []

    for source, group in profile.groupby("source"):
        group = group.sort_values("time_seconds").reset_index(drop=True)

        conditions = (
            group["condition"].dropna().astype(str).unique()
        )

        if len(conditions) == 0:
            continue

        recordings.append({
            "source": str(source),
            "condition": conditions[0],
            "profile": group,
            "duration": (
                float(group["time_seconds"].max())
                + detector.WINDOW / detector.RATE
            ),
        })

    healthy_recordings = [
        recording for recording in recordings
        if recording["condition"].lower() == "healthy"
    ]

    if not healthy_recordings:
        raise ValueError("No healthy recordings found.")

    baseline_thresholds = {}

    for band in BANDS:
        column = f"{band}_rms"

        healthy_values = np.concatenate([
            recording["profile"][column].to_numpy(dtype=float)
            for recording in healthy_recordings
        ])

        baseline_thresholds[band] = calculate_healthy_threshold(
            healthy_values
        )

    print("\nBASELINE THRESHOLDS")

    for band, threshold in baseline_thresholds.items():
        print(f"{band}: {threshold:.10f}")

    event_rows = []
    summary_rows = []

    for factor in THRESHOLD_FACTORS:
        print(f"\nPROCESSING THRESHOLD FACTOR: {factor:.2f}x")

        for band in BANDS:
            column = f"{band}_rms"
            threshold = baseline_thresholds[band] * factor

            for recording in recordings:
                values = recording["profile"][column].to_numpy(
                    dtype=float
                )

                detected = detector.detect_events(
                    values,
                    threshold,
                    recording["source"],
                    recording["condition"],
                    band,
                )

                detected = sorted(
                    detected,
                    key=lambda event: float(event["start_seconds"])
                )

                durations = []
                gaps = []

                previous_end = None

                for event_number, event in enumerate(detected, start=1):
                    start = float(event["start_seconds"])
                    end = float(event["end_seconds"])
                    duration = float(event["duration_seconds"])

                    gap = None

                    if previous_end is not None:
                        gap = max(0.0, start - previous_end)
                        gaps.append(gap)

                    durations.append(duration)

                    event_rows.append({
                        "threshold_factor": factor,
                        "band": band,
                        "threshold": threshold,
                        "source": recording["source"],
                        "condition": recording["condition"],
                        "event_number": event_number,
                        "start_seconds": start,
                        "end_seconds": end,
                        "duration_seconds": duration,
                        "gap_from_previous_event_seconds": gap,
                    })

                    previous_end = end

                event_count = len(detected)
                total_duration = sum(durations)
                recording_duration = recording["duration"]

                occupancy = (
                    total_duration / recording_duration * 100
                    if recording_duration > 0
                    else 0.0
                )

                summary_rows.append({
                    "threshold_factor": factor,
                    "band": band,
                    "threshold": threshold,
                    "source": recording["source"],
                    "condition": recording["condition"],
                    "event_count": event_count,
                    "recording_duration_seconds": recording_duration,
                    "total_event_duration_seconds": total_duration,
                    "event_occupancy_percent": occupancy,
                    "mean_event_duration_seconds": (
                        float(np.mean(durations)) if durations else 0.0
                    ),
                    "median_event_duration_seconds": (
                        float(np.median(durations)) if durations else 0.0
                    ),
                    "longest_event_duration_seconds": (
                        max(durations) if durations else 0.0
                    ),
                    "mean_inter_event_gap_seconds": (
                        float(np.mean(gaps)) if gaps else None
                    ),
                    "median_inter_event_gap_seconds": (
                        float(np.median(gaps)) if gaps else None
                    ),
                    "shortest_inter_event_gap_seconds": (
                        min(gaps) if gaps else None
                    ),
                })

    events_df = pd.DataFrame(event_rows)
    summary_df = pd.DataFrame(summary_rows)

    events_df.to_csv(EVENT_OUTPUT, index=False)
    summary_df.to_csv(SUMMARY_OUTPUT, index=False)

    report = [
        "ACOUSTIQ AI - MOTOR THRESHOLD PERSISTENCE ANALYSIS V1",
        "=" * 70,
        "",
        "METHOD",
        "-" * 70,
        "The original healthy-only median + 3*MAD thresholds are reused.",
        "Threshold multipliers: 0.75x, 1.00x, 1.25x, 1.50x, 2.00x.",
        "The existing detector's event grouping and duration logic is unchanged.",
        "Inter-event gap is measured from the end of one event to the next event start.",
        "No existing detector or Motor Signature V1.1 files are modified.",
        "",
        "BASELINE THRESHOLDS",
        "-" * 70,
    ]

    for band, threshold in baseline_thresholds.items():
        report.append(f"{band}: {threshold:.10f}")

    for factor in THRESHOLD_FACTORS:
        report.extend([
            "",
            f"THRESHOLD FACTOR: {factor:.2f}x",
            "-" * 70,
        ])

        subset = summary_df[
            summary_df["threshold_factor"] == factor
        ]

        for _, row in subset.iterrows():
            mean_gap = row["mean_inter_event_gap_seconds"]
            median_gap = row["median_inter_event_gap_seconds"]

            mean_gap_text = (
                f"{mean_gap:.3f}s" if pd.notna(mean_gap) else "N/A"
            )
            median_gap_text = (
                f"{median_gap:.3f}s" if pd.notna(median_gap) else "N/A"
            )

            report.append(
                f"{row['condition']} | {row['source']} | {row['band']} | "
                f"events={row['event_count']} | "
                f"total={row['total_event_duration_seconds']:.3f}s | "
                f"occupancy={row['event_occupancy_percent']:.3f}% | "
                f"median_event={row['median_event_duration_seconds']:.3f}s | "
                f"longest={row['longest_event_duration_seconds']:.3f}s | "
                f"mean_gap={mean_gap_text} | "
                f"median_gap={median_gap_text}"
            )

    report.extend([
        "",
        "LIMITATIONS",
        "-" * 70,
        "Only two healthy recordings and one faulty recording are available.",
        "Threshold sensitivity is not independent validation.",
        "Event persistence does not identify the physical fault source.",
        "Recording gain mode remains unconfirmed.",
    ])

    REPORT_OUTPUT.write_text(
        "\n".join(report),
        encoding="utf-8",
    )

    print("\nUPPER-BAND PERSISTENCE RESULTS")

    print(
        summary_df[
            (summary_df["band"] == "upper_1000_2500")
            & (summary_df["threshold_factor"].isin([1.00, 1.25]))
        ][
            [
                "threshold_factor",
                "condition",
                "source",
                "event_count",
                "total_event_duration_seconds",
                "event_occupancy_percent",
                "median_event_duration_seconds",
                "longest_event_duration_seconds",
                "mean_inter_event_gap_seconds",
                "median_inter_event_gap_seconds",
            ]
        ].to_string(index=False)
    )

    print("\nFAULTY UPPER-BAND EVENT TIMING")

    faulty_events = events_df[
        (events_df["condition"].str.lower() == "faulty")
        & (events_df["band"] == "upper_1000_2500")
        & (events_df["threshold_factor"].isin([1.00, 1.25]))
    ]

    if faulty_events.empty:
        print("No faulty upper-band events detected at these thresholds.")
    else:
        print(
            faulty_events[
                [
                    "threshold_factor",
                    "event_number",
                    "start_seconds",
                    "end_seconds",
                    "duration_seconds",
                    "gap_from_previous_event_seconds",
                ]
            ].to_string(index=False)
        )

    print("\nOUTPUT FILES")
    print(EVENT_OUTPUT)
    print(SUMMARY_OUTPUT)
    print(REPORT_OUTPUT)

    print("\nANALYSIS COMPLETED")


if __name__ == "__main__":
    main()
