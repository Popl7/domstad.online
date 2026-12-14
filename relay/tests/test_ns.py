"""NS train positions (fixture trimmed from a real message)."""
import pytest

from conftest import xml
from relay import NS_FIX_AGE_S, iso

GPS = iso('2026-12-09T08:15:08Z')  # train 7427's first unit


def test_positions_units_and_consist_order(relay):
    relay.on_ns(xml('ns_positions.xml'), GPS + 10)
    assert set(relay.ns) == {'7427', '7429'}  # 7627 is near Arnhem, outside the box

    v = relay.ns['7427']
    assert v['id'] == 'ns:7427' and v['src'] == 'ns' and v['l'] == '7427'
    assert v['u'] == ['2339', '2324', '3040']  # sorted by Materieelvolgnummer, not by document order
    # the position, speed and heading come from the first unit in the consist
    assert (v['la'], v['lo']) == pytest.approx((52.065316, 5.26782), abs=1e-6)
    assert v['ts'] == int(GPS)
    assert (v['sp'], v['b']) == (0, 92)  # Richting 91.94 rounded
    assert relay.src['ns']['ok'] == int(GPS + 10)


def test_first_unit_without_a_fix_falls_back_to_the_next(relay):
    relay.on_ns(xml('ns_positions.xml'), GPS + 10)
    v = relay.ns['7429']
    assert v['lo'] == pytest.approx(5.266889, abs=1e-6)  # unit 2324's longitude
    assert v['ts'] == int(iso('2026-12-09T08:15:10Z'))


def test_stale_fix_drops_the_train(relay):
    relay.on_ns(xml('ns_positions.xml'), GPS + 10)
    relay.on_ns(xml('ns_positions.xml'), GPS + NS_FIX_AGE_S + 10)  # parked train, same old GPS time
    assert relay.ns == {}
