ACOUSTIQ AI - FIELD MOTOR RECORDING ANALYSIS OUTPUTS

Copy the data and results folders into the root of:
C:\Development\ACOUSTIQ-AI

Included recordings:
- data\field_recordings\healthy\healthy_30kw_motor.m4a
- data\field_recordings\faulty\faulty_30kw_drive_bearing.m4a

Generated outputs:
- results\field_motor\motor_segments.csv
- results\field_motor\motor_comparison.json

The analysis was run on the two original uploaded recordings using 16 kHz mono decoding,
2-second windows and 1-second hop. The outputs are comparative acoustic measurements,
not a validated bearing diagnosis or trained classifier.

To reproduce on the Windows project, activate its .venv and run:
python .\tools\analyze_field_recordings.py

The local script expects the same two recording paths listed above.
