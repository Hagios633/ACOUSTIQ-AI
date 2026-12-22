from pathlib import Path
import sys
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
TOOLS_DIR = ROOT / "tools"

sys.path.insert(0, str(TOOLS_DIR))

# Reuse the existing detector without executing its main analysis.
import analyze_full_recording_temporal as detector

BASE_DIR = ROOT / "results" / "motor_signature" / "full_recording_temporal"
PROFILE_FILE = BASE_DIR / "full_recording_temporal_profile.csv"

OUTPUT_DIR = BASE_DIR / "threshold_sensitivity"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

CSV_OUTPUT = OUTPUT_DIR / "motor_threshold_sensitivity.csv"
REPORT_OUTPUT = OUTPUT_DIR / "motor_threshold_sensitivity_report.txt"

THRESHOLD_FACTORS = [0.75, 1.00, 1.25, 1.50, 2.00]

BANDS = [
    "upper_1000_2500",
    "high_2500_7500",
]


def calculate_healthy_threshold(values):
    values = np.asarray(values, dtype=float)
    median = np.median(values)
    mad = np.median(np.abs(values - median))
    robust_sigma = 1.4826 * mad
    return float(median + 3.0 * robust_sigma)


def main():
    print("=" * 70)
    print("ACOUSTIQ AI - MOTOR THRESHOLD SENSITIVITY ANALYSIS V1")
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

        condition_values = group["condition"].dropna().astype(str).unique()

        if len(condition_values) == 0:
            continue

        condition = condition_values[0]

        recordings.append({
            "source": str(source),
            "condition": condition,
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

    # Calculate the original healthy-only baseline thresholds.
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

    print("\nORIGINAL HEALTHY BASELINE THRESHOLDS")

    for band, threshold in baseline_thresholds.items():
        print(f"{band}: {threshold:.10f}")

    results = []

    for factor in THRESHOLD_FACTORS:
        print(f"\nTESTING THRESHOLD FACTOR: {factor:.2f}x")

        for band in BANDS:
            column = f"{band}_rms"
            threshold = baseline_thresholds[band] * factor

            for recording in recordings:
                values = recording["profile"][column].to_numpy(
                    dtype=float
                )

                # Reuse the exact event-grouping and duration logic
                # from the existing full-recording detector.
                detected = detector.detect_events(
                    values,
                    threshold,
                    recording["source"],
                    recording["condition"],
                    band,
                )

                durations = [
                    float(event["duration_seconds"])
                    for event in detected
                ]

                event_count = len(detected)
                total_duration = sum(durations)

                recording_duration = recording["duration"]

                occupancy = (
                    total_duration / recording_duration * 100
                    if recording_duration > 0
                    else 0.0
                )

                results.append({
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
                })

    result_df = pd.DataFrame(results)
    result_df.to_csv(CSV_OUTPUT, index=False)

    # Compare faulty upper-band activity against the highest healthy result.
    comparison_lines = []

    for factor in THRESHOLD_FACTORS:
        subset = result_df[
            (result_df["threshold_factor"] == factor)
            & (result_df["band"] == "upper_1000_2500")
        ]

        faulty = subset[
            subset["condition"].str.lower() == "faulty"
        ]

        healthy = subset[
            subset["condition"].str.lower() == "healthy"
        ]

        faulty_count = (
            int(faulty["event_count"].sum()) if not faulty.empty else 0
        )

        max_healthy_count = (
            int(healthy["event_count"].max()) if not healthy.empty else 0
        )

        faulty_duration = (
            float(faulty["total_event_duration_seconds"].sum())
            if not faulty.empty else 0.0
        )

        max_healthy_duration = (
            float(healthy["total_event_duration_seconds"].max())
            if not healthy.empty else 0.0
        )

        count_ratio = (
            faulty_count / max_healthy_count
            if max_healthy_count > 0
            else None
        )

        duration_ratio = (
            faulty_duration / max_healthy_duration
            if max_healthy_duration > 0
            else None
        )

        comparison_lines.append({
            "threshold_factor": factor,
            "faulty_event_count": faulty_count,
            "maximum_healthy_event_count": max_healthy_count,
            "event_count_ratio": count_ratio,
            "faulty_total_duration_seconds": faulty_duration,
            "maximum_healthy_total_duration_seconds": max_healthy_duration,
            "duration_ratio": duration_ratio,
        })

    comparison_df = pd.DataFrame(comparison_lines)

    report = [
        "ACOUSTIQ AI - MOTOR THRESHOLD SENSITIVITY ANALYSIS V1",
        "=" * 70,
        "",
        "METHOD",
        "-" * 70,
        "The original healthy-only median + 3*MAD threshold is calculated.",
        "Threshold multipliers tested: 0.75x, 1.00x, 1.25x, 1.50x, 2.00x.",
        "The original detector's event grouping and duration logic is reused.",
        "No existing detector or Motor Signature V1.1 files are modified.",
        "",
        "BASELINE THRESHOLDS",
        "-" * 70,
    ]

    for band, threshold in baseline_thresholds.items():
        report.append(f"{band}: {threshold:.10f}")

    report.extend([
        "",
        "UPPER-BAND FAULTY VS HEALTHY COMPARISON",
        "-" * 70,
        comparison_df.to_string(index=False),
        "",
        "DETAILED RECORDING RESULTS",
        "-" * 70,
    ])

    for factor in THRESHOLD_FACTORS:
        report.extend([
            "",
            f"THRESHOLD FACTOR: {factor:.2f}x",
            "-" * 50,
        ])

        subset = result_df[
            result_df["threshold_factor"] == factor
        ]

        for _, row in subset.iterrows():
            report.append(
                f"{row['condition']} | {row['source']} | {row['band']} | "
                f"events={row['event_count']} | "
                f"duration={row['total_event_duration_seconds']:.3f}s | "
                f"occupancy={row['event_occupancy_percent']:.3f}% | "
                f"longest={row['longest_event_duration_seconds']:.3f}s"
            )

    report.extend([
        "",
        "LIMITATIONS",
        "-" * 70,
        "Only two healthy recordings and one faulty recording are available.",
        "This is threshold robustness testing, not independent validation.",
        "A stable separation does not establish a bearing-specific diagnosis.",
    ])

    REPORT_OUTPUT.write_text(
        "\n".join(report),
        encoding="utf-8",
    )

    print("\nUPPER-BAND FAULTY VS HEALTHY COMPARISON")
    print(comparison_df.to_string(index=False))

    print("\nDETAILED RESULTS")
    print(
        result_df[
            [
                "threshold_factor",
                "source",
                "band",
                "event_count",
                "total_event_duration_seconds",
                "event_occupancy_percent",
                "longest_event_duration_seconds",
            ]
        ].to_string(index=False)
    )

    print("\nOUTPUT FILES")
    print(CSV_OUTPUT)
    print(REPORT_OUTPUT)

    print("\nANALYSIS COMPLETED")


if __name__ == "__main__":
    main()
