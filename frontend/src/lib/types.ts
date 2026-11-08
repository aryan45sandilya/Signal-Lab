// Typed API contracts mirroring backend/app/schemas.py and analytics responses.

export type Risk = "low" | "medium" | "high" | "critical";
export type Algorithm = "logistic_regression" | "random_forest" | "xgboost";
export type JobStatus = "queued" | "running" | "completed" | "failed" | "cancelled" | "partial";

export interface Thresholds {
  medium: number;
  high: number;
  critical: number;
}

export interface DatasetVersion {
  id: number;
  version: number;
  original_filename: string;
  sha256: string;
  size_bytes: number;
  n_rows: number;
  n_columns: number;
  target_column: string | null;
  positive_label: string | null;
  id_column: string | null;
  excluded_columns: string[];
  column_roles: Partial<Record<RoleName, string>>;
  created_at: string;
}
export type RoleName = "tenure" | "monthly_charges" | "total_charges" | "contract" | "payment_method";

export interface Dataset {
  id: number;
  name: string;
  description: string | null;
  is_sample: boolean;
  created_at: string;
  latest: DatasetVersion | null;
}

export interface ModelBrief {
  id: number;
  label: string;
  algorithm: Algorithm;
  version: number;
  trained_at: string | null;
  roc_auc: number | null;
  pr_auc: number | null;
  decision_threshold: number;
}

export interface WorkspaceInfo {
  user: { id: number; email: string; display_name: string };
  workspace: { id: number; name: string; risk_thresholds: Thresholds; currency: string };
  active_model: ModelBrief | null;
  datasets: Dataset[];
  unread_notifications: number;
  algorithms: Record<Algorithm, string>;
  currencies: string[];
  default_params: Record<Algorithm, Record<string, number | string | null>>;
}

export interface NotificationItem {
  id: number;
  kind: "success" | "error" | "info";
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;
  created_at: string;
}

// ------------------------------------------------------------- profile
export interface HistogramData {
  discrete?: boolean;
  edges?: number[];
  values?: number[];
  counts: number[];
}
export interface ColumnProfile {
  name: string;
  kind: "numeric" | "categorical" | "identifier" | "text" | "constant" | "empty";
  n_missing: number;
  missing_pct: number;
  n_invalid: number;
  invalid_examples: string[];
  n_unique: number;
  note: string | null;
  role: string | null;
  is_feature: boolean;
  exclusion_reason: string | null;
  summary?: { mean: number; std: number; min: number; q1: number; median: number; q3: number; max: number; skew: number; zeros: number };
  histogram?: HistogramData;
  categories?: { value: string; count: number }[];
  target_relationship?: { group: string; count: number; rate: number }[];
  single_feature_auc?: number | null;
}
export interface Profile {
  overview: {
    n_rows: number;
    n_columns: number;
    n_features: number;
    n_numeric: number;
    n_categorical: number;
    n_missing_cells: number;
    n_duplicate_rows: number;
    n_duplicate_ids: number;
  };
  quality: {
    valid_rows: number;
    rows_with_missing: number;
    rows_with_invalid: number;
    rows_missing_target: number;
    duplicate_rows: number;
    duplicate_ids: number;
  };
  columns: ColumnProfile[];
  target: {
    column: string;
    positive_label: string;
    distribution: { label: string; count: number }[];
    n_missing: number;
    positive_rate: number | null;
    imbalance_ratio: number | null;
  } | null;
  target_candidates: string[];
  target_labels?: string[];
  associations: { feature: string; measure: string; value: number; strength: number }[];
  correlation: { columns: string[]; matrix: (number | null)[][] } | null;
  collinear_pairs: { a: string; b: string; r: number }[];
  leakage: { column: string; severity: "high" | "review"; reason: string }[];
  preprocessing_plan: { step: string; detail: string }[];
  features: { numeric: string[]; categorical: string[]; excluded: Record<string, string> };
}

// ------------------------------------------------------------- models
export interface ModelVersion {
  id: number;
  experiment_id: number;
  dataset_version_id: number;
  algorithm: Algorithm;
  version: number;
  status: JobStatus;
  stage: string | null;
  stage_index: number;
  stage_count: number;
  params: Record<string, unknown>;
  best_params: Record<string, unknown> | null;
  decision_threshold: number;
  mlflow_run_id: string | null;
  training_duration_s: number | null;
  error: string | null;
  is_active: boolean;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  test_metrics: Record<string, number>;
  cv_metrics: Record<string, { mean: number; std: number }>;
}
export interface Experiment {
  id: number;
  name: string;
  status: JobStatus;
  dataset_version_id: number;
  dataset_name: string | null;
  config: Record<string, unknown>;
  error: string | null;
  mlflow_experiment_id: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  models: ModelVersion[];
}
export interface CurvePoint {
  x: number;
  y: number;
  threshold?: number;
}
export interface ThresholdRow {
  threshold: number;
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  flagged_share: number;
}
export interface ModelMetrics {
  model: ModelVersion;
  test: {
    metrics: Record<string, number>;
    confusion_matrix: { tp: number; fp: number; tn: number; fn: number };
    threshold: number;
    roc_curve: CurvePoint[];
    pr_curve: CurvePoint[];
    calibration: { mean_predicted: number; observed_rate: number; count: number }[];
    threshold_sweep: ThresholdRow[];
    score_histogram: { edges: number[]; counts: number[]; positives: number[] };
    n_test: number;
    n_test_positive: number;
  };
  cv: Record<string, { mean: number; std: number }>;
  importance: Importance[];
  data: Record<string, unknown>;
  tracking_warning: string | null;
}
export interface Importance {
  feature: string;
  mean_abs: number;
  mean: number;
  positive_share: number;
}

// ------------------------------------------------------------- predictions
export interface BatchMeta {
  id: number;
  created_at: string;
  completed_at: string | null;
  model_version_id: number;
  model_label: string | null;
  dataset_name: string | null;
  dataset_version_id: number;
  n_rows: number;
  n_in_training: number;
}
export interface PredictionBatch {
  id: number;
  model_version_id: number;
  dataset_version_id: number;
  status: JobStatus;
  n_rows: number;
  n_in_training: number;
  summary: { mean_probability: number; histogram: number[]; has_labels: boolean; same_dataset_as_training: boolean } | null;
  error: string | null;
  created_at: string;
  completed_at: string | null;
  model_label: string | null;
  dataset_name: string | null;
}
export interface CustomerRow {
  customer_id: string;
  probability: number;
  risk: Risk;
  tenure: number | null;
  contract: string | null;
  monthly_charges: number | null;
  total_charges: number | null;
  payment_method: string | null;
  actual_label: number | null;
  in_training_set: boolean;
}
export interface CustomerPage {
  items: CustomerRow[];
  total: number;
  page: number;
  page_size: number;
  batch: BatchMeta;
  facets: { contract: string[] };
}
export interface CustomerDetail extends CustomerRow {
  percentile: number;
  attributes: { name: string; value: string | null; used_by_model: boolean }[];
  batch: BatchMeta;
  model: { id: number; label: string; algorithm: Algorithm; decision_threshold: number };
  prediction_timestamp: string;
  thresholds: Thresholds;
}
export interface Contribution {
  feature: string;
  value: string | number | null;
  contribution: number;
}
export interface Explanation {
  customer_id: string;
  model: { id: number; label: string; algorithm: Algorithm };
  output_space: "log_odds" | "probability";
  base_value: number;
  base_probability: number;
  model_output: number;
  reconstructed_probability: number;
  predicted_probability: number;
  contributions: Contribution[];
  increasing: Contribution[];
  decreasing: Contribution[];
  computed_at: string;
}
export interface GlobalExplanation {
  model: { id: number; label: string; algorithm: Algorithm };
  output_space: "log_odds" | "probability";
  base_value: number;
  n_rows: number;
  importance: Importance[];
  beeswarm: { feature: string; kind: "numeric" | "categorical"; points: { shap: number; value: number | string | null; level: number | null }[] }[];
  additivity_max_error: number;
}

// ------------------------------------------------------------- analytics
export interface Segment {
  segment: string;
  n: number;
  mean_probability: number;
  expected_churners: number;
  observed_rate: number | null;
  expected_monthly_loss: number | null;
}
export interface Signal {
  feature: string;
  segment: string;
  kind: string;
  basis: "observed" | "predicted";
  n: number;
  share: number;
  rate: number;
  overall_rate: number;
  lift: number;
  p_value: number | null;
  mean_predicted: number;
  excess: number;
  expected_monthly_loss: number | null;
  calculation: string;
}
export interface Band {
  risk: Risk;
  count: number;
  share: number;
  mean_probability: number | null;
  monthly_revenue: number | null;
  expected_monthly_loss: number | null;
}
export interface Overview {
  state: { has_dataset: boolean; has_model: boolean; has_active_model: boolean; has_predictions: boolean };
  thresholds: Thresholds;
  active_model: ModelBrief | null;
  batch?: BatchMeta;
  batch_model?: ModelBrief | null;
  batch_is_active_model?: boolean;
  kpis?: {
    customers: number;
    high_risk: number;
    critical: number;
    mean_probability: number;
    share_above_decision_threshold: number | null;
    observed_churn_rate: number | null;
    monthly_revenue_total: number | null;
    expected_monthly_loss: number | null;
    high_risk_monthly_revenue: number | null;
  };
  histogram?: number[] | null;
  bands?: Band[];
  has_labels?: boolean;
  roles?: Partial<Record<RoleName, string>>;
  by_contract?: Segment[];
  by_payment?: Segment[];
  by_monthly?: Segment[];
  by_tenure?: { label: string; mid: number; n: number; mean_probability: number; observed_rate: number | null }[];
  time_trend?: { available: boolean; reason: string };
  signals?: Signal[];
}
export interface Insights {
  batch: BatchMeta;
  has_monthly_charges: boolean;
  roles: Partial<Record<RoleName, string>>;
  thresholds: Thresholds;
  totals: {
    customers: number;
    at_risk: number;
    expected_churners: number;
    monthly_revenue: number | null;
    expected_monthly_loss: number | null;
    high_risk_monthly_revenue: number | null;
  };
  by_contract: Segment[];
  by_tenure: Segment[];
  by_payment: Segment[];
  by_monthly: Segment[];
  retention_segments: (Segment & { risk: Risk; monthly_revenue: number | null })[];
  calibration_note: string | null;
}
export interface ScenarioPoint {
  threshold: number;
  targeted: number;
  expected_churners: number;
  expected_saved: number;
  retained_value: number;
  campaign_cost: number;
  net_value: number;
  roi: number | null;
}
export interface ScenarioResult {
  result: ScenarioPoint;
  sweep: ScenarioPoint[];
  best_threshold: number;
  formulas: Record<string, string>;
  disclaimer: string;
}
export interface DriftRow {
  feature: string;
  kind: string;
  psi: number | null;
  status: "stable" | "moderate" | "significant" | "absent";
  bins?: { bin: number; label: string; reference: number; current: number }[];
}
export interface Monitoring {
  active_model: ModelBrief | null;
  prediction_volume: { batches: number; rows_scored: number };
  history: (BatchMeta & { status: JobStatus; error: string | null; mean_probability: number | null })[];
  selected_batch: BatchMeta | null;
  selected_model: ModelBrief | null;
  training_reference: { n_train: number | null; test_metrics: Record<string, number> | null };
  snapshot: {
    feature_drift: DriftRow[];
    prediction_drift: { psi: number; status: string; bins: { label: string; reference: number; current: number }[]; reference_source: string };
    missing_rates: { feature: string; reference: number; current: number }[];
    performance:
      | { available: false; n_labelled: number; note: string }
      | { available: true; n_labelled: number; note: string; roc_auc: number; pr_auc: number; brier: number; precision: number; recall: number; f1: number; observed_rate: number; mean_predicted: number }
      | null;
    created_at: string;
  } | null;
  model_history: ModelBrief[];
  limitations: string[];
}
