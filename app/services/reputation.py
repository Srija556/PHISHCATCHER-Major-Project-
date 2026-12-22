from typing import Optional

from ..models import ReputationEntry


def candidate_domains(host: str) -> list[str]:
    """The host and each parent domain: a.b.example.com -> [a.b.example.com, b.example.com, example.com]."""
    labels = host.lower().strip(".").split(".")
    return [".".join(labels[i:]) for i in range(len(labels) - 1)] or [host]


def lookup(host: str) -> Optional[dict]:
    """Most specific allow/block entry matching the host. Blocklist wins on ties."""
    domains = candidate_domains(host)
    entries = ReputationEntry.query.filter(ReputationEntry.domain.in_(domains)).all()
    if not entries:
        return None
    entries.sort(key=lambda e: (-len(e.domain), e.list_type != "block"))
    return entries[0].to_dict()


def normalize_domain(raw: str) -> str:
    domain = (raw or "").strip().lower()
    for prefix in ("https://", "http://"):
        if domain.startswith(prefix):
            domain = domain[len(prefix):]
    domain = domain.split("/")[0].split(":")[0].strip(".")
    if not domain or "." not in domain or len(domain) > 253 or any(c.isspace() for c in domain):
        raise ValueError("Enter a valid domain such as example.com.")
    return domain
