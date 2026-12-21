"""Shared pytest fixtures for BriefReady backend tests."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from main import rate_limiter  # noqa: E402


@pytest.fixture(autouse=True)
def _reset_rate_limiter() -> None:
    """Keep tests isolated from each other's per-IP rate-limit counters."""
    rate_limiter.reset()
