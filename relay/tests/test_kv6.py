"""KV6 positions and KV17 cancellations from NDOV (fixtures trimmed from real messages)."""
import xml.etree.ElementTree as ET

import pytest

from conftest import FIXTURES, xml
from relay import iso

RECV = iso('2026-12-09T09:15:20+01:00')
U073 = '2026-12-09:CXX:U073:26'


def test_prefixed_namespace_position_delay_and_out_of_box(relay):
    relay.rt = {U073: 'trip-73'}
    relay.trips = {'trip-73': ['route-73', 0]}
    relay.on_bison('/CXX/KV6posinfo', xml('kv6_cxx.xml'), RECV)

    assert list(relay.kv6) == [U073]  # Z461 (Zeeland) is outside the box
    v = relay.kv6[U073]
    assert v['src'] == 'kv6'
    assert (v['la'], v['lo']) == pytest.approx((52.09657, 5.08394), abs=1e-5)
    assert v['ts'] == int(iso('2026-12-09T09:15:17+01:00'))
    assert (v['tr'], v['r'], v['d']) == ('trip-73', 'route-73', 0)
    assert v['l'] == '9638'
    assert v['p'] == 197  # the position said 77 s late, the DELAY after it 197 s
    assert v['seen'] == RECV
    assert relay.src['kv6']['ok'] == int(RECV)


def test_default_namespace(relay):
    relay.on_bison('/QBUZZ/KV6posinfo', xml('kv6_qbuzz.xml'), RECV)
    v = relay.kv6['2026-12-09:QBUZZ:m387:1031']
    assert v['p'] == -163  # early
    assert 'tr' not in v   # no timetable: no trip


def test_byte_order_mark(relay):
    relay.on_bison('/KEOLIS/KV6posinfo', xml('kv6_keolis.xml'), RECV)
    assert '2026-12-09:KEOLIS:5395:42870' in relay.kv6


def test_only_the_named_dossier_is_read(relay):
    relay.on_bison('/CXX/KV17cvlinfo', xml('kv6_cxx.xml'), RECV)
    assert relay.kv6 == {}


def kv6_message(typ: str, ts: str, x: int | None = 134219, y: int | None = 456523, punct: int | None = None):
    pos = f'<rd-x>{x}</rd-x><rd-y>{y}</rd-y>' if x is not None else ''
    p = f'<punctuality>{punct}</punctuality>' if punct is not None else ''
    return ET.fromstring(
        '<VV_TM_PUSH xmlns="http://bison.connekt.nl/tmi8/kv6/msg"><KV6posinfo>'
        f'<{typ}><dataownercode>CXX</dataownercode><lineplanningnumber>U073</lineplanningnumber>'
        f'<operatingday>2026-12-09</operatingday><journeynumber>26</journeynumber>'
        f'<timestamp>{ts}</timestamp>{p}{pos}</{typ}></KV6posinfo></VV_TM_PUSH>')


def test_older_fix_is_ignored(relay):
    relay.on_bison('/CXX/KV6posinfo', kv6_message('ONROUTE', '2026-12-09T09:15:17+01:00', 134219), RECV)
    relay.on_bison('/CXX/KV6posinfo', kv6_message('ONROUTE', '2026-12-09T09:15:10+01:00', 135000), RECV)
    assert relay.kv6[U073]['lo'] == pytest.approx(5.08394, abs=1e-5)


def test_punctuality_is_kept_when_a_position_has_none(relay):
    relay.on_bison('/CXX/KV6posinfo', kv6_message('ONROUTE', '2026-12-09T09:15:00+01:00', punct=60), RECV)
    relay.on_bison('/CXX/KV6posinfo', kv6_message('ONROUTE', '2026-12-09T09:15:10+01:00'), RECV)
    assert relay.kv6[U073]['p'] == 60


def test_rd_minus_one_is_no_position(relay):
    # INIT and some ARRIVALs carry rd-x/rd-y -1: never draw those at RD (0, 0)
    relay.on_bison('/CXX/KV6posinfo', kv6_message('INIT', '2026-12-09T09:15:00+01:00', -1, -1, 30), RECV)
    assert relay.kv6 == {}


def test_end_and_leaving_the_box_remove_the_vehicle(relay):
    relay.on_bison('/CXX/KV6posinfo', kv6_message('ONROUTE', '2026-12-09T09:15:00+01:00'), RECV)
    relay.on_bison('/CXX/KV6posinfo', kv6_message('END', '2026-12-09T09:16:00+01:00', None), RECV)
    assert relay.kv6 == {}
    relay.on_bison('/CXX/KV6posinfo', kv6_message('ONROUTE', '2026-12-09T09:15:00+01:00'), RECV)
    relay.on_bison('/CXX/KV6posinfo', kv6_message('ONROUTE', '2026-12-09T09:16:00+01:00', 87440, 426999), RECV)
    assert relay.kv6 == {}


def test_kv17_cancel_and_recover(relay):
    key = '2026-12-09:CXX:U066:13'
    relay.on_bison('/CXX/KV17cvlinfo', xml('kv17_cxx_cancel.xml'), RECV)
    assert relay.cancelled == {}  # a journey not in the timetable is ignored

    relay.rt = {key: 'trip-66'}
    relay.on_bison('/CXX/KV17cvlinfo', xml('kv17_cxx_cancel.xml'), RECV)
    assert relay.cancelled == {'trip-66': RECV}

    recover = (FIXTURES / 'kv17_cxx_cancel.xml').read_text().replace('CANCEL>', 'RECOVER>')
    relay.on_bison('/CXX/KV17cvlinfo', ET.fromstring(recover), RECV + 60)
    assert relay.cancelled == {}
