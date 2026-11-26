"""Store typed reference rows and their exact source versions."""

from collections.abc import Mapping, Sequence
from typing import Any
from uuid import UUID, uuid7

from psycopg import Cursor, sql
from psycopg.types.json import Jsonb

from ..source_serialization import content_sha256
from .acquisition import ReferenceRequest

ROW_TABLES = {
    "STORAGE": "storage_rows",
    "AGED_STORAGE": "aged_storage_rows",
    "REMOVAL_ORDER": "removal_order_rows",
    "INVENTORY_LEDGER": "inventory_ledger_rows",
    "AD_INVOICE": "ad_invoice_lines",
}
# Sources whose answer is one reference record with its products, not versioned units.
RECORD_SOURCES = frozenset({"CAMPAIGN", "PROMOTION", "SHIPMENT"})


def _insert(cursor: Cursor[Any], table: str, rows: Sequence[Mapping[str, object]]) -> None:
    if not rows:
        return
    columns = sorted({k for row in rows for k in row})
    command = sql.SQL("COPY private.{} ({}) FROM STDIN").format(
        sql.Identifier(table), sql.SQL(",").join(map(sql.Identifier, columns))
    )
    with cursor.copy(command) as copy:
        for row in rows:
            copy.write_row(tuple(row.get(k) for k in columns))


def _unit_version(
    cursor: Cursor[Any],
    identity: tuple[str, str, str, str],
    batch_id: UUID,
    digest: bytes,
) -> tuple[UUID, UUID, UUID | None, bool]:
    """Return the unit, the version with this content, the unit's current version before
    this observation (none for a new unit) and whether the version is new.

    A new unit is written with its first version and this batch.
    """
    version = uuid7()
    cursor.execute(
        "insert into private.source_units (source,seller_namespace,amazon_scope,unit_key,"
        "current_version_id,current_batch_id) values(%s,%s,%s,%s,%s,%s) "
        "on conflict (unit_key,source,seller_namespace,amazon_scope) do nothing returning id",
        (*identity, version, batch_id),
    )
    created = cursor.fetchone()
    if created:
        return created[0], version, None, True
    cursor.execute(
        "select id,current_version_id from private.source_units "
        "where (source,seller_namespace,amazon_scope,unit_key)=(%s,%s,%s,%s) for update",
        identity,
    )
    unit, current_version = cursor.fetchone() or (None, None)
    if unit is None:
        raise RuntimeError("Source identity was not stored.")
    cursor.execute(
        "select id from private.source_unit_versions where unit_id=%s and content_sha256=%s",
        (unit, digest),
    )
    existing = cursor.fetchone()
    return unit, existing[0] if existing else version, current_version, not existing


def store_unit(
    cursor: Cursor[Any],
    request: ReferenceRequest,
    batch_id: UUID,
    key: str,
    rows: Sequence[Mapping[str, object]],
    header: Mapping[str, object],
    record_number: int,
) -> bool:
    """Observe one unit in this batch and report whether its current version changed."""
    source = request.source
    digest = bytes.fromhex(content_sha256((header, rows)))
    unit, version, previous, new_version = _unit_version(
        cursor, (source, request.seller, request.scope, key), batch_id, digest
    )
    if new_version:
        cursor.execute(
            "insert into private.source_unit_versions(id,unit_id,source,content_sha256,row_count) "
            "values(%s,%s,%s,%s,%s)",
            (version, unit, source, digest, len(rows)),
        )
        if source == "AD_INVOICE":
            _insert(cursor, "ad_invoices", [{"version_id": version, **header}])
        number = "line_number" if source == "AD_INVOICE" else "row_number"
        _insert(
            cursor,
            ROW_TABLES[source],
            [{"version_id": version, number: i, **row} for i, row in enumerate(rows, 1)],
        )
    cursor.execute(
        "insert into private.source_batch_units(batch_id,unit_id,version_id,"
        "document_number,record_number) "
        "values (%s,%s,%s,1,%s)",
        (batch_id, unit, version, record_number),
    )
    if previous is not None:
        cursor.execute(
            "update private.source_units set current_version_id=%s,current_batch_id=%s where id=%s",
            (version, batch_id, unit),
        )
    return version != previous


def store_reference_record(
    cursor: Cursor[Any],
    request: ReferenceRequest,
    batch_id: UUID,
    record: Mapping[str, object] | None,
    products: Sequence[Mapping[str, object]],
) -> None:
    """Replace what Amazon states about one campaign, promotion or shipment.

    Without a record Amazon does not know the ID, and the stored record is removed.
    """
    cursor.execute(
        "delete from private.reference_records "
        "where (kind,seller_namespace,amazon_scope,native_id)=(%s,%s,%s,%s)",
        (request.source, request.seller, request.scope, request.native_id),
    )
    if record is None:
        return
    record_id = uuid7()
    cursor.execute(
        "insert into private.reference_records (id,kind,seller_namespace,amazon_scope,"
        "native_id,marketplace_name,attributes,batch_id) values(%s,%s,%s,%s,%s,%s,%s,%s)",
        (
            record_id,
            request.source,
            request.seller,
            request.scope,
            request.native_id,
            record.get("marketplace_name"),
            Jsonb(record["attributes"]),
            batch_id,
        ),
    )
    _insert(
        cursor,
        "reference_products",
        [{"record_id": record_id, "product_number": i, **row} for i, row in enumerate(products, 1)],
    )
