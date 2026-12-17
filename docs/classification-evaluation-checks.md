# Trace classification evaluation with the test fixture

For the code path behind this check, see the [walkthrough](classification-evaluation.md).

1. Set up the backend test environment as described in the README.
2. From `backend`, run `python -m pytest tests/test_ml_pipeline.py`. Use the suite’s small fixture rather than uploading customer data.
3. Read the training-only tuning test and the evaluation assertions. Compare precision, recall and calibration for a fixed output before changing a classification threshold.

## Expected result

The suite verifies preprocessing and evaluation behavior on a small fixture. A result from that fixture can help explain the code path but should be accompanied by its data and split when reported.

## References

- [Pipeline regression fixture](../backend/tests/test_ml_pipeline.py)
