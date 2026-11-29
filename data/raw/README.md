# Raw data

Store only approved fictional or sanitized source datasets here. Treat source files as immutable inputs to the ETL pipeline.

The ETL recognizes UTF-8 `.csv` and `.xlsx` files named with the prefixes
`invoices`, `purchase_orders`, or `goods_receipts`. The expected columns and
fictional examples are documented in [the data contracts](../../docs/data-contracts.md).
Do not add production data, credentials, or personal/financial information.
