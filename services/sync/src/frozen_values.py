"""Detached, recursively immutable copies of nested domain mappings."""

from collections.abc import Mapping, Sequence
from types import MappingProxyType
from typing import cast


def freeze_mapping(value: Mapping[str, object], *, field_name: str) -> Mapping[str, object]:
    """Copy a string-keyed mapping and freeze nested mappings and sequences."""
    frozen: dict[str, object] = {}
    for key, item in cast(Mapping[object, object], value).items():
        if not isinstance(key, str) or not key:
            raise ValueError(f"{field_name} must contain only nonempty string keys.")
        frozen[key] = _freeze_value(item, field_name)
    return MappingProxyType(frozen)


def _freeze_value(value: object, field_name: str) -> object:
    if isinstance(value, Mapping):
        return freeze_mapping(cast(Mapping[str, object], value), field_name=field_name)
    if isinstance(value, set | bytearray | memoryview):
        raise ValueError(f"{field_name} contains an unsupported mutable container.")
    if isinstance(value, Sequence) and not isinstance(value, str | bytes):
        return tuple(_freeze_value(item, field_name) for item in cast(Sequence[object], value))
    return value
