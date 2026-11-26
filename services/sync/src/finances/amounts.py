"""Normalize exactly one complete monetary partition per native transaction."""

from collections.abc import Iterator, Mapping

from ..numeric import ZERO, Numeric
from ..reference.currencies import currency_unit
from ..reference.taxes import validate_finance_tax
from ..transaction_types.finances import classify_finances_amount, classify_zero_amount
from .marketplaces import financial_marketplace_name, financial_marketplace_timezone
from .models import FinancesAmount
from .routing import amount_part, charge_route, context
from .values import array, money, object_value, related_ids, text, timestamp

# The breakdown path, the index at each level of that path, and the amount.
type _Leaf = tuple[tuple[str, ...], tuple[int, ...], Numeric]


def _leaves(
    values: object, currency: str, path: tuple[str, ...] = (), indexes: tuple[int, ...] = ()
) -> Iterator[_Leaf]:
    for index, value in enumerate(array(values)):
        obj = object_value(value)
        amount, code = money(obj.get("breakdownAmount"))
        if code != currency:
            raise ValueError("Finances breakdown currency differs from its transaction.")
        current_path = (*path, text(obj.get("breakdownType")))
        current_indexes = (*indexes, index)
        children = array(obj.get("breakdowns"))
        if children:
            leaves = tuple(_leaves(children, currency, current_path, current_indexes))
            if sum((leaf[2] for leaf in leaves), ZERO) != amount:
                raise ValueError("Finances child amounts do not equal their parent.")
            yield from leaves
        else:
            yield current_path, current_indexes, amount


def _product(item: Mapping[str, object]) -> tuple[str | None, str | None, Numeric | None]:
    product = context(item, "ProductContext")
    sku = text(product["sku"]) if product.get("sku") else None
    asin = text(product["asin"]) if product.get("asin") else None
    raw_quantity = product.get("quantityShipped")
    quantity = None if raw_quantity is None else Numeric(raw_quantity)
    if quantity is not None and quantity < ZERO:
        raise ValueError("Finances shipped quantity must be nonnegative.")
    return sku, asin, quantity


def _item_total(item: Mapping[str, object], currency: str) -> Numeric:
    amount = object_value(item.get("totalAmount"))
    # A zero item without breakdowns may omit its currency.
    if (
        amount.get("currencyCode") is None
        and Numeric(amount.get("currencyAmount")) == ZERO
        and not array(item.get("breakdowns"))
    ):
        return ZERO
    total, item_currency = money(amount)
    if item_currency != currency:
        raise ValueError("Finances item currency differs from its transaction.")
    return total


def _item_leaves(item: Mapping[str, object], currency: str, total: Numeric) -> tuple[_Leaf, ...]:
    leaves = tuple(_leaves(item.get("breakdowns"), currency))
    if not leaves:
        if total != ZERO:
            raise ValueError("Finances monetary detail is missing.")
        leaves = (((), (), ZERO),)
    if sum((leaf[2] for leaf in leaves), ZERO) != total:
        raise ValueError("Finances item amounts do not equal the item total.")
    return leaves


def build_amounts(transaction: Mapping[str, object]) -> tuple[FinancesAmount, ...]:
    transaction_type = text(transaction.get("transactionType"))
    total, currency = money(transaction.get("totalAmount"))
    unit = currency_unit(currency)
    marketplace_id = text(
        object_value(transaction.get("sellingPartnerMetadata")).get("marketplaceId")
    )
    marketplace_name = financial_marketplace_name(marketplace_id)
    zone = financial_marketplace_timezone(marketplace_id)
    posted = timestamp(transaction.get("postedDate")).astimezone(zone).date()
    links = related_ids(transaction.get("relatedIdentifiers"))
    items = tuple(object_value(i) for i in array(transaction.get("items")))
    result: list[FinancesAmount] = []
    # Items and transaction breakdowns are alternative partitions, never additive.
    for item_index, item in enumerate(items or (transaction,)):
        item_total = _item_total(item, currency)
        sku, asin, quantity = _product(item)
        leaves = _item_leaves(item, currency, item_total)
        liquidation = any(path == ("RecommerceLiquidation",) for path, _, _ in leaves)
        # Base and tax of each referenced cost, summed over the item before the tax check.
        costs: dict[tuple[str, bool], list[Numeric]] = {}
        for path, indexes, amount in leaves:
            definition = (
                classify_finances_amount(transaction_type, path)
                if path
                else classify_zero_amount(transaction_type, transaction.get("description"))
            )
            amount_type = definition.amount_type
            route = charge_route(
                definition.route,
                item,
                links,
                transaction_type=transaction_type,
                liquidation=liquidation,
                sku=sku,
                asin=asin,
                posted=posted,
                zone=zone,
            )
            part = amount_part(amount_type, path)
            if route.name not in {"SKU", "FNSKU", "ASIN", "SELBOX"}:
                bucket = costs.setdefault(
                    (amount_type, route.name == "CUSTOMER_ORDER"), [ZERO, ZERO]
                )
                bucket[int(part == "TAX")] += amount
            is_product = amount_type in {"PRODUCT_SALES", "PRODUCT_REFUNDS"}
            result.append(
                FinancesAmount(
                    amount_number=len(result) + 1,
                    amount_type="PRODUCT_TAX"
                    if liquidation and amount_type == "TAX_RECLASSIFICATION"
                    else amount_type,
                    sku=sku if route.name == "SKU" else None,
                    amount=amount,
                    quantity=quantity if is_product else None,
                    fee_base=amount if is_product else None,
                    selbox_group=None if liquidation else definition.selbox_group,
                    breakdown_path=path,
                    item_index=item_index,
                    breakdown_indexes=indexes,
                    route=route.name,
                    amount_part=part,
                    asin=asin,
                    fnsku=sku if liquidation else None,
                    reference_id=route.reference_id,
                    covered_month=route.covered_month,
                    ledger_first_month=route.ledger_first_month,
                    ledger_last_month=route.ledger_last_month,
                )
            )
        for (amount_type, customer_order), (base, tax) in costs.items():
            validate_finance_tax(
                marketplace_name,
                amount_type,
                base.value,
                tax.value,
                unit,
                customer_order=customer_order,
            )
    if sum((r.amount for r in result), ZERO) != total:
        raise ValueError("Finances items do not equal the transaction control total.")
    return tuple(result)
