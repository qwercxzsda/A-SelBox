"""Explicit Finances amount type mapping; unknown monetary paths fail closed."""

from dataclasses import dataclass
from types import MappingProxyType


@dataclass(frozen=True, slots=True)
class FinancesType:
    amount_type: str
    route: str
    selbox_group: str | None = None


_FINANCIAL = (
    "PRODUCT_SALES",
    "PRODUCT_REFUNDS",
    "SHIPPING_CREDITS",
    "SHIPPING_REFUNDS",
    "GIFT_WRAP_CREDITS",
    "GIFT_WRAP_TAX",
    "GIFT_WRAP_CHARGEBACKS",
    "PRODUCT_TAX",
    "SHIPPING_TAX",
    "TAX_WITHHELD",
    "PROMOTIONAL_REBATES",
    "PROMOTIONAL_REFUNDS",
    "POINTS",
    "REFERRAL_FEES",
    "REFUNDED_REFERRAL_FEES",
    "FBA_FULFILLMENT_FEES",
    "SHIPPING_CHARGEBACKS",
    "REFUND_COMMISSION",
    "RESTOCKING",
    "INVENTORY_REIMBURSEMENTS",
    "INVENTORY_REIMBURSEMENT_REVERSALS",
    "LIQUIDATION_PROCEEDS",
    "LIQUIDATION_FEES",
    "FULFILLMENT_FEE_CORRECTIONS",
    "FULFILLMENT_FEE_REVERSALS",
    "DIGITAL_SERVICES_FEES",
    "ZERO_ACTIVITY",
)
_COST_ROUTES = {
    "INBOUND_DEFECT_FEES": "SHIPMENT",
    "RETURNS_PROCESSING_FEES": "ASIN",
    "ADVERTISING": "AD_INVOICE",
    "STORAGE_FEES": "STORAGE",
    "AGED_STORAGE_FEES": "AGED_STORAGE",
    "DISPOSAL_FEES": "REMOVAL_ORDER",
    "REMOVAL_FEES": "REMOVAL_ORDER",
    "INBOUND_PLACEMENT_FEES": "SHIPMENT",
    "INBOUND_TRANSPORTATION_FEES": "SHIPMENT",
    "INBOUND_TRANSPORTATION_PROGRAM_FEES": "SHIPMENT",
    "LABELING_FEES": "SHIPMENT",
    "COUPON_FEES": "PROMOTION",
    "DEAL_FEES": "PROMOTION",
}
_ACCOUNT = (
    "SUBSCRIPTION_FEES",
    "EPR_FEES",
    "MCF_CREDITS",
    "VINE_FEES",
    "OTHER_ADJUSTMENTS",
)
_BALANCE = ("DEBT_RECOVERY", "CROSS_ACCOUNT_ADJUSTMENTS", "RESERVE_MOVEMENTS", "BANK_TRANSFERS")
FINANCES_TYPES = (
    *(
        FinancesType(
            name, "FNSKU" if name in {"LIQUIDATION_PROCEEDS", "LIQUIDATION_FEES"} else "SKU"
        )
        for name in _FINANCIAL
    ),
    *(FinancesType(name, route) for name, route in _COST_ROUTES.items()),
    *(FinancesType(name, "SELBOX", "ACCOUNT_FEE") for name in _ACCOUNT),
    *(FinancesType(name, "SELBOX", "BALANCE_MOVEMENT") for name in _BALANCE),
    FinancesType("TAX_RECLASSIFICATION", "SELBOX", "TAX_RECLASSIFICATION"),
)
_BY_NAME = {item.amount_type: item for item in FINANCES_TYPES}


def _mapping() -> dict[tuple[str, tuple[str, ...]], FinancesType]:
    result: dict[tuple[str, tuple[str, ...]], FinancesType] = {}

    def add(transaction_type: str, path: tuple[str, ...], amount_type: str) -> None:
        result[transaction_type, path] = _BY_NAME[amount_type]

    for transaction_type in ("Shipment", "Refund"):
        refund = transaction_type == "Refund"
        add(
            transaction_type,
            ("ProductCharges", "OurPricePrincipal"),
            "PRODUCT_REFUNDS" if refund else "PRODUCT_SALES",
        )
        add(
            transaction_type,
            ("Shipping", "ShippingPrincipal"),
            "SHIPPING_REFUNDS" if refund else "SHIPPING_CREDITS",
        )
        for name in ("OurPriceDiscount", "ShippingDiscount"):
            add(
                transaction_type,
                ("PromoRebates", name),
                "PROMOTIONAL_REFUNDS" if refund else "PROMOTIONAL_REBATES",
            )
        add(
            transaction_type, ("Points", "PointsReclaimed" if refund else "PointsGranted"), "POINTS"
        )
        for name in (
            "OurPriceTax",
            "OurPriceTaxDiscount",
            "ShippingTax",
            "ShippingTaxDiscount",
            "MarketplaceFacilitatorTax-Principal",
            "MarketplaceFacilitatorTax-Shipping",
            "MarketplaceFacilitatorVAT-Principal",
            "MarketplaceFacilitatorVAT-Shipping",
            "LowValueGoodsTax-Principal",
            "LowValueGoodsTax-Shipping",
        ):
            amount_type = (
                "TAX_WITHHELD"
                if name.startswith(("Marketplace", "LowValue"))
                else ("SHIPPING_TAX" if name.startswith("Shipping") else "PRODUCT_TAX")
            )
            add(transaction_type, ("Tax", name), amount_type)
        for fee, amount_type in {
            "Commission": "REFUNDED_REFERRAL_FEES" if refund else "REFERRAL_FEES",
            "FBAPerUnitFulfillmentFee": "FBA_FULFILLMENT_FEES",
            "ShippingChargeback": "SHIPPING_CHARGEBACKS",
            "RefundCommission": "REFUND_COMMISSION",
        }.items():
            for detail in ("Base", "Tax", "Promo"):
                add(transaction_type, ("AmazonFees", fee, detail), amount_type)
        for fee in ("DigitalServicesFee", "DigitalServicesFeeFBA"):
            for detail in ("Base", "Tax"):
                add(transaction_type, ("DigitalServicesFee", fee, detail), "DIGITAL_SERVICES_FEES")
        add(transaction_type, (), "ZERO_ACTIVITY")
    for name in ("PointsDeductionPrincipal", "RestockingDeductionPrincipal"):
        add("Refund", ("Other", name), "POINTS" if name.startswith("Points") else "RESTOCKING")
    add("Shipment", ("Other", "GiftwrapPrincipal"), "GIFT_WRAP_CREDITS")
    add("Shipment", ("Tax", "GiftwrapTax"), "GIFT_WRAP_TAX")
    for detail in ("Base", "Tax"):
        add("Shipment", ("AmazonFees", "GiftwrapChargeback", detail), "GIFT_WRAP_CHARGEBACKS")
    for name, amount_type in {
        "FBAInventoryReimbursement": "INVENTORY_REIMBURSEMENTS",
        "FBAReversedReimbursement": "INVENTORY_REIMBURSEMENT_REVERSALS",
    }.items():
        add("FBAInventoryReimbursement", (name,), amount_type)
    for transaction_type in ("RemovalShipment", "Adjustment"):
        add(transaction_type, ("RecommerceLiquidation",), "LIQUIDATION_PROCEEDS")
        add(transaction_type, ("AmazonFees",), "LIQUIDATION_FEES")
        add(transaction_type, ("Tax", "TaxOnRevenue"), "PRODUCT_TAX")
    add("RemovalShipment", ("Tax", "MarketplaceFacilitatorTax-Principal"), "TAX_WITHHELD")
    for transaction_type, amount_type in (
        ("ServiceFee - Correction", "FULFILLMENT_FEE_CORRECTIONS"),
        ("ServiceFee - Reversal", "FULFILLMENT_FEE_REVERSALS"),
    ):
        for detail in ("Base", "Tax"):
            add(transaction_type, ("AmazonFees", "FBAPerUnitFulfillmentFee", detail), amount_type)
    for detail in ("Base", "Tax"):
        add("ProductAdsPayment", (detail,), "ADVERTISING")
    add(
        "ServiceFee",
        ("FBAFees", "HRRNonApparelRollup", "CustomerReturnHRRUnitFee", "Base"),
        "RETURNS_PROCESSING_FEES",
    )
    fees = {
        "FBAStorageFee": "STORAGE_FEES",
        "FBALongTermStorageFee": "AGED_STORAGE_FEES",
        "FBADisposalFee": "DISPOSAL_FEES",
        "FBARemovalFee": "REMOVAL_FEES",
        "FBAInboundConvenienceFee": "INBOUND_PLACEMENT_FEES",
        "FBAInboundTransportationFee": "INBOUND_TRANSPORTATION_FEES",
        "FBAInboundTransportationProgramFee": "INBOUND_TRANSPORTATION_PROGRAM_FEES",
        "LabelingFee": "LABELING_FEES",
        "Subscription": "SUBSCRIPTION_FEES",
        "EPRChargebackEcoFee": "EPR_FEES",
        "EPRChargebackServiceFee": "EPR_FEES",
        "FBAInboundDefectFee": "INBOUND_DEFECT_FEES",
        "CouponParticipationFee": "COUPON_FEES",
        "CouponPerformanceFee": "COUPON_FEES",
        "DealParticipationFee": "DEAL_FEES",
        "DealPerformanceFee": "DEAL_FEES",
    }
    wrappers = {
        "FBAStorageFee": "StorageBillingFee",
        "FBALongTermStorageFee": "LongTermStorageFee",
        "FBAInboundConvenienceFee": "InboundConvenienceCharge",
        "FBAInboundTransportationFee": "InboundTransportationFee",
        "FBAInboundTransportationProgramFee": "InboundTransportationFee",
        "FBAInboundDefectFee": "UnplannedServiceCharge",
    }
    add("SellerDealPayment", ("AmazonFees", "RunLightningDealFee", "Base"), "DEAL_FEES")
    for fee, amount_type in fees.items():
        for detail in ("Base", "Tax"):
            for root in ("AmazonFees", "FBAFees"):
                add("ServiceFee", (root, fee, detail), amount_type)
            if fee in wrappers:
                add("ServiceFee", ("FBAFees", wrappers[fee], fee, detail), amount_type)
            if fee.startswith(("Coupon", "Deal")):
                add("ServiceFee", ("AmazonFees", fee + "Rollup", fee, detail), amount_type)
    add("ServiceFee", ("AmazonFees", "FBADisposalFee", "Promo"), "DISPOSAL_FEES")
    add("ServiceFee", ("AmazonFees", "VineEnrollmentFee", "VineFee", "Base"), "VINE_FEES")
    add("Adjustment", ("CrossAccountDebtAdjustment",), "CROSS_ACCOUNT_ADJUSTMENTS")
    for leaf in ("Sales", "Expenses"):
        add("Adjustment", (leaf,), "CROSS_ACCOUNT_ADJUSTMENTS")
        add("Adjustment", (leaf, "CrossAccountDebtAdjustment"), "CROSS_ACCOUNT_ADJUSTMENTS")
    for leaf in ("ReserveDebit", "ReserveCredit"):
        add("Adjustment", (leaf,), "RESERVE_MOVEMENTS")
    add("Adjustment", ("FailedDisbursement",), "OTHER_ADJUSTMENTS")
    add("Adjustment", ("Tax",), "TAX_RECLASSIFICATION")
    add("DebtRecovery", ("DebtPayment",), "DEBT_RECOVERY")
    add("MiscellaneousLedgerAdjustment", ("Other",), "OTHER_ADJUSTMENTS")
    add("ServiceCharge", ("Other", "SupplyChainCreditRollUp", "MCCFCredit", "Base"), "MCF_CREDITS")
    for path in (("Expenses",), ("Sales", "FundTransfer")):
        add("Transfer", path, "BANK_TRANSFERS")
    for path in (
        ("Expenses", "RetrochargeReversal"),
        ("Sales", "Other"),
        ("Retrocharge", "BaseTax"),
        ("Retrocharge", "ShippingTax"),
        ("Tax", "MarketplaceFacilitatorTax-Principal"),
        ("Tax", "MarketplaceFacilitatorTax-Shipping"),
        ("Tax", "MarketplaceFacilitatorVAT-Principal"),
    ):
        add("Retrocharge", path, "TAX_RECLASSIFICATION")
    return result


FINANCES_TYPE_BY_SOURCE = MappingProxyType(_mapping())


def classify_finances_amount(transaction_type: str, path: tuple[str, ...]) -> FinancesType:
    try:
        return FINANCES_TYPE_BY_SOURCE[transaction_type, path]
    except KeyError:
        raise ValueError(
            f"Unsupported Finances monetary path: {transaction_type}/{'/'.join(path)}"
        ) from None


def classify_zero_amount(transaction_type: str, description: object) -> FinancesType:
    """Retain evidenced zero items without fabricating missing nonzero detail."""
    if transaction_type in {"Shipment", "Refund"}:
        return _BY_NAME["ZERO_ACTIVITY"]
    if transaction_type == "ServiceFee":
        if description == "FBAStorageBilling":
            return _BY_NAME["STORAGE_FEES"]
        if description == "FBADisposal":
            return _BY_NAME["DISPOSAL_FEES"]
        if description == "FBALongTermStorageBilling":
            return _BY_NAME["AGED_STORAGE_FEES"]
    raise ValueError("Unknown Finances zero-amount item without monetary breakdowns.")
