import math

import pytest

from relay import BBOX, make_inbox, rd_to_wgs84, read_bbox


def metres(a, b):
    """Rough distance in metres between two (lat, lon) points (fine at this scale)."""
    dy = (a[0] - b[0]) * 111_320
    dx = (a[1] - b[1]) * 111_320 * math.cos(math.radians(a[0]))
    return math.hypot(dx, dy)


def test_rd_origin_is_amersfoort():
    assert rd_to_wgs84(155000, 463000) == pytest.approx((52.15517440, 5.38720621), abs=1e-9)


@pytest.mark.parametrize('rd, wgs', [
    # (RD x, y) -> (lat, lon) from pyproj (EPSG:28992 -> EPSG:4326); the polynomial is within 0.3 m of it
    ((136857.6, 455948.9), (52.091500, 5.122473)),   # Utrecht centre
    ((121687.0, 487484.0), (52.374218, 4.898010)),   # Amsterdam centre
    ((92565.0, 437428.0), (51.921826, 4.479592)),    # Rotterdam centre
    ((188000.0, 316000.0), (50.832907, 5.855601)),   # Maastricht, far from the origin
])
def test_rd_to_wgs84_within_a_metre(rd, wgs):
    assert metres(rd_to_wgs84(*rd), wgs) < 1.0


def test_inbox_edges_are_inside():
    inbox = make_inbox(BBOX)
    lo0, la0, lo1, la1 = map(float, BBOX.split(','))
    assert inbox(la0, lo0) and inbox(la1, lo1)
    assert not inbox(la0 - 1e-6, lo0)
    assert not inbox(la1, lo1 + 1e-6)
    assert inbox(52.0907, 5.1214)        # the Dom
    assert not inbox(52.3729, 4.8936)    # Amsterdam


def test_inbox_takes_lat_then_lon():
    # BBOX is written lon,lat,lon,lat; the inbox is called (lat, lon): swapping them would empty the map
    inbox = make_inbox(BBOX)
    assert not inbox(5.1214, 52.0907)


def test_bbox_comes_from_the_worker_config():
    # one place for the box (#59): the relay reads the Worker's BBOX var, so the two drop the same vehicles
    assert BBOX == read_bbox()
    lo0, la0, lo1, la1 = map(float, BBOX.split(','))
    assert lo0 < 5.1214 < lo1 and la0 < 52.0907 < la1   # around the Dom
    assert lo1 - lo0 < 1 and la1 - la0 < 1              # and city-sized, not a typo of a whole degree


@pytest.mark.parametrize('line', [
    '"REFRESHES_PER_MINUTE": "2"',            # no BBOX at all
    '"BBOX": "4.9687,51.9967,5.2733"',        # three numbers
    '"BBOX": "51.9967,4.9687,52.1843,5.2733"',  # lat and lon swapped: still min < max, but not in the Netherlands
    '"BBOX": "5.2733,51.9967,4.9687,52.1843"',  # max before min
    '"BBOX": "4.9687,51.9967,5.2733,x"',      # not a number
])
def test_bad_bbox_stops_the_relay(tmp_path, line):
    f = tmp_path / 'wrangler.jsonc'
    f.write_text('{ "vars": { ' + line + ' } }')
    with pytest.raises(ValueError):
        read_bbox(f)
