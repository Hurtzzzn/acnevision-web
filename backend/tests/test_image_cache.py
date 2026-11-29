from app.core.image_cache import ImageCache


def test_image_cache_expires_entries_and_evicts_oldest_when_full():
    now = [0.0]
    cache = ImageCache(ttl_seconds=10, max_items=1, clock=lambda: now[0])

    cache.put("first", {"value": 1})
    assert cache.get("first") == {"value": 1}

    cache.put("second", {"value": 2})
    assert cache.get("first") is None
    assert cache.get("second") == {"value": 2}

    now[0] = 10.0
    assert cache.get("second") is None
