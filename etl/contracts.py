from dataclasses import dataclass

CONTRACT_VERSION = "1.1"
SOURCE_KINDS = ("invoices", "purchase_orders", "goods_receipts")


@dataclass(frozen=True)
class InputContract:
    required: tuple[str, ...]
    optional_defaults: tuple[tuple[str, str], ...]

    @property
    def columns(self) -> frozenset[str]:
        return frozenset(self.required + tuple(name for name, _ in self.optional_defaults))


INPUT_CONTRACTS = {
    "invoices": InputContract(
        required=(
            "sourceSystem",
            "externalId",
            "vendorExternalId",
            "vendorName",
            "invoiceNumber",
            "invoiceDate",
            "lineNumber",
            "description",
            "quantity",
            "unitPrice",
            "lineTotal",
            "subtotal",
            "totalAmount",
        ),
        optional_defaults=(
            ("vendorSourceSystem", ""),
            ("vendorTaxIdentifier", ""),
            ("vendorEmail", ""),
            ("vendorPhone", ""),
            ("vendorAddress", ""),
            ("vendorCity", ""),
            ("countryCode", "CO"),
            ("purchaseOrderSourceSystem", ""),
            ("purchaseOrderExternalId", ""),
            ("purchaseOrderNumber", ""),
            ("purchaseOrderLineNumber", ""),
            ("dueDate", ""),
            ("status", "RECEIVED"),
            ("currencyCode", "COP"),
            ("taxAmount", "0"),
            ("lineTaxAmount", "0"),
            ("unitOfMeasure", "EA"),
            ("notes", ""),
        ),
    ),
    "purchase_orders": InputContract(
        required=(
            "sourceSystem",
            "externalId",
            "vendorExternalId",
            "vendorName",
            "orderNumber",
            "orderedAt",
            "lineNumber",
            "description",
            "quantity",
            "unitPrice",
        ),
        optional_defaults=(
            ("vendorSourceSystem", ""),
            ("vendorTaxIdentifier", ""),
            ("vendorEmail", ""),
            ("vendorPhone", ""),
            ("vendorAddress", ""),
            ("vendorCity", ""),
            ("countryCode", "CO"),
            ("expectedAt", ""),
            ("status", "OPEN"),
            ("currencyCode", "COP"),
            ("unitOfMeasure", "EA"),
        ),
    ),
    "goods_receipts": InputContract(
        required=(
            "sourceSystem",
            "externalId",
            "vendorExternalId",
            "vendorName",
            "purchaseOrderExternalId",
            "purchaseOrderNumber",
            "receiptNumber",
            "receivedAt",
            "lineNumber",
            "purchaseOrderLineNumber",
            "description",
            "quantityReceived",
        ),
        optional_defaults=(
            ("vendorSourceSystem", ""),
            ("vendorTaxIdentifier", ""),
            ("vendorEmail", ""),
            ("vendorPhone", ""),
            ("vendorAddress", ""),
            ("vendorCity", ""),
            ("countryCode", "CO"),
            ("purchaseOrderSourceSystem", ""),
            ("status", "RECEIVED"),
            ("unitOfMeasure", "EA"),
        ),
    ),
}

OUTPUT_COLUMNS = {
    "vendors": (
        "sourceSystem",
        "externalId",
        "name",
        "taxIdentifier",
        "email",
        "phone",
        "address",
        "city",
        "countryCode",
    ),
    "invoices": (
        "sourceSystem",
        "externalId",
        "vendorSourceSystem",
        "vendorExternalId",
        "purchaseOrderSourceSystem",
        "purchaseOrderExternalId",
        "purchaseOrderNumber",
        "invoiceNumber",
        "invoiceDate",
        "dueDate",
        "status",
        "currencyCode",
        "subtotal",
        "taxAmount",
        "totalAmount",
        "notes",
    ),
    "invoice_items": (
        "invoiceSourceSystem",
        "invoiceExternalId",
        "purchaseOrderSourceSystem",
        "purchaseOrderExternalId",
        "purchaseOrderNumber",
        "purchaseOrderLineNumber",
        "lineNumber",
        "description",
        "quantity",
        "unitOfMeasure",
        "unitPrice",
        "taxAmount",
        "lineTotal",
    ),
    "purchase_orders": (
        "sourceSystem",
        "externalId",
        "vendorSourceSystem",
        "vendorExternalId",
        "orderNumber",
        "orderedAt",
        "expectedAt",
        "status",
        "currencyCode",
    ),
    "purchase_order_items": (
        "purchaseOrderSourceSystem",
        "purchaseOrderExternalId",
        "lineNumber",
        "description",
        "quantity",
        "unitOfMeasure",
        "unitPrice",
    ),
    "goods_receipts": (
        "sourceSystem",
        "externalId",
        "vendorSourceSystem",
        "vendorExternalId",
        "purchaseOrderSourceSystem",
        "purchaseOrderExternalId",
        "purchaseOrderNumber",
        "receiptNumber",
        "receivedAt",
        "status",
    ),
    "goods_receipt_items": (
        "goodsReceiptSourceSystem",
        "goodsReceiptExternalId",
        "purchaseOrderSourceSystem",
        "purchaseOrderExternalId",
        "purchaseOrderNumber",
        "purchaseOrderLineNumber",
        "lineNumber",
        "description",
        "quantityReceived",
        "unitOfMeasure",
    ),
}

OUTPUT_FILENAMES = {
    "vendors": "vendors.csv",
    "invoices": "invoices.csv",
    "invoice_items": "invoice_items.csv",
    "purchase_orders": "purchase_orders.csv",
    "purchase_order_items": "purchase_order_items.csv",
    "goods_receipts": "goods_receipts.csv",
    "goods_receipt_items": "goods_receipt_items.csv",
}

ENUM_VALUES = {
    "invoices": {"status": frozenset({"RECEIVED", "UNDER_REVIEW", "APPROVED", "REJECTED", "PAID"})},
    "purchase_orders": {"status": frozenset({"DRAFT", "OPEN", "PARTIALLY_RECEIVED", "CLOSED", "CANCELLED"})},
    "goods_receipts": {"status": frozenset({"DRAFT", "RECEIVED", "REJECTED"})},
}
