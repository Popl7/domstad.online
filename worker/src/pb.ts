// Minimal protobuf reader for the GTFS-realtime VehiclePosition subset we need.
// Spec: https://gtfs.org/realtime/reference/  (field numbers below)

class Reader {
  pos = 0;
  buf: Uint8Array;
  view: DataView;
  constructor(buf: Uint8Array) {
    this.buf = buf;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  get end() { return this.pos >= this.buf.length; }
  varint(): number {
    let result = 0, shift = 0, b: number;
    do {
      b = this.buf[this.pos++];
      if (shift < 28) result |= (b & 0x7f) << shift;
      else result += (b & 0x7f) * 2 ** shift;
      shift += 7;
    } while (b & 0x80);
    return result;
  }
  bytes(): Uint8Array {
    const len = this.varint();
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }
  float(): number { const v = this.view.getFloat32(this.pos, true); this.pos += 4; return v; }
  double(): number { const v = this.view.getFloat64(this.pos, true); this.pos += 8; return v; }
  skip(wire: number) {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) { const n = this.varint(); this.pos += n; }
    else if (wire === 5) this.pos += 4;
    else throw new Error(`unsupported wire type ${wire}`);
  }
}

const td = new TextDecoder();

function each(buf: Uint8Array, fn: (field: number, wire: number, r: Reader) => boolean | void) {
  const r = new Reader(buf);
  while (!r.end) {
    const tag = r.varint();
    const field = tag >>> 3, wire = tag & 7;
    if (!fn(field, wire, r)) r.skip(wire);
  }
}

export interface RtVehicle {
  id: string;
  tripId?: string;
  routeId?: string;
  dir?: number;
  lat: number;
  lon: number;
  bearing?: number;
  speed?: number;
  ts?: number;
  stopSeq?: number;
  label?: string;
}

type Keep = (lat: number, lon: number) => boolean;
interface Raw { id?: Uint8Array; trip?: Uint8Array; route?: Uint8Array; label?: Uint8Array }

/** Decode vehicle positions. `keep` is applied before any string is decoded, so filtering
 *  ~4000 national vehicles down to one city stays cheap (Workers free plan: 10 ms CPU). */
export function decodeVehiclePositions(buf: Uint8Array, keep: Keep = () => true): { ts: number; vehicles: RtVehicle[] } {
  let ts = 0;
  const vehicles: RtVehicle[] = [];
  each(buf, (f, w, r) => {
    if (f === 1 && w === 2) { // header
      each(r.bytes(), (hf, hw, hr) => { if (hf === 3 && hw === 0) { ts = hr.varint(); return true; } });
      return true;
    }
    if (f === 2 && w === 2) { // entity
      const v: RtVehicle = { id: '', lat: NaN, lon: NaN };
      const raw: Raw = {};
      each(r.bytes(), (ef, ew, er) => {
        if (ef === 1 && ew === 2) { raw.id = er.bytes(); return true; }
        if (ef === 4 && ew === 2) { decodeVehicle(er.bytes(), v, raw); return true; }
      });
      if (Number.isFinite(v.lat) && keep(v.lat, v.lon)) {
        v.id = raw.id ? td.decode(raw.id) : '';
        if (raw.trip) v.tripId = td.decode(raw.trip);
        if (raw.route) v.routeId = td.decode(raw.route);
        if (raw.label) v.label = td.decode(raw.label);
        vehicles.push(v);
      }
      return true;
    }
  });
  return { ts, vehicles };
}

function decodeVehicle(buf: Uint8Array, v: RtVehicle, raw: Raw) {
  each(buf, (f, w, r) => {
    if (f === 1 && w === 2) { // TripDescriptor
      each(r.bytes(), (tf, tw, tr) => {
        if (tf === 1 && tw === 2) { raw.trip = tr.bytes(); return true; }
        if (tf === 5 && tw === 2) { raw.route = tr.bytes(); return true; }
        if (tf === 6 && tw === 0) { v.dir = tr.varint(); return true; }
      });
      return true;
    }
    if (f === 2 && w === 2) { // Position
      each(r.bytes(), (pf, pw, pr) => {
        if (pf === 1 && pw === 5) { v.lat = pr.float(); return true; }
        if (pf === 2 && pw === 5) { v.lon = pr.float(); return true; }
        if (pf === 3 && pw === 5) { v.bearing = pr.float(); return true; }
        if (pf === 5 && pw === 5) { v.speed = pr.float(); return true; }
      });
      return true;
    }
    if (f === 3 && w === 0) { v.stopSeq = r.varint(); return true; }
    if (f === 5 && w === 0) { v.ts = r.varint(); return true; }
    if (f === 8 && w === 2) { // VehicleDescriptor
      each(r.bytes(), (df, dw, dr) => { if (df === 2 && dw === 2) { raw.label = dr.bytes(); return true; } });
      return true;
    }
  });
}
