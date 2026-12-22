from pathlib import Path
import json
import numpy as np
import pandas as pd


ROOT = Path(__file__).resolve().parents[1]

BASE_DIR = ROOT / "results" / "motor_signature" / "full_recording_temporal"
PROFILE_FILE = BASE_DIR / "full_recording_temporal_profile.csv"
EVENT_FILE = BASE_DIR / "full_recording_detected_events.csv"

OUTPUT_DIR = BASE_DIR / "persistence_summary"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

CSV_OUTPUT = OUTPUT_DIR / "motor_temporal_persistence_summary.csv"
JSON_OUTPUT = OUTPUT_DIR / "motor_temporal_persistence_summary.json"
REPORT_OUTPUT = OUTPUT_DIR / "motor_temporal_persistence_report.txt"

WINDOW_SECONDS = 0.100
EXPECTED_BANDS = [
    "upper_1000_2500",
    "high_2500_7500",
]


def find_column(df, candidates, description):
    for candidate in candidates:
        if candidate in df.columns:
            return candidate

    raise ValueError(
        f"Could not find {description}. "
        f"Available columns: {list(df.columns)}"
    )


def safe_float(value):
    if pd.isna(value):
        return None
    return float(value)


def main():
    print("ACOUSTIQ AI - MOTOR TEMPORAL PERSISTENCE ANALYSIS V1.1")
    print("=" * 65)

    if not PROFILE_FILE.exists():
        raise FileNotFoundError(f"Missing profile file: {PROFILE_FILE}")

    if not EVENT_FILE.exists():
        raise FileNotFoundError(f"Missing detected-events file: {EVENT_FILE}")

    profile = pd.read_csv(PROFILE_FILE)
    events = pd.read_csv(EVENT_FILE)

    # Confirm the actual profile schema.
    profile_source_col = find_column(
        profile, ["source", "recording", "filename"], "profile source column"
    )
    profile_time_col = find_column(
        profile, ["time_seconds"], "profile time column"
    )
    profile_condition_col = (
        "condition" if "condition" in profile.columns else None
    )

    # Detect event-file columns.
    event_source_col = find_column(
        events, ["source", "recording", "filename"], "event source column"
    )
    event_band_col = find_column(
        events, ["band", "frequency_band"], "event band column"
    )
    event_start_col = find_column(
        events,
        ["start_seconds", "start_time_seconds", "start"],
        "event start column",
    )
    event_end_col = find_column(
        events,
        ["end_seconds", "end_time_seconds", "end"],
        "event end column",
    )

    profile[profile_time_col] = pd.to_numeric(
        profile[profile_time_col], errors="coerce"
    )

    events[event_start_col] = pd.to_numeric(
        events[event_start_col], errors="coerce"
    )
    events[event_end_col] = pd.to_numeric(
        events[event_end_col], errors="coerce"
    )

    events = events.dropna(
        subset=[
            event_source_col,
            event_band_col,
            event_start_col,
            event_end_col,
        ]
    ).copy()

    events["event_duration_seconds"] = (
        events[event_end_col] - events[event_start_col]
    ).clip(lower=0)

    # Use the profile to identify every recording, including recordings
    # or bands for which the detector found no events.
    recording_info = {}

    for source, group in profile.groupby(profile_source_col):
        valid_times = group[profile_time_col].dropna()

        if valid_times.empty:
            continue

        last_timestamp = float(valid_times.max())

        # The profile timestamps mark the starts of 100 ms analysis windows.
        # Add the analysis-window length, not the 25 ms hop size.
        estimated_coverage = last_timestamp + WINDOW_SECONDS

        condition = "unknown"
        if profile_condition_col:
            conditions = (
                group[profile_condition_col]
                .dropna()
                .astype(str)
                .unique()
            )
            if len(conditions):
                condition = conditions[0]

        recording_info[str(source)] = {
            "condition": condition,
            "duration_seconds": estimated_coverage,
        }

    if not recording_info:
        raise ValueError("No valid recordings found in the profile CSV.")

    # Build every recording/band combination, including zero-event cases.
    rows = []

    for source, info in recording_info.items():
        recording_duration = info["duration_seconds"]

        for band in EXPECTED_BANDS:
            matched = events[
                (events[event_source_col].astype(str) == source)
                & (events[event_band_col].astype(str) == band)
            ].copy()

            matched = matched.sort_values(event_start_col)

            durations = matched["event_duration_seconds"].to_numpy(
                dtype=float
            )

            event_count = len(matched)
            total_duration = float(durations.sum()) if event_count else 0.0

            occupancy = (
                (total_duration / recording_duration) * 100
                if recording_duration > 0
                else 0.0
            )

            event_rate = (
                event_count / (recording_duration / 60)
                if recording_duration > 0
                else 0.0
            )

            if event_count:
                mean_duration = float(np.mean(durations))
                median_duration = float(np.median(durations))
                longest_duration = float(np.max(durations))
                shortest_duration = float(np.min(durations))
            else:
                mean_duration = 0.0
                median_duration = 0.0
                longest_duration = 0.0
                shortest_duration = 0.0

            # Time between the end of one event and the start of the next.
            if event_count >= 2:
                starts = matched[event_start_col].to_numpy(dtype=float)
                ends = matched[event_end_col].to_numpy(dtype=float)
                gaps = starts[1:] - ends[:-1]
                gaps = np.clip(gaps, 0, None)

                mean_inter_event_gap = float(np.mean(gaps))
                median_inter_event_gap = float(np.median(gaps))
            else:
                mean_inter_event_gap = 0.0
                median_inter_event_gap = 0.0

            rows.append({
                "source": source,
                "condition": info["condition"],
                "band": band,
                "event_count": event_count,
                "recording_duration_seconds": recording_duration,
                "duration_basis": (
                    "last_profile_timestamp_plus_100ms_window"
                ),
                "total_event_duration_seconds": total_duration,
                "event_occupancy_percent": occupancy,
                "event_rate_per_minute": event_rate,
                "mean_event_duration_seconds": mean_duration,
                "median_event_duration_seconds": median_duration,
                "longest_event_duration_seconds": longest_duration,
                "shortest_event_duration_seconds": shortest_duration,
                "mean_inter_event_gap_seconds": mean_inter_event_gap,
                "median_inter_event_gap_seconds": median_inter_event_gap,
            })

    summary = pd.DataFrame(rows)
    summary = summary.sort_values(
        ["condition", "source", "band"]
    ).reset_index(drop=True)

    summary.to_csv(CSV_OUTPUT, index=False)

    # Convert missing values to JSON nulls.
    json_records = (
        summary.astype(object)
        .where(pd.notna(summary), None)
        .to_dict(orient="records")
    )

    with open(JSON_OUTPUT, "w", encoding="utf-8") as file:
        json.dump(json_records, file, indent=2, allow_nan=False)

    report_lines = [
        "ACOUSTIQ AI - MOTOR TEMPORAL PERSISTENCE ANALYSIS V1.1",
        "=" * 65,
        "",
        f"Recording/band combinations: {len(summary)}",
        f"Recordings: {len(recording_info)}",
        f"Bands: {len(EXPECTED_BANDS)}",
        "",
        "DURATION METHOD",
        "-" * 65,
        (
            "Recording coverage is estimated from the final profile "
            "timestamp plus the 100 ms analysis-window length."
        ),
        (
            "This is profile-derived coverage, not an independently "
            "measured audio-file duration."
        ),
        "",
        "SUMMARY",
        "-" * 65,
    ]

    for _, row in summary.iterrows():
        report_lines.extend([
            f"Recording: {row['source']}",
            f"Condition: {row['condition']}",
            f"Band: {row['band']}",
            f"Event count: {row['event_count']}",
            (
                "Profile coverage (seconds): "
                f"{row['recording_duration_seconds']:.4f}"
            ),
            (
                "Total event duration (seconds): "
                f"{row['total_event_duration_seconds']:.3f}"
            ),
            (
                "Event occupancy: "
                f"{row['event_occupancy_percent']:.3f}%"
            ),
            (
                "Event rate per minute: "
                f"{row['event_rate_per_minute']:.3f}"
            ),
            (
                "Mean event duration (seconds): "
                f"{row['mean_event_duration_seconds']:.3f}"
            ),
            (
                "Longest event duration (seconds): "
                f"{row['longest_event_duration_seconds']:.3f}"
            ),
            "",
        ])

    report_lines.extend([
        "INTERPRETATION LIMITATION",
        "-" * 65,
        (
            "These are exploratory temporal persistence measurements "
            "from the current recordings and detector thresholds."
        ),
        (
            "They are not calibrated failure probabilities or confirmed "
            "diagnoses of a particular mechanical fault."
        ),
    ])

    REPORT_OUTPUT.write_text(
        "\n".join(report_lines),
        encoding="utf-8",
    )

    print("\nANALYSIS COMPLETED")
    print("-" * 65)
    print(f"Recordings: {len(recording_info)}")
    print(f"Recording/band combinations: {len(summary)}")
    print("\nSUMMARY:")
    print(
        summary[
            [
                "source",
                "band",
                "event_count",
                "recording_duration_seconds",
                "total_event_duration_seconds",
                "event_occupancy_percent",
                "longest_event_duration_seconds",
            ]
        ].to_string(index=False)
    )

    print("\nOUTPUT FILES:")
    print(CSV_OUTPUT)
    print(JSON_OUTPUT)
    print(REPORT_OUTPUT)


if __name__ == "__main__":
    main()
