from pathlib import Path
from io import BytesIO
import json
import subprocess

import numpy as np
import pandas as pd
import soundfile as sf
import matplotlib.pyplot as plt
import imageio_ffmpeg

from scipy.signal import butter, sosfiltfilt


ROOT = Path(__file__).resolve().parent.parent

DATA = ROOT / "results" / "field_motor" / "motor_segments.csv"

RECORDINGS = [
    (
        "good motor.m4a",
        "healthy",
        ROOT / "data/field_recordings/healthy/good motor.m4a",
    ),
    (
        "good motor1.m4a",
        "healthy",
        ROOT / "data/field_recordings/healthy/good motor1.m4a",
    ),
    (
        "faulty_30kw_drive_bearing.m4a",
        "faulty",
        ROOT / "data/field_recordings/faulty/faulty_30kw_drive_bearing.m4a",
    ),
]

FEATURE_MAP = {
    "upper_1000_2500": "upper_1000_2500",
    "high_2500_7500": "high_2500_7500",
    "envelope_ratio_db": "hf_envelope_peak_ratio_db",
    "centroid": "spectral_centroid_hz",
}

WEIGHTS = {
    "upper_1000_2500": 0.45,
    "high_2500_7500": 0.25,
    "envelope_ratio_db": 0.20,
    "centroid": 0.10,
}

FEATURE_FLOORS = {
    "upper_1000_2500": 0.5,
    "high_2500_7500": 0.5,
    "envelope_ratio_db": 0.5,
    "centroid": 50.0,
}

RATE = 16000
WINDOW = 1600
HOP = 400

MAX_GAP = 4
MIN_EVENT = 4

OUT = ROOT / "results" / "integrated_motor_assessment_v1"
OUT.mkdir(parents=True, exist_ok=True)


def median_absolute_deviation(values):
    values = np.asarray(values, dtype=float)
    median = np.median(values)
    return float(np.median(np.abs(values - median)))


def robust_sigma(values):
    values = np.asarray(values, dtype=float)
    values = values[np.isfinite(values)]

    if not len(values):
        return 0.0

    return 1.4826 * median_absolute_deviation(values)


def decode_audio(path):
    command = [
        imageio_ffmpeg.get_ffmpeg_exe(),
        "-v", "error",
        "-i", str(path),
        "-vn",
        "-ac", "1",
        "-ar", str(RATE),
        "-f", "wav",
        "pipe:1",
    ]

    result = subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=True,
    )

    audio, sample_rate = sf.read(
        BytesIO(result.stdout),
        dtype="float32",
    )

    if audio.ndim > 1:
        audio = np.mean(audio, axis=1)

    if sample_rate != RATE:
        raise ValueError(
            f"Unexpected sample rate for {path.name}: {sample_rate}"
        )

    return np.asarray(audio, dtype=np.float64)


def filtered_rms(audio, low, high):
    sos = butter(
        4,
        [low, high],
        btype="bandpass",
        fs=RATE,
        output="sos",
    )

    filtered = sosfiltfilt(sos, audio)

    if len(filtered) < WINDOW:
        return np.array([], dtype=float)

    starts = np.arange(
        0,
        len(filtered) - WINDOW + 1,
        HOP,
    )

    return np.asarray([
        np.sqrt(np.mean(filtered[i:i + WINDOW] ** 2))
        for i in starts
    ])


def normalized_profile(audio):
    band = filtered_rms(audio, 1000, 1250)
    broadband = filtered_rms(audio, 20, 7500)

    count = min(len(band), len(broadband))

    if not count:
        return np.array([], dtype=float)

    return (
        band[:count]
        / np.maximum(broadband[:count], 1e-12)
    )


def find_events(values, threshold):
    active = values > threshold

    groups = []
    start = None
    previous = None

    for index, is_active in enumerate(active):
        if is_active:
            if start is None:
                start = index

            elif index - previous > MAX_GAP + 1:
                groups.append((start, previous))
                start = index

            previous = index

    if start is not None:
        groups.append((start, previous))

    events = []

    for first, last in groups:
        if last - first + 1 < MIN_EVENT:
            continue

        events.append({
            "start_seconds": round(
                first * HOP / RATE, 3
            ),
            "end_seconds": round(
                (last * HOP + WINDOW) / RATE, 3
            ),
            "duration_seconds": round(
                ((last - first) * HOP + WINDOW) / RATE, 3
            ),
            "peak_normalized_rms": float(
                np.max(values[first:last + 1])
            ),
        })

    return events


def group_recordings(df):
    groups = {}

    for source, group in df.groupby("source"):
        name = str(source)

        conditions = group["condition"].unique()

        if len(conditions) != 1:
            raise ValueError(
                f"Recording {name} has inconsistent condition labels."
            )

        groups[name] = {
            "condition": str(conditions[0]),
            "rows": group.copy(),
        }

    return groups


def build_healthy_baseline(groups):
    healthy_groups = {
        name: item
        for name, item in groups.items()
        if item["condition"] == "healthy"
    }

    if len(healthy_groups) < 2:
        raise ValueError(
            "At least two healthy recordings are required."
        )

    baseline = {}

    for feature in FEATURE_MAP:
        recording_medians = {}
        recording_mads = []

        for name, item in healthy_groups.items():
            values = item["rows"][feature].to_numpy(dtype=float)

            recording_medians[name] = float(
                np.median(values)
            )

            recording_mads.append(
                median_absolute_deviation(values)
            )

        median_values = list(recording_medians.values())

        reference = float(np.median(median_values))

        within_scale = (
            1.4826 * float(np.median(recording_mads))
        )

        between_scale = (
            max(median_values) - min(median_values)
        ) / 2.0

        scale = max(
            within_scale,
            between_scale,
            FEATURE_FLOORS[feature],
        )

        baseline[feature] = {
            "reference": reference,
            "median": reference,
            "scale": float(scale),
            "healthy_recording_medians": recording_medians,
            "within_recording_scale": float(within_scale),
            "between_recording_scale": float(between_scale),
            "feature_floor": FEATURE_FLOORS[feature],
            "source_column": FEATURE_MAP[feature],
        }

    return baseline, healthy_groups


def calculate_anomaly_scores(df, baseline):
    results = df.copy()

    weighted_score = np.zeros(len(results), dtype=float)

    for feature in FEATURE_MAP:
        reference = baseline[feature]["reference"]
        scale = baseline[feature]["scale"]

        deviation = (
            (results[feature] - reference) / scale
        ).clip(lower=0)

        results[feature + "_anomaly"] = deviation

        weighted_score += (
            deviation.to_numpy() * WEIGHTS[feature]
        )

    # Original Motor Signature V1.1 scoring formula.
    # This is an exploratory index, not a probability.
    results["anomaly_index"] = weighted_score * 25.0

    return results


def build_signature_scores():
    if not DATA.exists():
        raise FileNotFoundError(
            f"Missing input: {DATA}"
        )

    df = pd.read_csv(DATA)

    required = {
        "source",
        "condition",
        "scenario",
        *FEATURE_MAP.values(),
    }

    missing = required - set(df.columns)

    if missing:
        raise ValueError(
            "CSV missing required columns: "
            + ", ".join(sorted(missing))
        )

    df["condition"] = (
        df["condition"]
        .astype(str)
        .str.lower()
        .str.strip()
    )

    df["scenario"] = (
        df["scenario"]
        .astype(str)
        .str.lower()
        .str.strip()
    )

    # Preserve the original V1.1 selection:
    # original recordings only, healthy and faulty.
    df = df[
        (df["scenario"] == "original")
        & df["condition"].isin(["healthy", "faulty"])
    ].copy()

    if df.empty:
        raise ValueError(
            "No original healthy/faulty segments were found."
        )

    # Map actual CSV columns to the original V1.1 feature names.
    for feature, column in FEATURE_MAP.items():
        df[feature] = pd.to_numeric(
            df[column],
            errors="coerce",
        )

        if df[feature].isna().any():
            raise ValueError(
                f"Missing or non-numeric values in feature: {column}"
            )

    groups = group_recordings(df)

    baseline, healthy_groups = build_healthy_baseline(groups)

    # Critical correction:
    # Score individual segments first, not recording median features.
    segment_scores = calculate_anomaly_scores(
        df,
        baseline,
    )

    # Aggregate individual segment scores by recording.
    recording_rows = []

    for source, group in segment_scores.groupby("source"):
        condition = str(group["condition"].iloc[0])

        row = {
            "source": str(source),
            "condition": condition,
            "segment_count": int(len(group)),
            "motor_signature_anomaly_index": float(
                group["anomaly_index"].median()
            ),
            "motor_signature_anomaly_p90": float(
                group["anomaly_index"].quantile(0.90)
            ),
            "motor_signature_anomaly_max": float(
                group["anomaly_index"].max()
            ),
        }

        for feature in FEATURE_MAP:
            row[feature] = float(
                group[feature].median()
            )

        recording_rows.append(row)

    recordings = pd.DataFrame(recording_rows)

    if len(recordings) != len(groups):
        raise RuntimeError(
            "Recording aggregation count does not match source groups."
        )

    return recordings, baseline, segment_scores


def main():
    print()
    print("ACOUSTIQ AI - INTEGRATED MOTOR ASSESSMENT V1.1")
    print("=" * 58)

    signature, baseline, segment_scores = (
        build_signature_scores()
    )

    print(
        f"\nMotor Signature segments scored: {len(segment_scores)}"
    )

    print(
        "Motor Signature method: original V1.1 "
        "segment-level scoring and recording-level median."
    )

    profiles = {}
    healthy_profiles = []

    for source, condition, path in RECORDINGS:
        if not path.exists():
            raise FileNotFoundError(
                f"Recording not found: {path}"
            )

        print(f"\nAnalysing audio: {source}")

        audio = decode_audio(path)
        profile = normalized_profile(audio)

        if not len(profile):
            raise ValueError(
                f"Empty temporal profile: {source}"
            )

        profiles[source] = profile

        if condition == "healthy":
            healthy_profiles.append(profile)

    pooled = np.concatenate(healthy_profiles)

    median = float(np.median(pooled))
    sigma = robust_sigma(pooled)
    threshold = median + 3.0 * sigma

    print("\nNormalized 1,000-1,250 Hz temporal threshold")
    print(f"Healthy median: {median:.8f}")
    print(f"Robust sigma:   {sigma:.8f}")
    print(f"Threshold:      {threshold:.8f}")

    temporal_rows = []
    event_rows = []

    for source, condition, _ in RECORDINGS:
        profile = profiles[source]

        events = find_events(
            profile,
            threshold,
        )

        duration = len(profile) * HOP / RATE

        event_duration = sum(
            event["duration_seconds"]
            for event in events
        )

        occupancy = (
            100.0 * event_duration / duration
            if duration
            else 0.0
        )

        temporal_rows.append({
            "source": source,
            "condition": condition,
            "profile_windows": len(profile),
            "recording_duration_seconds": round(
                duration, 3
            ),
            "temporal_event_count": len(events),
            "temporal_event_duration_seconds": round(
                event_duration, 3
            ),
            "temporal_occupancy_percent": round(
                occupancy, 3
            ),
            "longest_event_seconds": max(
                (
                    event["duration_seconds"]
                    for event in events
                ),
                default=0.0,
            ),
            "normalized_temporal_threshold": threshold,
        })

        for number, event in enumerate(events, 1):
            event_rows.append({
                "source": source,
                "condition": condition,
                "event_number": number,
                **event,
            })

    temporal = pd.DataFrame(temporal_rows)

    combined = signature.merge(
        temporal,
        on=["source", "condition"],
        how="outer",
        validate="one_to_one",
    )

    healthy_scores = combined.loc[
        combined["condition"] == "healthy",
        "motor_signature_anomaly_index",
    ].dropna()

    healthy_occupancy = combined.loc[
        combined["condition"] == "healthy",
        "temporal_occupancy_percent",
    ].dropna()

    if healthy_scores.empty or healthy_occupancy.empty:
        raise ValueError(
            "Unable to construct healthy evidence reference."
        )

    max_score = float(healthy_scores.max())
    max_occupancy = float(healthy_occupancy.max())

    assessments = []

    for _, row in combined.iterrows():
        signature_high = (
            pd.notna(row["motor_signature_anomaly_index"])
            and row["motor_signature_anomaly_index"] > max_score
        )

        temporal_high = (
            pd.notna(row["temporal_occupancy_percent"])
            and row["temporal_occupancy_percent"] > max_occupancy
        )

        if signature_high and temporal_high:
            agreement = "Both evidence channels elevated"

        elif signature_high:
            agreement = "Motor Signature evidence elevated"

        elif temporal_high:
            agreement = "Temporal evidence elevated"

        else:
            agreement = "Neither evidence channel elevated"

        assessments.append({
            "source": row["source"],
            "condition": row["condition"],
            "signature_elevated_vs_healthy": bool(
                signature_high
            ),
            "temporal_elevated_vs_healthy": bool(
                temporal_high
            ),
            "evidence_agreement": agreement,
        })

    combined = combined.merge(
        pd.DataFrame(assessments),
        on=["source", "condition"],
        how="left",
        validate="one_to_one",
    )

    summary_path = (
        OUT / "integrated_motor_assessment.csv"
    )

    events_path = (
        OUT / "normalized_temporal_events.csv"
    )

    baseline_path = (
        OUT / "motor_signature_baseline.json"
    )

    report_path = (
        OUT / "integrated_motor_assessment_report.txt"
    )

    chart_path = (
        OUT / "integrated_motor_assessment.png"
    )

    json_path = (
        OUT / "integrated_motor_assessment.json"
    )

    combined.to_csv(
        summary_path,
        index=False,
    )

    pd.DataFrame(event_rows).to_csv(
        events_path,
        index=False,
    )

    baseline_path.write_text(
        json.dumps(baseline, indent=2),
        encoding="utf-8",
    )

    report = [
        "ACOUSTIQ AI - INTEGRATED MOTOR ASSESSMENT V1.1",
        "=" * 58,
        "",
        "STATUS: EXPERIMENTAL RESEARCH PROTOTYPE",
        "",
        "DATASET",
        "Two healthy recordings and one faulty-labelled recording.",
        "Healthy recordings form the exploratory reference set.",
        "This is not a validated diagnostic or failure probability.",
        "Recording gain mode remains unconfirmed.",
        "",
        "MOTOR SIGNATURE METHOD",
        "Original Motor Signature V1.1 feature definitions and weights.",
        "Original-scenario segments only.",
        "Healthy baseline calculated using original V1.1 logic.",
        "Individual segments scored before recording aggregation.",
        "Recording score is the median individual segment score.",
        "Anomaly index is an exploratory relative score, not a probability.",
        "",
        "TEMPORAL METHOD",
        "Normalized 1,000-1,250 Hz RMS / 20-7,500 Hz RMS.",
        "100 ms windows, 25 ms hop, fourth-order Butterworth.",
        "Threshold: pooled healthy median + 3 robust sigma.",
        "",
        "EVIDENCE COMPARISON",
        "Each channel is compared with the maximum observed healthy value.",
        "This is an exploratory comparison, not a validated alarm threshold.",
        "",
        "RESULTS",
        "",
    ]

    for _, row in combined.iterrows():
        report.extend([
            f"Recording: {row['source']}",
            f"Condition: {row['condition']}",
            f"Original segments: {row['segment_count']}",
            (
                "Motor Signature median anomaly index: "
                f"{row['motor_signature_anomaly_index']:.3f}"
            ),
            (
                "Motor Signature 90th percentile: "
                f"{row['motor_signature_anomaly_p90']:.3f}"
            ),
            f"Temporal events: {row['temporal_event_count']}",
            (
                "Temporal occupancy: "
                f"{row['temporal_occupancy_percent']:.3f}%"
            ),
            f"Evidence comparison: {row['evidence_agreement']}",
            "",
        ])

    report.extend([
        "LIMITATIONS",
        "Only two healthy and one faulty-labelled original recordings exist.",
        "No general operating threshold has been validated.",
        "No specific failed component is diagnosed.",
        "Bearing geometry and verified motor speed are unavailable.",
        "Recording gain mode remains unconfirmed.",
        "Results must not be used alone for maintenance or safety decisions.",
    ])

    report_path.write_text(
        "\n".join(report),
        encoding="utf-8",
    )

    fig, axes = plt.subplots(
        2,
        1,
        figsize=(11, 8),
    )

    labels = combined["source"].tolist()

    axes[0].bar(
        labels,
        combined["motor_signature_anomaly_index"],
    )

    axes[0].set_title(
        "Motor Signature V1.1 - Median Segment Anomaly Index"
    )

    axes[0].set_ylabel("Anomaly index")
    axes[0].tick_params(axis="x", rotation=12)
    axes[0].grid(axis="y", alpha=0.25)

    axes[1].bar(
        labels,
        combined["temporal_occupancy_percent"],
    )

    axes[1].set_title(
        "Normalized 1,000-1,250 Hz - Temporal Occupancy"
    )

    axes[1].set_ylabel("Occupancy (%)")
    axes[1].tick_params(axis="x", rotation=12)
    axes[1].grid(axis="y", alpha=0.25)

    fig.tight_layout()
    fig.savefig(
        chart_path,
        dpi=160,
    )
    plt.close(fig)

    payload = {
        "prototype": (
            "ACOUSTIQ AI Integrated Motor Assessment V1.1"
        ),
        "status": "experimental",
        "motor_signature_method": (
            "Original V1.1 segment-level scoring, "
            "aggregated by recording median."
        ),
        "temporal_method": (
            "Normalized 1000-1250 Hz RMS divided by "
            "20-7500 Hz RMS."
        ),
        "temporal_threshold": threshold,
        "healthy_reference_recordings": [
            source
            for source, condition, _ in RECORDINGS
            if condition == "healthy"
        ],
        "results": combined.astype(object).where(
            pd.notna(combined),
            None,
        ).to_dict(orient="records"),
        "limitations": [
            "Only two healthy and one faulty-labelled original recordings.",
            "Not a validated diagnostic or failure probability.",
            "Recording gain mode remains unconfirmed.",
            "No component-specific diagnosis is made.",
        ],
    }

    json_path.write_text(
        json.dumps(
            payload,
            indent=2,
            allow_nan=False,
        ),
        encoding="utf-8",
    )

    print("\nINTEGRATED RESULTS")
    print("-" * 58)

    print(
        combined[[
            "source",
            "condition",
            "segment_count",
            "motor_signature_anomaly_index",
            "motor_signature_anomaly_p90",
            "temporal_event_count",
            "temporal_occupancy_percent",
            "evidence_agreement",
        ]].to_string(index=False)
    )

    print("\nOUTPUT FILES")

    for path in [
        summary_path,
        events_path,
        baseline_path,
        report_path,
        chart_path,
        json_path,
    ]:
        print(path.relative_to(ROOT))

    print("\nIntegrated assessment V1.1 completed.")


if __name__ == "__main__":
    main()
