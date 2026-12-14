"""decode_vehicle_positions (OVapi GTFS-realtime), the same cases as worker/test/pb.test.ts."""
import pytest

from conftest import msg
from relay import decode_vehicle_positions

T = 1_765_270_516  # above 2^28: a five-byte varint


def entity(eid, lat, lon, *extra):
    return (2, [
        (1, eid),
        (4, [
            (1, [(1, f'trip-{eid}'), (5, f'route-{eid}'), (6, 1)]),
            (2, [(1, lat, 5), (2, lon, 5), (3, 270.0, 5), (5, 12.5, 5)]),
            (3, 7),
            (5, T - 30),
            (8, [(1, 'internal'), (2, f'label-{eid}')]),
            *extra,
        ]),
    ])


def feed(*entities):
    return msg((1, [(1, '2.0'), (3, T)]), *entities)


def everywhere(la, lo):
    return True


def test_reads_every_field_we_use():
    [v] = decode_vehicle_positions(feed(entity('a', 52.09, 5.12)), everywhere)
    assert v['id'] == 'a'
    assert (v['tr'], v['r'], v['d'], v['ts'], v['l']) == ('trip-a', 'route-a', 1, T - 30, 'label-a')
    assert v['la'] == pytest.approx(52.09, abs=1e-5)
    assert v['lo'] == pytest.approx(5.12, abs=1e-5)


def test_inbox_filters_and_entities_without_position_are_dropped():
    no_pos = (2, [(1, 'nopos'), (4, [(1, [(1, 'trip')])])])
    got = decode_vehicle_positions(feed(entity('in', 52.0, 5.0), entity('out', 52.0, 7.0), no_pos),
                                   lambda la, lo: lo < 6)
    assert [v['id'] for v in got] == ['in']


def test_skips_unknown_fields_of_every_wire_type():
    unknown = [(99, 42), (98, 1.5, 1), (97, 'x'), (96, 2.5, 5)]
    buf = msg((1, [(3, T), *unknown]), *unknown, entity('a', 52.0, 5.0, *unknown))
    [v] = decode_vehicle_positions(buf, everywhere)
    assert v['l'] == 'label-a'


@pytest.mark.parametrize('n', [0, 127, 128, 2 ** 28, 2 ** 32 + 5, 2 ** 40])
def test_large_varints(n):
    bare = (2, [(1, 'b'), (4, [(2, [(1, 52.0, 5), (2, 5.0, 5)]), (5, n)])])
    [v] = decode_vehicle_positions(feed(bare), everywhere)
    assert v['ts'] == n


def test_empty_feed():
    assert decode_vehicle_positions(b'', everywhere) == []
