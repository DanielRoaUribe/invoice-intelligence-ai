from typing import Any, Mapping

from .models import CanonicalRow
from .value_parsers import (
    date_string,
    datetime_string,
    decimal_string,
    is_blank,
    normalize_code,
    normalize_identifier,
    normalize_name,
    text,
)


def _value(record: Mapping[str, Any], field: str, default: str = "") -> Any:
    value = record.get(field)
    if is_blank(value):
        return default
    return value


def _line_number(value: Any) -> str:
    return str(int(text(value)))


def _vendor(record: Mapping[str, Any]) -> dict[str, str]:
    source_system = normalize_code(
        _value(record, "vendorSourceSystem", text(record.get("sourceSystem")))
    )
    return {
        "sourceSystem": source_system,
        "externalId": normalize_identifier(record["vendorExternalId"]),
        "name": normalize_name(record["vendorName"]),
        "taxIdentifier": normalize_code(record.get("vendorTaxIdentifier")).replace(
            " ", ""
        ),
        "email": normalize_name(record.get("vendorEmail")).lower(),
        "phone": normalize_name(record.get("vendorPhone")),
        "address": normalize_name(record.get("vendorAddress")),
        "city": normalize_name(record.get("vendorCity")),
        "countryCode": normalize_code(_value(record, "countryCode", "CO")),
    }


def transform_record(kind: str, record: Mapping[str, Any]) -> CanonicalRow:
    source_system = normalize_code(record["sourceSystem"])
    external_id = normalize_identifier(record["externalId"])
    vendor = _vendor(record)
    line_number = _line_number(record["lineNumber"])
    description = normalize_name(record["description"])
    unit_of_measure = normalize_code(_value(record, "unitOfMeasure", "EA"))

    if kind == "invoices":
        order_external_id = normalize_identifier(
            record.get("purchaseOrderExternalId")
        )
        order_source_system = normalize_code(
            _value(record, "purchaseOrderSourceSystem", source_system)
        )
        document = {
            "sourceSystem": source_system,
            "externalId": external_id,
            "vendorSourceSystem": vendor["sourceSystem"],
            "vendorExternalId": vendor["externalId"],
            "purchaseOrderSourceSystem": order_source_system if order_external_id else "",
            "purchaseOrderExternalId": order_external_id,
            "purchaseOrderNumber": normalize_code(record.get("purchaseOrderNumber")),
            "invoiceNumber": normalize_code(record["invoiceNumber"]),
            "invoiceDate": date_string(record["invoiceDate"]),
            "dueDate": date_string(record["dueDate"]) if not is_blank(record.get("dueDate")) else "",
            "status": normalize_code(_value(record, "status", "RECEIVED")),
            "currencyCode": normalize_code(_value(record, "currencyCode", "COP")),
            "subtotal": decimal_string(record["subtotal"], 4, 19),
            "taxAmount": decimal_string(_value(record, "taxAmount", "0"), 4, 19),
            "totalAmount": decimal_string(record["totalAmount"], 4, 19),
            "notes": normalize_name(record.get("notes")),
        }
        item = {
            "invoiceSourceSystem": source_system,
            "invoiceExternalId": external_id,
            "purchaseOrderSourceSystem": order_source_system if order_external_id else "",
            "purchaseOrderExternalId": order_external_id,
            "purchaseOrderNumber": normalize_code(record.get("purchaseOrderNumber")),
            "purchaseOrderLineNumber": (
                _line_number(record["purchaseOrderLineNumber"])
                if not is_blank(record.get("purchaseOrderLineNumber"))
                else ""
            ),
            "lineNumber": line_number,
            "description": description,
            "quantity": decimal_string(record["quantity"], 4, 18),
            "unitOfMeasure": unit_of_measure,
            "unitPrice": decimal_string(record["unitPrice"], 4, 19),
            "taxAmount": decimal_string(_value(record, "lineTaxAmount", "0"), 4, 19),
            "lineTotal": decimal_string(record["lineTotal"], 4, 19),
        }
    elif kind == "purchase_orders":
        document = {
            "sourceSystem": source_system,
            "externalId": external_id,
            "vendorSourceSystem": vendor["sourceSystem"],
            "vendorExternalId": vendor["externalId"],
            "orderNumber": normalize_code(record["orderNumber"]),
            "orderedAt": datetime_string(record["orderedAt"]),
            "expectedAt": (
                date_string(record["expectedAt"])
                if not is_blank(record.get("expectedAt"))
                else ""
            ),
            "status": normalize_code(_value(record, "status", "OPEN")),
            "currencyCode": normalize_code(_value(record, "currencyCode", "COP")),
        }
        item = {
            "purchaseOrderSourceSystem": source_system,
            "purchaseOrderExternalId": external_id,
            "lineNumber": line_number,
            "description": description,
            "quantity": decimal_string(record["quantity"], 4, 18),
            "unitOfMeasure": unit_of_measure,
            "unitPrice": decimal_string(record["unitPrice"], 4, 19),
        }
    elif kind == "goods_receipts":
        order_source_system = normalize_code(
            _value(record, "purchaseOrderSourceSystem", source_system)
        )
        order_external_id = normalize_identifier(record["purchaseOrderExternalId"])
        order_number = normalize_code(record["purchaseOrderNumber"])
        document = {
            "sourceSystem": source_system,
            "externalId": external_id,
            "vendorSourceSystem": vendor["sourceSystem"],
            "vendorExternalId": vendor["externalId"],
            "purchaseOrderSourceSystem": order_source_system,
            "purchaseOrderExternalId": order_external_id,
            "purchaseOrderNumber": order_number,
            "receiptNumber": normalize_code(record["receiptNumber"]),
            "receivedAt": datetime_string(record["receivedAt"]),
            "status": normalize_code(_value(record, "status", "RECEIVED")),
        }
        item = {
            "goodsReceiptSourceSystem": source_system,
            "goodsReceiptExternalId": external_id,
            "purchaseOrderSourceSystem": order_source_system,
            "purchaseOrderExternalId": order_external_id,
            "purchaseOrderNumber": order_number,
            "purchaseOrderLineNumber": _line_number(
                record["purchaseOrderLineNumber"]
            ),
            "lineNumber": line_number,
            "description": description,
            "quantityReceived": decimal_string(
                record["quantityReceived"], 4, 18
            ),
            "unitOfMeasure": unit_of_measure,
        }
    else:
        raise ValueError(f"Unknown source kind: {kind}")

    return CanonicalRow(kind=kind, document=document, item=item, vendor=vendor)
