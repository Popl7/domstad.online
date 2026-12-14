"""NS departure boards (InfoPlus DVS). The fixture is hand-written: no real message was captured yet."""
from conftest import FIXTURES, xml
import xml.etree.ElementTree as ET

from relay import iso

PLANNED = int(iso('2026-12-09T08:20:00Z'))
RECV = PLANNED - 600


def test_times_platforms_destination_and_bus(relay):
    relay.on_dvs(xml('dvs_ut.xml'), RECV)
    assert list(relay.dvs) == [('3083', 'UT', PLANNED)]
    d = relay.dvs[('3083', 'UT', PLANNED)]
    assert d == {'n': '3083', 's': 'UT', 'p': PLANNED, 'a': PLANNED + 300, 'pp': '5', 'ap': '7',
                 'bus': True, 'de': 'Arnhem Centraal', 'seen': RECV}
    assert relay.dvs_codes == set()  # 20 and 50 are known codes
    assert relay.src['dvs']['ok'] == int(RECV)


def variant(**swap: str):
    text = (FIXTURES / 'dvs_ut.xml').read_text()
    for old, new in swap.items():
        assert old in text
        text = text.replace(old, new)
    return ET.fromstring(text)


def test_no_actual_values_fall_back_to_planned(relay):
    root = variant(**{
        'InfoStatus="Actueel">2026-12-09T08:25:00.000Z': 'InfoStatus="Prognose">2026-12-09T08:25:00.000Z',
        '<ns2:SpoorNummer>7</ns2:SpoorNummer>': '',
        '<ns2:StationCode>AH</ns2:StationCode>': '<ns2:StationCode>NM</ns2:StationCode>',
        '<ns2:WijzigingType>50</ns2:WijzigingType>': '<ns2:WijzigingType>10</ns2:WijzigingType>',
    })
    relay.on_dvs(root, RECV)
    d = relay.dvs[('3083', 'UT', PLANNED)]
    assert d['a'] == PLANNED
    assert d['ap'] is None and d['bus'] is None
    assert 'de' not in d  # same end station as planned


def test_unknown_change_code_is_noted_once(relay):
    root = variant(**{'<ns2:WijzigingType>50<': '<ns2:WijzigingType>99<'})
    relay.on_dvs(root, RECV)
    relay.on_dvs(root, RECV + 1)
    assert relay.dvs_codes == {'99'}


def test_other_stations_and_arrivals_are_ignored(relay):
    relay.on_dvs(variant(**{'<ns2:StationCode>UT</ns2:StationCode>': '<ns2:StationCode>ASD</ns2:StationCode>'}), RECV)
    relay.on_dvs(variant(**{'InfoStatus="Gepland">2026-12-09T08:20': 'InfoStatus="Prognose">2026-12-09T08:20'}), RECV)
    assert relay.dvs == {}
    assert relay.src['dvs']['ok'] == int(RECV)  # the stream is alive even when nothing is kept
