"""snapshot(): what goes into vehicles.json."""
import relay as relay_mod
from relay import DVS_GONE_S, FORGET_S, SILENT_S

NOW = 1_765_270_000.0


def test_merge_forget_and_clean_up(relay, monkeypatch):
    monkeypatch.setattr(relay_mod.time, 'time', lambda: NOW)
    k = '2026-12-09:KEOLIS:5350:42282'
    relay.ov = {
        k: {'id': f'{k}:x', 'src': 'ov', 'la': 52.0, 'lo': 5.1, 'ts': int(NOW) - 20, 'tr': None, 'seen': NOW - 20},
        'only-ov': {'id': 'only-ov', 'src': 'ov', 'la': 52.0, 'lo': 5.1, 'ts': int(NOW) - 5, 'seen': NOW - 5},
    }
    relay.kv6 = {
        k: {'id': k, 'src': 'kv6', 'la': 52.1, 'lo': 5.2, 'ts': int(NOW) - 10, 'p': None, 'seen': NOW - 10},
        'old': {'id': 'old', 'src': 'kv6', 'la': 52.1, 'lo': 5.2, 'ts': 0, 'seen': NOW - FORGET_S - 1},
    }
    relay.ns = {'1234': {'id': 'ns:1234', 'src': 'ns', 'la': 52.0, 'lo': 5.0, 'ts': int(NOW), 'seen': NOW}}
    relay.cancelled = {'t1': NOW - 100, 't0': NOW - 86401}
    relay.dvs = {
        ('1', 'UT', NOW - 60): {'n': '1', 's': 'UT', 'p': NOW - 60, 'a': NOW - 60, 'bus': None, 'seen': NOW},
        ('2', 'UT', NOW - 9999): {'n': '2', 's': 'UT', 'p': NOW - 9999, 'a': NOW - DVS_GONE_S - 1, 'seen': NOW},
    }
    relay.src['kv6']['ok'] = relay.src['ns']['ok'] = int(NOW)

    snap = relay.snapshot()

    assert snap['t'] == int(NOW) and snap['by'] == 'relay'
    by_id = {v['id']: v for v in snap['v']}
    assert set(by_id) == {k, 'only-ov', 'ns:1234'}  # KV6 is newer than OVapi for k; 'old' is forgotten
    assert by_id[k]['src'] == 'kv6'
    assert 'old' not in relay.kv6
    assert all('seen' not in v for v in snap['v'])
    assert 'p' not in by_id[k]  # None values are left out
    assert snap['x'] == ['t1']
    assert snap['d'] == [{'n': '1', 's': 'UT', 'p': NOW - 60, 'a': NOW - 60}]
    assert snap['errors'] == []


def test_older_kv6_loses_to_ovapi(relay, monkeypatch):
    monkeypatch.setattr(relay_mod.time, 'time', lambda: NOW)
    relay.ov = {'k': {'id': 'k', 'src': 'ov', 'ts': int(NOW) - 5, 'seen': NOW}}
    relay.kv6 = {'k': {'id': 'k', 'src': 'kv6', 'ts': int(NOW) - 50, 'seen': NOW}}
    [v] = relay.snapshot()['v']
    assert v['src'] == 'ov'


def test_errors_for_silent_and_failing_sources(relay, monkeypatch):
    monkeypatch.setattr(relay_mod.time, 'time', lambda: NOW)
    relay.src['kv6']['ok'] = int(NOW) - SILENT_S - 1
    relay.src['ov']['err'] = 'HTTP 429'
    errors = relay.snapshot()['errors']
    assert f'kv6: no data for {SILENT_S}+ s' in errors
    assert 'ns: no data for 120+ s' in errors  # never heard from
    assert 'ov: HTTP 429' in errors
    assert not any(e.startswith('dvs') for e in errors)  # optional streams are not reported silent
