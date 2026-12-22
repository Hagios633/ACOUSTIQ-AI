# ACOUSTIQ AI
# Integrated Motor Assessment V1.1
## Validation Record and Baseline Freeze

**Validation date:** 22 December 2026  
**Status:** Validated for exploratory prototype development  
**Baseline:** Integrated Motor Assessment V1.1

---

## 1. Purpose

Integrated Motor Assessment V1.1 combines two independent evidence channels:

1. Motor Signature V1.1 segment-level anomaly scoring.
2. Normalized localized-band temporal analysis in the 1,000–1,250 Hz frequency range.

The objective is to assess whether both channels distinguish the available healthy recordings from the faulty-labelled recording under the recorded test conditions.

This is an experimental assessment, not a validated industrial diagnostic system.

## 2. Dataset

Three original motor recordings were analyzed:

| Recording | Label | Segments |
|---|---|---:|
| good motor.m4a | Healthy | 31 |
| good motor1.m4a | Healthy | 31 |
| faulty_30kw_drive_bearing.m4a | Faulty-labelled | 30 |
| **Total** | | **92** |

Recording conditions confirmed:

- Same camera.
- Same recording distance.
- Both motors operated without load.

Camera audio gain mode (automatic or fixed) remains unconfirmed.

The two healthy recordings and one faulty-labelled recording are the available dataset. The results must not be generalized to other motors or operating conditions without further validation.

## 3. Motor Signature V1.1

The integrated implementation reproduces the original Motor Signature V1.1 scoring method.

### Features and weights

| Feature | Weight |
|---|---:|
| Upper-band energy, 1,000–2,500 Hz | 0.45 |
| High-band energy, 2,500–7,500 Hz | 0.25 |
| High-frequency envelope ratio | 0.20 |
| Spectral centroid | 0.10 |

The original scoring method uses:

- Separate healthy recording medians.
- Robust within-recording scale.
- Between-recording spread.
- Feature-specific minimum scale floors.
- Per-segment anomaly scoring.
- Recording-level median aggregation.

The anomaly index is an exploratory score, not a fault probability.

### Recording-level results

| Recording | Segment count | Median anomaly index | P90 anomaly index |
|---|---:|---:|---:|
| good motor.m4a | 31 | 5.266653 | 29.330774 |
| good motor1.m4a | 31 | 15.154654 | 42.883646 |
| faulty_30kw_drive_bearing.m4a | 30 | 98.402694 | 111.043390 |

## 4. Row-by-row scoring validation

The integrated implementation was compared against the original reference file:

`results/motor_signature/motor_segment_scores.csv`

Matching keys:

- source
- condition
- scenario
- segment

Results:

| Validation measure | Result |
|---|---:|
| Original segments | 92 |
| Integrated segments | 92 |
| Matched segments | 92 |
| Missing segments | 0 |
| Maximum absolute score difference | 0.000000494265800 |
| Mean absolute score difference | 0.000000226404453 |
| Scores within 1e-6 | 92 / 92 |
| Scores within 1e-9 | 10 / 92 |

**Conclusion:** All 92 integrated segment scores reproduce the original scores within a tolerance of 1e-6.

This is a successful numerical reproduction within tolerance, not bit-for-bit equality.

Detailed comparison:

`results/integrated_motor_assessment_v1/segment_score_validation.csv`

The original Motor Signature implementation remains unchanged.

## 5. Normalized temporal analysis

The second evidence channel analyzes the localized 1,000–1,250 Hz band relative to broadband RMS energy.

Analysis configuration:

- Window length: 100 ms.
- Hop length: 25 ms.
- Butterworth filter: fourth order.
- Threshold: pooled healthy median plus three robust sigma.
- Healthy reference is calculated from the available healthy recordings.

Threshold statistics:

| Parameter | Value |
|---|---:|
| Healthy median | 0.11705308 |
| Robust sigma | 0.03123330 |
| Detection threshold | 0.21075299 |

### Temporal results

| Recording | Event count | Temporal occupancy |
|---|---:|---:|
| good motor.m4a | 2 | 1.788% |
| good motor1.m4a | 2 | 1.561% |
| faulty_30kw_drive_bearing.m4a | 12 | 93.244% |

Temporal occupancy represents the percentage of analyzed windows classified as events. It is not the percentage of operating time during which a bearing fault is present.

## 6. Evidence agreement

| Recording | Motor Signature | Temporal evidence | Agreement |
|---|---|---|---|
| good motor.m4a | Not elevated | Not elevated | Neither elevated |
| good motor1.m4a | Not elevated | Not elevated | Neither elevated |
| Faulty-labelled recording | Elevated | Elevated | Both elevated |

Both evidence channels distinguish the available faulty-labelled recording from the two healthy recordings.

This is encouraging preliminary evidence, but the small dataset does not establish diagnostic sensitivity, specificity, false-alarm rate or generalization performance.

## 7. Important limitations

1. Only two healthy recordings and one faulty-labelled recording are available.
2. The faulty label has not been independently confirmed through physical inspection or vibration measurements.
3. The recording does not establish a component-specific diagnosis.
4. Motor bearing geometry and designation have not been verified.
5. Motor speed estimates remain provisional.
6. Camera audio gain mode remains unknown.
7. No production alarm threshold has been validated.
8. Synthetic gain testing does not establish immunity to real camera automatic-gain-control behavior.
9. The anomaly index is not a probability or a direct measure of remaining useful life.
10. Additional motors, fault types, loads, speeds, distances and recording devices must be tested before industrial deployment.

The system must describe the available result as an anomaly or elevated acoustic evidence, not as a confirmed bearing diagnosis.

## 8. Baseline freeze decision

The following components are retained as the V1.1 baseline:

- Original Motor Signature V1.1 scoring implementation.
- Integrated Motor Assessment V1.1.
- Normalized 1,000–1,250 Hz temporal analysis.
- Existing healthy reference and threshold calculation.
- Existing result files and row-by-row validation output.

No further detector changes are included in this baseline freeze.

New experiments must be developed as separate versions or modules so the validated V1.1 results remain reproducible.

## 9. Output files

Integrated assessment directory:

`results/integrated_motor_assessment_v1/`

Expected outputs:

- integrated_motor_assessment.csv
- normalized_temporal_events.csv
- motor_signature_baseline.json
- integrated_motor_assessment_report.txt
- integrated_motor_assessment.png
- integrated_motor_assessment.json
- segment_score_validation.csv

## 10. Next development stage

Proceed to the ACOUSTIQ AI prototype using the frozen V1.1 assessment as its initial analysis engine.

The prototype should clearly separate:

- Audio acquisition.
- Recording quality checks.
- Signal analysis.
- Motor Signature scoring.
- Temporal evidence analysis.
- Evidence agreement.
- Result presentation.
- Human review and confirmation.

The prototype must communicate uncertainty and must not present exploratory anomaly scores as confirmed diagnoses.

---

**Baseline decision:** Integrated Motor Assessment V1.1 retained as the exploratory development baseline.

**Validation status:** Passed within numerical tolerance for all 92 original Motor Signature segments.
