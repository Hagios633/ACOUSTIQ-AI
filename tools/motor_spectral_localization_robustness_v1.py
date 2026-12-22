from pathlib import Path

import numpy as np
import pandas as pd


ROOT = Path(__file__).resolve().parents[1]

INPUT_FILE = (
    ROOT / "results" / "motor_signature"
    / "full_recording_temporal" / "spectral_localization_v1"
    / "motor_subband_localization_pairs.csv"
)

OUTPUT_DIR = (
    ROOT / "results" / "motor_signature"
    / "full_recording_temporal" / "spectral_localization_robustness_v1"
)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

DETAIL_OUTPUT = OUTPUT_DIR / "motor_localization_event_robustness.csv"
SUMMARY_OUTPUT = OUTPUT_DIR / "motor_localization_robustness_summary.csv"
LOO_OUTPUT = OUTPUT_DIR / "motor_localization_leave_one_out.csv"
REPORT_OUTPUT = OUTPUT_DIR / "motor_localization_robustness_report.txt"

TARGET_METRICS = [
    "1000_1250_hz_energy_share_percent",
    "1250_1500_hz_energy_share_percent",
]


def main():
    print("=" * 72)
    print("ACOUSTIQ AI - SPECTRAL LOCALIZATION ROBUSTNESS V1")
    print("EVENT-LEVEL AND LEAVE-ONE-OUT ANALYSIS")
    print("=" * 72)

    if not INPUT_FILE.exists():
        raise FileNotFoundError(INPUT_FILE)

    df = pd.read_csv(INPUT_FILE)

    required = {
        "event_number",
        "control_region",
        "metric",
        "event_value",
        "control_value",
        "absolute_delta_percentage_points",
    }

    missing = required - set(df.columns)
    if missing:
        raise ValueError(
            f"Input file is missing columns: {sorted(missing)}"
        )

    selected = df[df["metric"].isin(TARGET_METRICS)].copy()

    if selected.empty:
        raise ValueError("No target sub-band comparisons found.")

    for column in [
        "event_value",
        "control_value",
        "absolute_delta_percentage_points",
    ]:
        selected[column] = pd.to_numeric(
            selected[column],
            errors="coerce",
        )

    selected = selected.dropna(
        subset=[
            "event_value",
            "control_value",
            "absolute_delta_percentage_points",
        ]
    )

    rows = []

    for (event_number, region), group in selected.groupby(
        ["event_number", "control_region"]
    ):
        metrics_found = set(group["metric"])

        if not set(TARGET_METRICS).issubset(metrics_found):
            continue

        event_share = float(group["event_value"].sum())
        control_share = float(group["control_value"].sum())
        delta = event_share - control_share

        component_deltas = dict(
            zip(
                group["metric"],
                group["absolute_delta_percentage_points"],
            )
        )

        rows.append({
            "event_number": int(event_number),
            "control_region": str(region),
            "event_combined_1000_1500_share_percent": event_share,
            "control_combined_1000_1500_share_percent": control_share,
            "event_minus_control_percentage_points": delta,
            "1000_1250_delta_pp": float(
                component_deltas[TARGET_METRICS[0]]
            ),
            "1250_1500_delta_pp": float(
                component_deltas[TARGET_METRICS[1]]
            ),
            "direction": (
                "positive" if delta > 0
                else "negative" if delta < 0
                else "zero"
            ),
        })

    detail_df = pd.DataFrame(rows)

    if detail_df.empty:
        raise ValueError("No complete combined sub-band pairs found.")

    detail_df = detail_df.sort_values(
        ["control_region", "event_number"]
    )

    detail_df.to_csv(DETAIL_OUTPUT, index=False)

    summary_rows = []
    loo_rows = []

    for region, group in detail_df.groupby("control_region"):
        deltas = group[
            "event_minus_control_percentage_points"
        ].to_numpy(dtype=float)

        summary_rows.append({
            "control_region": region,
            "valid_events": len(deltas),
            "median_delta_pp": float(np.median(deltas)),
            "mean_delta_pp": float(np.mean(deltas)),
            "minimum_delta_pp": float(np.min(deltas)),
            "maximum_delta_pp": float(np.max(deltas)),
            "positive_events": int(np.sum(deltas > 0)),
            "negative_events": int(np.sum(deltas < 0)),
            "zero_events": int(np.sum(deltas == 0)),
        })

        for index, row in group.reset_index(drop=True).iterrows():
            remaining = np.delete(deltas, index)

            loo_rows.append({
                "control_region": region,
                "excluded_event_number": int(row["event_number"]),
                "remaining_events": len(remaining),
                "leave_one_out_median_delta_pp": (
                    float(np.median(remaining))
                    if len(remaining) else None
                ),
                "leave_one_out_mean_delta_pp": (
                    float(np.mean(remaining))
                    if len(remaining) else None
                ),
                "median_remains_positive": (
                    bool(np.median(remaining) > 0)
                    if len(remaining) else None
                ),
            })

    summary_df = pd.DataFrame(summary_rows)
    loo_df = pd.DataFrame(loo_rows)

    summary_df.to_csv(SUMMARY_OUTPUT, index=False)
    loo_df.to_csv(LOO_OUTPUT, index=False)

    report = [
        "ACOUSTIQ AI - SPECTRAL LOCALIZATION ROBUSTNESS V1",
        "=" * 72,
        "",
        "PURPOSE",
        "-" * 72,
        "Tests whether the 1000-1500 Hz energy-share increase is",
        "consistent across individual events and robust to removing",
        "one event at a time.",
        "",
        "METHOD",
        "-" * 72,
        "Combined share = 1000-1250 Hz share + 1250-1500 Hz share.",
        "Each event is compared with its existing V2-approved control.",
        "Leave-one-out analysis recalculates the median after excluding",
        "each event in turn.",
        "",
        "EVENT-LEVEL RESULTS",
        "-" * 72,
        detail_df.to_string(index=False),
        "",
        "REGION SUMMARY",
        "-" * 72,
        summary_df.to_string(index=False),
        "",
        "LEAVE-ONE-OUT SENSITIVITY",
        "-" * 72,
        loo_df.to_string(index=False),
        "",
        "INTERPRETATION LIMITATIONS",
        "-" * 72,
        "This is a sensitivity analysis of the same recording and",
        "the same selected events, not independent validation.",
        "The small number of events limits statistical certainty.",
        "A positive energy-share change does not identify a physical",
        "fault source or establish a bearing diagnosis.",
    ]

    REPORT_OUTPUT.write_text(
        "\n".join(report),
        encoding="utf-8",
    )

    print("\nEVENT-LEVEL RESULTS")
    print("=" * 72)
    print(detail_df.to_string(index=False))

    print("\nREGION SUMMARY")
    print("=" * 72)
    print(summary_df.to_string(index=False))

    print("\nLEAVE-ONE-OUT SENSITIVITY")
    print("=" * 72)
    print(loo_df.to_string(index=False))

    print("\nOUTPUT FILES")
    print(DETAIL_OUTPUT)
    print(SUMMARY_OUTPUT)
    print(LOO_OUTPUT)
    print(REPORT_OUTPUT)

    print("\nROBUSTNESS ANALYSIS COMPLETED")


if __name__ == "__main__":
    main()
