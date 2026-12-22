#
from pathlib import Path
import csv
import sys
import subprocess

import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

from scipy import signal
from scipy.signal import hilbert
from scipy import stats

import pandas as pd
import imageio_ffmpeg


# ============================================================
# ACOUSTIQ AI - MOTOR OUTLIER INSPECTION V2
# Reproduces original field analyzer calculations.
# Exploratory acoustic inspection, NOT a fault diagnosis.
# ============================================================

ROOT = Path(__file__).resolve().parents[1]

OUTPUT = (
    ROOT
    / "results"
    / "motor_signature"
    / "outlier_inspection"
)

SOURCE_CSV = (
    ROOT
    / "results"
    / "field_motor"
    / "motor_segments.csv"
)

SAMPLE_RATE = 16000

FRAME_SECONDS = 2
HOP_SECONDS = 1

FRAME_LENGTH = SAMPLE_RATE * FRAME_SECONDS

BANDS = {
    "low_20_250": (20, 250),
    "mid_250_1000": (250, 1000),
    "upper_1000_2500": (1000, 2500),
    "high_2500_7500": (2500, 7500),
}

RECORDINGS = [
    {
        "condition": "healthy",
        "file": (
            ROOT
            / "data"
            / "field_recordings"
            / "healthy"
            / "good motor.m4a"
        ),
        "segments": [27, 28],
    },
    {
        "condition": "faulty",
        "file": (
            ROOT
            / "data"
            / "field_recordings"
            / "faulty"
            / "faulty_30kw_drive_bearing.m4a"
        ),
        "segments": [0],
    },
]


# ============================================================
# VALIDATION
# ============================================================

def validate_inputs():
    OUTPUT.mkdir(parents=True, exist_ok=True)

    required = [SOURCE_CSV]

    for item in RECORDINGS:
        required.append(item["file"])

    missing = [
        str(path)
        for path in required
        if not path.is_file()
    ]

    if missing:
        raise FileNotFoundError(
            "Required files are missing:\n"
            + "\n".join(missing)
        )


# ============================================================
# AUDIO DECODING
# ============================================================

def decode_audio(path):
    """Decode M4A into mono float32 audio at 16 kHz."""

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()

    command = [
        ffmpeg,
        "-v", "error",
        "-i", str(path),
        "-f", "f32le",
        "-acodec", "pcm_f32le",
        "-ac", "1",
        "-ar", str(SAMPLE_RATE),
        "pipe:1",
    ]

    result = subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )

    if result.returncode != 0:
        raise RuntimeError(
            f"Audio decoding failed: {path.name}\n"
            + result.stderr.decode(
                "utf-8",
                errors="replace",
            )
        )

    audio = np.frombuffer(
        result.stdout,
        dtype=np.float32,
    ).copy()

    if audio.size == 0:
        raise ValueError(
            f"No audio samples decoded: {path.name}"
        )

    return np.nan_to_num(audio)


# ============================================================
# ORIGINAL BAND POWER CALCULATION
# ============================================================

def calculate_band_power(
    frequencies,
    power,
    low,
    high,
):
    mask = (
        (frequencies >= low)
        & (frequencies < high)
    )

    if np.count_nonzero(mask) < 2:
        return 0.0

    return float(
        np.trapezoid(
            power[mask],
            frequencies[mask],
        )
    )


# ============================================================
# ORIGINAL FEATURE EXTRACTION
# Matches analyze_field_recordings.py
# ============================================================

def analyze_frame(frame):
    frame = np.asarray(
        frame,
        dtype=np.float64,
    )

    # Original analyzer removes DC offset.
    frame = frame - np.mean(frame)

    rms = float(
        np.sqrt(np.mean(frame ** 2))
    )

    peak = float(
        np.max(np.abs(frame))
    )

    crest_factor = (
        peak / (rms + 1e-12)
    )

    rms_db = (
        20 * np.log10(rms + 1e-12)
    )

    raw_kurtosis = float(
        stats.kurtosis(
            frame,
            fisher=False,
        )
    )

    # Original Welch configuration.
    frequencies, power = signal.welch(
        frame,
        fs=SAMPLE_RATE,
        nperseg=min(4096, len(frame)),
        scaling="density",
    )

    total_power = calculate_band_power(
        frequencies,
        power,
        20,
        7500,
    )

    total_power = max(
        total_power,
        1e-15,
    )

    band_percentages = {}

    for name, (low, high) in BANDS.items():

        band_power = calculate_band_power(
            frequencies,
            power,
            low,
            high,
        )

        band_percentages[name] = float(
            100.0 * band_power / total_power
        )

    # Original spectral centroid calculation.
    centroid = float(
        np.sum(frequencies * power)
        / (np.sum(power) + 1e-15)
    )

    # Original high-frequency envelope processing.
    sos = signal.butter(
        4,
        [2500, 7500],
        btype="bandpass",
        fs=SAMPLE_RATE,
        output="sos",
    )

    try:
        filtered = signal.sosfiltfilt(
            sos,
            frame,
        )

        envelope = np.abs(
            hilbert(filtered)
        )

        envelope = (
            envelope - np.mean(envelope)
        )

        # Original envelope Welch configuration.
        env_frequencies, env_power = signal.welch(
            envelope,
            fs=SAMPLE_RATE,
            nperseg=min(2048, len(envelope)),
            scaling="density",
        )

        env_mask = (
            (env_frequencies >= 5)
            & (env_frequencies <= 500)
        )

        if np.any(env_mask):

            selected_freq = (
                env_frequencies[env_mask]
            )

            selected_power = (
                env_power[env_mask]
            )

            peak_index = int(
                np.argmax(selected_power)
            )

            envelope_peak_frequency = float(
                selected_freq[peak_index]
            )

            envelope_peak_ratio_db = float(
                10 * np.log10(
                    (
                        selected_power[peak_index]
                        + 1e-15
                    )
                    /
                    (
                        np.median(selected_power)
                        + 1e-15
                    )
                )
            )

        else:
            envelope_peak_frequency = 0.0
            envelope_peak_ratio_db = 0.0

    except ValueError:
        filtered = np.zeros_like(frame)
        envelope = np.zeros_like(frame)

        env_frequencies = np.array([])
        env_power = np.array([])

        envelope_peak_frequency = 0.0
        envelope_peak_ratio_db = 0.0

    features = {
        "rms": rms,
        "rms_db": float(rms_db),
        "peak": peak,
        "crest_factor": float(crest_factor),
        "kurtosis": raw_kurtosis,
        "spectral_centroid_hz": centroid,
        **band_percentages,
        "hf_envelope_peak_hz": envelope_peak_frequency,
        "hf_envelope_peak_ratio_db": envelope_peak_ratio_db,
    }

    return (
        features,
        frequencies,
        power,
        filtered,
        envelope,
        env_frequencies,
        env_power,
    )


# ============================================================
# ORIGINAL SEGMENT SELECTION
# ============================================================

def get_segment(audio, segment_number):

    start_sample = (
        segment_number
        * HOP_SECONDS
        * SAMPLE_RATE
    )

    end_sample = (
        start_sample
        + FRAME_LENGTH
    )

    segment = audio[
        start_sample:end_sample
    ]

    if len(segment) != FRAME_LENGTH:
        raise ValueError(
            f"Segment {segment_number} is incomplete."
        )

    start_seconds = (
        start_sample / SAMPLE_RATE
    )

    return (
        segment,
        start_seconds,
    )


# ============================================================
# LOAD ORIGINAL CSV VALUES
# ============================================================

def load_original_csv():

    df = pd.read_csv(SOURCE_CSV)

    required = [
        "source",
        "condition",
        "scenario",
        "segment",
        "start_seconds",
        "rms",
        "rms_db",
        "crest_factor",
        "kurtosis",
        "spectral_centroid_hz",
        "low_20_250",
        "mid_250_1000",
        "upper_1000_2500",
        "high_2500_7500",
        "hf_envelope_peak_hz",
        "hf_envelope_peak_ratio_db",
    ]

    missing = [
        column
        for column in required
        if column not in df.columns
    ]

    if missing:
        raise ValueError(
            "Original CSV is missing columns: "
            + ", ".join(missing)
        )

    df["condition"] = (
        df["condition"]
        .astype(str)
        .str.strip()
        .str.lower()
    )

    df["scenario"] = (
        df["scenario"]
        .astype(str)
        .str.strip()
        .str.lower()
    )

    df = df[
        (df["scenario"] == "original")
        & (
            df["condition"].isin(
                ["healthy", "faulty"]
            )
        )
    ].copy()

    return df


# ============================================================
# COMPARE REPRODUCED FEATURES WITH ORIGINAL CSV
# ============================================================

def compare_with_original(
    inspected,
    original_df,
):

    comparison_rows = []

    feature_names = [
        "rms",
        "rms_db",
        "crest_factor",
        "kurtosis",
        "spectral_centroid_hz",
        "low_20_250",
        "mid_250_1000",
        "upper_1000_2500",
        "high_2500_7500",
        "hf_envelope_peak_hz",
        "hf_envelope_peak_ratio_db",
    ]

    print("\nORIGINAL CSV REPRODUCTION CHECK")
    print("=" * 75)

    for item in inspected:

        match = original_df[
            (original_df["source"] == item["source"])
            & (
                original_df["condition"]
                == item["condition"]
            )
            & (
                original_df["scenario"]
                == "original"
            )
            & (
                original_df["segment"]
                == item["segment"]
            )
        ]

        if match.empty:

            print(
                f"WARNING: No original CSV match for "
                f"{item['source']} segment {item['segment']}"
            )

            continue

        original = match.iloc[0]

        reproduced = item["features"]

        for feature in feature_names:

            original_value = float(
                original[feature]
            )

            reproduced_value = float(
                reproduced[feature]
            )

            difference = (
                reproduced_value - original_value
            )

            comparison_rows.append({
                "condition": item["condition"],
                "source": item["source"],
                "segment": item["segment"],
                "feature": feature,
                "original_csv": original_value,
                "reproduced": reproduced_value,
                "difference": difference,
            })

        print(
            f"\n{item['condition'].upper()} "
            f"{item['source']} "
            f"segment {item['segment']}"
        )

        for feature in [
            "spectral_centroid_hz",
            "upper_1000_2500",
            "high_2500_7500",
            "hf_envelope_peak_hz",
            "hf_envelope_peak_ratio_db",
        ]:

            original_value = float(
                original[feature]
            )

            reproduced_value = float(
                reproduced[feature]
            )

            difference = (
                reproduced_value - original_value
            )

            print(
                f"  {feature:32} "
                f"CSV={original_value:12.6f} "
                f"NEW={reproduced_value:12.6f} "
                f"DIFF={difference:+12.6f}"
            )

    output = (
        OUTPUT
        / "original_feature_reproduction_check.csv"
    )

    if comparison_rows:

        with output.open(
            "w",
            newline="",
            encoding="utf-8",
        ) as f:

            writer = csv.DictWriter(
                f,
                fieldnames=list(
                    comparison_rows[0].keys()
                ),
            )

            writer.writeheader()
            writer.writerows(comparison_rows)

        print(
            "\nReproduction comparison saved:",
            output,
        )

    return comparison_rows


# ============================================================
# WAVEFORM PLOT
# ============================================================

def create_waveform_plot(inspected):

    fig, axes = plt.subplots(
        len(inspected),
        1,
        figsize=(13, 3 * len(inspected)),
        squeeze=False,
    )

    for ax, item in zip(
        axes[:, 0],
        inspected,
    ):

        audio = item["audio"]

        time = (
            np.arange(len(audio))
            / SAMPLE_RATE
        )

        ax.plot(
            time,
            audio,
            linewidth=0.55,
        )

        ax.set_title(
            f"{item['condition'].upper()} "
            f"{item['source']} "
            f"segment {item['segment']}"
        )

        ax.set_xlabel(
            "Time within segment (seconds)"
        )

        ax.set_ylabel("Amplitude")
        ax.grid(True, alpha=0.3)

    fig.tight_layout()

    fig.savefig(
        OUTPUT / "outlier_waveforms.png",
        dpi=150,
    )

    plt.close(fig)


# ============================================================
# FREQUENCY SPECTRUM PLOT
# ============================================================

def create_spectrum_plot(inspected):

    fig, axes = plt.subplots(
        len(inspected),
        1,
        figsize=(13, 3.5 * len(inspected)),
        squeeze=False,
    )

    for ax, item in zip(
        axes[:, 0],
        inspected,
    ):

        frequencies = item["frequencies"]
        power = item["power"]

        mask = (
            (frequencies >= 20)
            & (frequencies <= 7500)
        )

        power_db = 10 * np.log10(
            np.maximum(power, 1e-15)
        )

        ax.plot(
            frequencies[mask],
            power_db[mask],
            linewidth=0.8,
        )

        for boundary in [
            250,
            1000,
            2500,
        ]:

            ax.axvline(
                boundary,
                linestyle="--",
                alpha=0.5,
            )

        ax.set_title(
            f"{item['condition'].upper()} "
            f"spectrum - segment {item['segment']}"
        )

        ax.set_xlabel("Frequency (Hz)")
        ax.set_ylabel("PSD (dB/Hz)")
        ax.grid(True, alpha=0.3)

    fig.tight_layout()

    fig.savefig(
        OUTPUT / "outlier_spectra.png",
        dpi=150,
    )

    plt.close(fig)


# ============================================================
# SPECTROGRAM PLOT
# ============================================================

def create_spectrogram_plot(inspected):

    fig, axes = plt.subplots(
        len(inspected),
        1,
        figsize=(13, 3.5 * len(inspected)),
        squeeze=False,
    )

    for ax, item in zip(
        axes[:, 0],
        inspected,
    ):

        ax.specgram(
            item["audio"],
            NFFT=1024,
            Fs=SAMPLE_RATE,
            noverlap=768,
            cmap="viridis",
        )

        ax.set_ylim(0, 7500)

        ax.set_title(
            f"{item['condition'].upper()} "
            f"spectrogram - segment {item['segment']}"
        )

        ax.set_xlabel(
            "Time within segment (seconds)"
        )

        ax.set_ylabel("Frequency (Hz)")

    fig.tight_layout()

    fig.savefig(
        OUTPUT / "outlier_spectrograms.png",
        dpi=150,
    )

    plt.close(fig)


# ============================================================
# ENVELOPE SPECTRUM PLOT
# ============================================================

def create_envelope_plot(inspected):

    fig, axes = plt.subplots(
        len(inspected),
        1,
        figsize=(13, 3 * len(inspected)),
        squeeze=False,
    )

    for ax, item in zip(
        axes[:, 0],
        inspected,
    ):

        frequencies = item["env_frequencies"]
        power = item["env_power"]

        if len(frequencies):

            ax.plot(
                frequencies,
                10 * np.log10(
                    np.maximum(power, 1e-15)
                ),
            )

        ax.set_xlim(0, 500)

        ax.set_title(
            f"Envelope spectrum - "
            f"{item['condition']} "
            f"segment {item['segment']}"
        )

        ax.set_xlabel(
            "Envelope frequency (Hz)"
        )

        ax.set_ylabel("Power (dB)")
        ax.grid(True, alpha=0.3)

    fig.tight_layout()

    fig.savefig(
        OUTPUT / "outlier_envelope_spectra.png",
        dpi=150,
    )

    plt.close(fig)


# ============================================================
# EXPORT FEATURE REPORT
# ============================================================

def export_feature_report(inspected):

    fields = [
        "condition",
        "source",
        "segment",
        "start_seconds",
        "rms",
        "rms_db",
        "peak",
        "crest_factor",
        "kurtosis",
        "spectral_centroid_hz",
        *BANDS.keys(),
        "hf_envelope_peak_hz",
        "hf_envelope_peak_ratio_db",
    ]

    output = (
        OUTPUT
        / "outlier_feature_report.csv"
    )

    with output.open(
        "w",
        newline="",
        encoding="utf-8",
    ) as f:

        writer = csv.DictWriter(
            f,
            fieldnames=fields,
        )

        writer.writeheader()

        for item in inspected:

            row = {
                "condition": item["condition"],
                "source": item["source"],
                "segment": item["segment"],
                "start_seconds": item["start_seconds"],
                **item["features"],
            }

            writer.writerow(row)

    return output


# ============================================================
# TEXT SUMMARY
# ============================================================

def export_summary(inspected):

    output = (
        OUTPUT
        / "inspection_summary.txt"
    )

    with output.open(
        "w",
        encoding="utf-8",
    ) as f:

        f.write(
            "ACOUSTIQ AI - MOTOR OUTLIER INSPECTION V2\n"
        )

        f.write(
            "Original field analyzer feature calculations reproduced.\n"
        )

        f.write(
            "Exploratory analysis, not a fault diagnosis.\n\n"
        )

        for item in inspected:

            f.write(
                f"{item['condition'].upper()} | "
                f"{item['source']} | "
                f"segment {item['segment']} | "
                f"{item['start_seconds']}-"
                f"{item['start_seconds'] + FRAME_SECONDS}s\n"
            )

            for feature, value in (
                item["features"].items()
            ):

                f.write(
                    f"  {feature}: {value:.8f}\n"
                )

            f.write("\n")

        f.write(
            "Envelope frequency resolution follows the original "
            "2048-sample Welch configuration.\n"
        )

        f.write(
            "Envelope peaks near the 5 Hz lower boundary are "
            "not confirmed bearing frequencies.\n"
        )

    return output


# ============================================================
# MAIN
# ============================================================

def main():

    print("\n" + "=" * 65)
    print("ACOUSTIQ AI - MOTOR OUTLIER INSPECTION V2")
    print("=" * 65)

    validate_inputs()

    inspected = []

    # Load each recording and inspect requested windows.
    for item in RECORDINGS:

        path = item["file"]

        print(f"\nDecoding: {path.name}")

        audio = decode_audio(path)

        print(
            f"Duration: "
            f"{len(audio) / SAMPLE_RATE:.2f} seconds"
        )

        for segment_number in item["segments"]:

            segment, start = get_segment(
                audio,
                segment_number,
            )

            (
                features,
                frequencies,
                power,
                filtered,
                envelope,
                env_frequencies,
                env_power,
            ) = analyze_frame(segment)

            inspected.append({
                "condition": item["condition"],
                "source": path.name,
                "segment": segment_number,
                "start_seconds": start,
                "audio": segment,
                "features": features,
                "frequencies": frequencies,
                "power": power,
                "filtered": filtered,
                "envelope": envelope,
                "env_frequencies": env_frequencies,
                "env_power": env_power,
            })

            print(
                f"  Analysed {item['condition']} "
                f"segment {segment_number} "
                f"({start}-{start + FRAME_SECONDS}s)"
            )

    # Compare against original field analyzer CSV.
    print("\nLoading original feature CSV...")

    original_df = load_original_csv()

    comparison_rows = compare_with_original(
        inspected,
        original_df,
    )

    # Generate diagnostic plots.
    print("\nGenerating diagnostic plots...")

    create_waveform_plot(inspected)
    create_spectrum_plot(inspected)
    create_spectrogram_plot(inspected)
    create_envelope_plot(inspected)

    # Export numerical reports.
    print("\nExporting reports...")

    feature_report = export_feature_report(
        inspected
    )

    summary = export_summary(
        inspected
    )

    print("\n" + "=" * 65)
    print("INSPECTION COMPLETED")
    print("=" * 65)

    print("\nOutput folder:")
    print(OUTPUT)

    print("\nGenerated files:")

    for name in [
        "outlier_waveforms.png",
        "outlier_spectra.png",
        "outlier_spectrograms.png",
        "outlier_envelope_spectra.png",
        "outlier_feature_report.csv",
        "inspection_summary.txt",
        "original_feature_reproduction_check.csv",
    ]:

        path = OUTPUT / name

        if path.exists():
            print(" ", name)

    if not comparison_rows:
        print(
            "\nWARNING: No original CSV feature comparisons "
            "were produced."
        )

    print(
        "\nIMPORTANT: This analysis is exploratory. "
        "It does not establish a bearing diagnosis."
    )


if __name__ == "__main__":

    try:
        main()

    except Exception as exc:

        print(
            f"\nINSPECTION FAILED: {exc}"
        )

        raise
