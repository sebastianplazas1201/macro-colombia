"""Cliente HTTP compartido: reintentos con backoff, timeouts y User-Agent identificable."""
from __future__ import annotations

from functools import lru_cache

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from .settings import USER_AGENT


@lru_cache
def session() -> requests.Session:
    s = requests.Session()
    retry = Retry(total=4, backoff_factor=1.5, status_forcelist=(429, 500, 502, 503, 504),
                  allowed_methods=("GET", "HEAD"))
    s.mount("https://", HTTPAdapter(max_retries=retry))
    s.headers.update({"User-Agent": USER_AGENT})
    return s


def get(url: str, params: dict | None = None, timeout: int = 180) -> requests.Response:
    return session().get(url, params=params, timeout=timeout)
