import threading
import time
from collections import OrderedDict
from typing import Any, Dict, Optional


class ImageCache:
    def __init__(self, ttl_seconds: float, max_items: int, clock=time.monotonic):
        self.ttl_seconds = ttl_seconds
        self.max_items = max_items
        self._clock = clock
        self._items: OrderedDict[str, tuple[float, Dict[str, Any]]] = OrderedDict()
        self._lock = threading.Lock()

    def put(self, key: str, value: Dict[str, Any]) -> None:
        with self._lock:
            self._items[key] = (self._clock() + self.ttl_seconds, value)
            self._items.move_to_end(key)
            while len(self._items) > self.max_items:
                self._items.popitem(last=False)

    def get(self, key: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            item = self._items.get(key)
            if item is None:
                return None
            expires_at, value = item
            if self._clock() >= expires_at:
                del self._items[key]
                return None
            return value

    def clear(self) -> None:
        with self._lock:
            self._items.clear()
