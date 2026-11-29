# Processed data

This directory is reserved for reproducible, derived outputs from the ETL pipeline. Do not manually alter processed artifacts.

The pipeline regenerates normalized entity CSVs, `validation_errors.csv`,
`execution_report.json`, and `processed_manifest.json` here. Outputs are
snapshots; preserve this directory as generated data, not a manual correction
surface. The ETL does not connect to a database.
