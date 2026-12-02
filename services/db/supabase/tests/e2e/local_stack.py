"""Disposable local Supabase services for real HTTP workflow tests.

The CLI starts a separate Docker project from the repository migrations. No
production configuration, dotenv file, linked project, or existing DB is used.
"""

import json
import logging
import os
import re
import shutil
import signal
import socket
import subprocess
import tomllib
from collections.abc import Generator
from contextlib import ExitStack, contextmanager, suppress
from pathlib import Path
from tempfile import TemporaryDirectory
from types import TracebackType
from typing import BinaryIO, Self, cast
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
import psycopg

from services.db.supabase.tests.e2e.mailbox import Mailbox
from services.db.supabase.tests.e2e.readiness import (
    await_email_templates,
    await_invitations_function,
)

_PROJECT_PATTERN = re.compile(r"aselbox_e2e_[0-9a-f]{12}")
_EXCLUDED_SERVICES = (
    "realtime",
    "imgproxy",
    "postgres-meta",
    "studio",
    "logflare",
    "vector",
    "supavisor",
)
_ACCOUNT_SERVICES = ("mailpit", "edge-runtime")
# The mail port comes last: only a stack with account services needs one.
_CONFIGURED_PORTS = {
    54321: ("api", "port"),
    54322: ("db", "port"),
    54320: ("db", "shadow_port"),
    54324: ("local_smtp", "port"),
}
_SCHEDULED_JOBS = ("company-payout-reports", "default-reference-assignments")


def require_local_endpoint(url: str, *, port: int, database: bool = False) -> None:
    """Require the exact loopback listener allocated for this disposable stack."""
    try:
        parsed = urlsplit(url)
        valid = (
            parsed.hostname in {"127.0.0.1", "localhost", "::1"}
            and parsed.port == port
            and not parsed.query
            and not parsed.fragment
            and url == url.strip()
        )
        if database:
            valid = valid and (
                parsed.scheme == "postgresql"
                and parsed.username == "postgres"
                and parsed.path == "/postgres"
            )
        else:
            valid = valid and (
                parsed.scheme == "http"
                and parsed.username is None
                and parsed.password is None
                and parsed.path in {"", "/"}
            )
    except ValueError:
        valid = False
    if not valid:
        raise ValueError("End-to-end tests require their disposable local Supabase endpoint.")


def _command(
    arguments: list[str],
    *,
    env: dict[str, str],
    timeout: int = 60,
    stdin: BinaryIO | int = subprocess.DEVNULL,
) -> str:
    """Capture CLI output because status/start can include local credentials."""
    try:
        with subprocess.Popen(  # noqa: S603 - fixed local CLI commands, never shell input
            arguments,
            env=env,
            stdin=stdin,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            start_new_session=True,
        ) as process:
            try:
                stdout, stderr = process.communicate(timeout=timeout)
            except BaseException as error:
                # The new session makes this group ours, including CLI helpers.
                with suppress(ProcessLookupError):
                    os.killpg(process.pid, signal.SIGKILL)
                _, stderr = process.communicate()
                if isinstance(error, subprocess.TimeoutExpired):
                    diagnostics = _safe_diagnostics(stderr or error.stderr)
                    raise RuntimeError(
                        f"Local test command {arguments[0]} {arguments[1]} timed out.\n"
                        + diagnostics
                    ) from None
                raise
    except OSError:
        raise RuntimeError(f"Local test command {arguments[0]} {arguments[1]} failed.") from None
    if process.returncode:
        raise RuntimeError(
            f"Local test command {arguments[0]} {arguments[1]} exited {process.returncode}.\n"
            + _safe_diagnostics(stderr)
        )
    return stdout


def _safe_diagnostics(output: str | bytes | None) -> str:
    """Retain startup errors without printing CLI credentials or connection strings."""
    if isinstance(output, bytes):
        output = output.decode(errors="replace")
    lines = (output or "").splitlines()
    sensitive = re.compile(
        r"key|token|secret|password|authorization|postgres(?:ql)?://|eyJ[\w-]+\."
        r"|[a-z][a-z0-9+.-]*://[^\s/@]+@",
        re.I,
    )
    return "\n".join(
        "[credential-bearing line omitted]" if sensitive.search(line) else line
        for line in lines[-15:]
    )


def _local_docker_environment() -> dict[str, str]:
    """Do not inherit cloud Supabase credentials, dotenv, or endpoint overrides."""
    allowed = ("PATH", "HOME", "TMPDIR", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG")
    env = {name: os.environ[name] for name in allowed if name in os.environ}
    host = env.get("DOCKER_HOST", "")
    if env.get("DOCKER_CONTEXT") or not host:
        host = _command(
            ["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], env=env
        ).strip()
    if not host.startswith("unix://"):
        raise ValueError("End-to-end tests require a local Docker Unix socket.")
    # Pin later commands even if the selected context changes during the tests.
    env.pop("DOCKER_CONTEXT", None)
    env["DOCKER_HOST"] = host
    return env


def _available_ports(count: int) -> tuple[int, ...]:
    with ExitStack() as stack:
        sockets = [stack.enter_context(socket.socket()) for _ in range(count)]
        for listener in sockets:
            listener.bind(("127.0.0.1", 0))
        return tuple(listener.getsockname()[1] for listener in sockets)


@contextmanager
def _isolated_libpq_environment() -> Generator[None]:
    """Prevent ambient libpq settings from overriding the verified local DSN."""
    original = {name: value for name, value in os.environ.items() if name.startswith("PG")}
    for name in original:
        os.environ.pop(name)
    try:
        yield
    finally:
        for name in tuple(os.environ):
            if name.startswith("PG"):
                os.environ.pop(name)
        os.environ.update(original)


class LocalSupabaseStack:
    """Own and clean up one isolated stack; no configurable remote target exists.

    Account services are the Edge Function runtime, which serves the invitations function, and
    Mailpit, which receives the emails that Auth renders with the repository's templates.
    """

    def __init__(self, *, account_services: bool = False) -> None:
        self.project_id = "aselbox_e2e_" + uuid4().hex[:12]
        self.api_url = ""
        self.database_url = ""
        self.publishable_key = ""
        self.secret_key = ""
        self.anon_key = ""
        self.service_key = ""
        self.jwt_secret = ""
        self._account_services = account_services
        self._mailbox: Mailbox | None = None
        self._docker_environment: dict[str, str] = {}
        self._cleanup = ExitStack()

    def __enter__(self) -> Self:
        try:
            self._cleanup.enter_context(_isolated_libpq_environment())
            self._start()
        except BaseException:
            self._cleanup.close()
            raise
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self._cleanup.close()

    def _start(self) -> None:
        env = self._docker_environment = _local_docker_environment()
        root = Path(self._cleanup.enter_context(TemporaryDirectory(prefix=self.project_id + "_")))
        # Public Supabase images need no saved registry credentials or keychain
        # helper. The already validated Unix socket keeps this client local.
        docker_config = root / "docker"
        docker_config.mkdir()
        (docker_config / "config.json").write_text('{"auths": {}}', encoding="utf-8")
        env["DOCKER_CONFIG"] = str(docker_config)
        ports = self._write_project(root / "supabase")
        self._start_services(root, env)
        self._read_status(_status(root, env), ports)
        self._pause_schedulers()
        logging.getLogger("httpx").setLevel(logging.WARNING)
        logging.getLogger("httpcore").setLevel(logging.WARNING)
        if self._account_services:
            await_invitations_function(self.request)
            await_email_templates(self.request, self.mailbox)

    def _write_project(self, project: Path) -> tuple[int, ...]:
        """Copy the repository's configuration, changing only the identity and the ports."""
        ports = _available_ports(4 if self._account_services else 3)
        source = Path(__file__).parents[2]
        config = (source / "config.toml").read_text(encoding="utf-8")
        config = re.sub(
            r"^project_id = .*$", f'project_id = "{self.project_id}"', config, flags=re.M
        )
        listeners = list(zip(_CONFIGURED_PORTS.items(), ports, strict=False))
        for (original, _), port in listeners:
            config = re.sub(rf"\b{original}\b", str(port), config)
        configured = tomllib.loads(config)
        if configured.get("project_id") != self.project_id or any(
            configured.get(section, {}).get(key) != port for (_, (section, key)), port in listeners
        ):
            raise ValueError("Could not isolate the Supabase project identity and ports.")
        project.mkdir()
        (project / "config.toml").write_text(config, encoding="utf-8")
        for directory in ("migrations", "functions", "templates"):
            shutil.copytree(source / directory, project / directory)
        return ports

    def _start_services(self, root: Path, env: dict[str, str]) -> None:
        network = self.project_id + "_network"
        _command(
            [
                "docker",
                "network",
                "create",
                "-o",
                "com.docker.network.bridge.host_binding_ipv4=127.0.0.1",
                network,
            ],
            env=env,
        )
        self._cleanup.callback(_command, ["docker", "network", "rm", network], env=env)
        self._cleanup.callback(self._stop, root, env)
        excluded = _EXCLUDED_SERVICES + (() if self._account_services else _ACCOUNT_SERVICES)
        _command(
            [
                "supabase",
                "start",
                "--workdir",
                str(root),
                "--network-id",
                network,
                "--exclude",
                ",".join(excluded),
            ],
            env=env,
            timeout=600,
        )

    def _read_status(self, status: dict[str, object], ports: tuple[int, ...]) -> None:
        self._api_port, database_port, _, *mail_ports = ports
        self.api_url = _status_text(status, "API_URL")
        self.database_url = _status_text(status, "DB_URL")
        require_local_endpoint(self.api_url, port=self._api_port)
        require_local_endpoint(self.database_url, port=database_port, database=True)
        self.publishable_key = _status_text(status, "PUBLISHABLE_KEY")
        self.secret_key = _status_text(status, "SECRET_KEY")
        self.anon_key = _status_text(status, "ANON_KEY")
        self.service_key = _status_text(status, "SERVICE_ROLE_KEY")
        self.jwt_secret = _status_text(status, "JWT_SECRET")
        if self._account_services:
            mail_url = _status_text(status, "MAILPIT_URL")
            require_local_endpoint(mail_url, port=mail_ports[0])
            self._mailbox = Mailbox(mail_url)

    def _pause_schedulers(self) -> None:
        """Fixture setup must not race the production schedulers; installations keep theirs."""
        with psycopg.connect(self.database_url) as connection:
            jobs = connection.execute(
                "select jobid from cron.job where jobname = any(%s)", (list(_SCHEDULED_JOBS),)
            ).fetchall()
            if len(jobs) != len(_SCHEDULED_JOBS):
                raise RuntimeError("The application schedulers were not installed.")
            for (job,) in jobs:
                connection.execute("select cron.alter_job(%s,active:=false)", (job,))

    @property
    def mailbox(self) -> Mailbox:
        if self._mailbox is None:
            raise ValueError("Only a stack with account services receives email.")
        return self._mailbox

    def service_log(self, service: str) -> str:
        """The complete log of one service of this stack, both streams."""
        result = subprocess.run(  # noqa: S603 - fixed Docker command for our own container
            ["docker", "logs", f"supabase_{service}_{self.project_id}"],  # noqa: S607
            env=self._docker_environment,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=60,
            check=True,
        )
        return result.stdout

    def _stop(self, root: Path, env: dict[str, str]) -> None:
        if not _PROJECT_PATTERN.fullmatch(self.project_id):
            raise ValueError("Refusing to stop a project not owned by the end-to-end tests.")
        _command(
            [
                "supabase",
                "stop",
                "--workdir",
                str(root),
                "--project-id",
                self.project_id,
                "--no-backup",
            ],
            env=env,
            timeout=120,
        )

    def restore_dump(self, dump: Path) -> None:
        """Run a plain-SQL dump with psql inside this stack's own database container."""
        if not _PROJECT_PATTERN.fullmatch(self.project_id):
            raise ValueError("Refusing to restore into a project not owned by these tests.")
        container = "supabase_db_" + self.project_id
        psql = ["psql", "-X", "-U", "postgres", "-d", "postgres", "--set", "ON_ERROR_STOP=1"]
        with dump.open("rb") as source:
            try:
                _command(
                    ["docker", "exec", "-i", container, *psql],
                    env=self._docker_environment,
                    stdin=source,
                    timeout=1800,
                )
            except RuntimeError:
                # psql diagnostics can quote restored rows; report only the failure.
                raise RuntimeError("Restoring the dump into the disposable stack failed.") from None

    def request(
        self,
        method: str,
        path: str,
        *,
        token: str | None = None,
        admin: bool = False,
        json: object = None,
        params: dict[str, str] | None = None,
        content: bytes | None = None,
        headers: dict[str, str] | None = None,
    ) -> httpx.Response:
        require_local_endpoint(self.api_url, port=self._api_port)
        if not path.startswith("/") or path.startswith("//") or "\\" in path:
            raise ValueError("End-to-end HTTP requests require a local relative API path.")
        key = self.service_key if admin else self.anon_key
        with httpx.Client(timeout=30, trust_env=False, follow_redirects=False) as client:
            return client.request(
                method,
                self.api_url + path,
                headers={
                    "apikey": key,
                    "Authorization": "Bearer " + (token or key),
                    **(headers or {}),
                },
                json=json,
                params=params,
                content=content,
            )


def _status(root: Path, env: dict[str, str]) -> dict[str, object]:
    output = _command(["supabase", "status", "--workdir", str(root), "-o", "json"], env=env)
    return cast(dict[str, object], json.loads(output))


def _status_text(status: dict[str, object], key: str) -> str:
    value = status.get(key)
    if not isinstance(value, str) or not value:
        raise RuntimeError(f"Local Supabase status omitted {key}.")
    return value
