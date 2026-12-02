"""Wait for the parts of a disposable stack that the CLI starts but does not wait for."""

import time
from typing import Protocol
from uuid import uuid4

import httpx

from services.db.supabase.tests.e2e.mailbox import Mailbox

_ATTEMPTS = 40
# Auth sends one address one email of each kind per second.
_PAUSE_SECONDS = 1.5


class StackRequest(Protocol):
    def __call__(
        self, method: str, path: str, *, admin: bool = False, json: object = None
    ) -> httpx.Response: ...


def await_invitations_function(request: StackRequest) -> None:
    for _ in range(_ATTEMPTS):
        if request("OPTIONS", "/functions/v1/invitations").status_code == 204:
            return
        time.sleep(_PAUSE_SECONDS)
    raise RuntimeError("The invitations function did not start.")


def await_email_templates(request: StackRequest, mailbox: Mailbox) -> None:
    """Send emails to a throwaway account until they are the repository's.

    Auth starts before the gateway that serves the templates. It sends its own emails meanwhile
    and tries to load the templates again every ten seconds.
    """
    probe = {"email": f"template-probe-{uuid4().hex}@example.invalid"}
    for attempt in range(1, _ATTEMPTS + 1):
        invited = request("POST", "/auth/v1/invite", admin=True, json=probe).raise_for_status()
        request("POST", "/auth/v1/recover", json=probe).raise_for_status()
        emails = mailbox.wait_for(probe["email"], count=2 * attempt)[-2:]
        if all("#token_hash=" in email.html for email in emails):
            user = "/auth/v1/admin/users/" + invited.json()["id"]
            request("DELETE", user, admin=True).raise_for_status()
            return
        time.sleep(_PAUSE_SECONDS)
    raise RuntimeError("Auth did not load the email templates.")
