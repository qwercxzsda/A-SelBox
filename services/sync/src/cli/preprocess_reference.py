"""Replay an archived reference answer using the current preprocessing rules."""

import argparse
import logging
from collections.abc import Sequence
from pathlib import Path

from ..database.connection import PostgresDatabaseConnection
from ..reference.publication import preprocess_reference
from .archive_common import add_archive_arguments, archive_storage_from_args
from .common import initialize_cli

_LOG = logging.getLogger(__name__)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    add_archive_arguments(parser)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = initialize_cli(build_parser(), argv)
    try:
        with PostgresDatabaseConnection(args.database_url) as database:
            preprocess_reference(database, archive_storage_from_args(args), args.manifest)
        return 0
    except Exception as error:
        _LOG.error("Reference preprocessing failed [exception_type=%s].", type(error).__name__)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
