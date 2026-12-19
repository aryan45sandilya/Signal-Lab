# How training and threshold evaluation fit together

The training module prepares labeled rows and makes a stratified holdout split. Candidate tuning and cross-validation operate on the training partition. Model evaluation can then compare score distributions and thresholded decisions on the held-out data.

Threshold metrics answer a different question from probability calibration. A cutoff changes which records are flagged. A calibration metric such as the Brier score checks how closely the probability estimates match outcomes. Keep the chosen cutoff and the class mix with any reported results.

## Source files

- [Training and stratified splitting](../backend/app/ml/training.py)
- [Threshold metrics and calibration](../backend/app/ml/evaluation.py)
- [Feature pipeline](../backend/app/ml/pipeline.py)

## Activation and scoring are separate steps

Activation checks that the chosen model's saved artifact can be loaded. Batch prediction can then use the selected model version or the workspace's active one. Record the model version and its stored decision threshold before comparing two batches, since those affect the result independently from changes to the input CSV.

See the [prediction service](../backend/app/services/predictions.py) for artifact loading, model selection, and threshold use.
