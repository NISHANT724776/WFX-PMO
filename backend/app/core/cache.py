"""A small in-memory cache for the read-heavy summaries (project summary, portfolio report).

An entry is used only while (a) it is younger than TTL seconds and (b) nothing has been committed anywhere since it was stored, so a number on a
dashboard is never older than the last change. One process only: with several workers each keeps its own copy, still bounded by TTL."""
import copy
import threading
import time

from sqlalchemy import event
from sqlalchemy.orm import Session

TTL = 60
MAX = 400
_lock = threading.Lock()
_gen = 0
_store: dict = {}


@event.listens_for(Session, "after_commit")
def _bump(_session) -> None:
    global _gen
    _gen += 1


def get(key):
    with _lock:
        e = _store.get(key)
        if e and e[0] == _gen and time.monotonic() - e[1] < TTL:
            return copy.deepcopy(e[2])
    return None


def put(key, value):
    with _lock:
        if len(_store) >= MAX:
            _store.clear()
        _store[key] = (_gen, time.monotonic(), copy.deepcopy(value))
    return value


def clear() -> None:
    with _lock:
        _store.clear()
