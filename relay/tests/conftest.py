import struct
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import relay as relay_mod  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / 'fixtures'


def xml(name: str):
    """Parse a fixture as the relay does: from the raw bytes of the message."""
    return ET.fromstring((FIXTURES / name).read_bytes())


@pytest.fixture
def relay():
    """A relay for the scene's box, with no timetable (load_day is never called)."""
    return relay_mod.Relay(relay_mod.make_inbox(relay_mod.BBOX), '/nonexistent')


# ---- a tiny protobuf writer, enough to build GTFS-realtime feeds by hand ------------------------------

def varint(n: int) -> bytes:
    out = bytearray()
    while n >= 0x80:
        out.append((n & 0x7F) | 0x80)
        n >>= 7
    out.append(n)
    return bytes(out)


def msg(*fields) -> bytes:
    """fields: (number, value) or (number, value, wire); value int, float (wire 5 or 1), str, bytes or a
    list of fields (a nested message)."""
    out = bytearray()
    for f in fields:
        num, val, wire = (*f, None) if len(f) == 2 else f
        if isinstance(val, float) and wire == 5:
            out += varint(num << 3 | 5) + struct.pack('<f', val)
        elif isinstance(val, float) and wire == 1:
            out += varint(num << 3 | 1) + struct.pack('<d', val)
        elif isinstance(val, int):
            out += varint(num << 3) + varint(val)
        else:
            b = val.encode() if isinstance(val, str) else val if isinstance(val, bytes) else msg(*val)
            out += varint(num << 3 | 2) + varint(len(b)) + b
    return bytes(out)
