"""Lightweight, thread-safe in-memory sliding-window rate limiter."""

from __future__ import annotations

import math
import threading
import time
from collections import deque
from typing import Callable, Optional


class SlidingWindowRateLimiter:
    """Enforces a configurable per-key request quota over a sliding time window."""

    def __init__(self, clock: Optional[Callable[[], float]] = None) -> None:
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        self._events: dict[str, deque[float]] = {}

    def check(self, key: str, limit: int, window_seconds: int) -> tuple[bool, int]:
        """Record a request for key if allowed.

        Returns (allowed, retry_after_seconds).
        """
        now = self._clock()
        cutoff = now - window_seconds

        with self._lock:
            bucket = self._events.get(key)
            if bucket is None:
                bucket = deque()
                self._events[key] = bucket

            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= limit:
                retry_after = max(1, math.ceil(bucket[0] + window_seconds - now))
                return False, retry_after

            bucket.append(now)

            # Prune idle keys occasionally to bound memory usage.
            if len(self._events) > 4096:
                stale = [k for k, q in self._events.items() if not q or q[-1] <= cutoff]
                for k in stale:
                    del self._events[k]

            return True, 0

    def reset(self) -> None:
        """Clear all recorded rate-limit buckets (useful for tests)."""
        with self._lock:
            self._events.clear()
