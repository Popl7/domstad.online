"""Minimal binary glTF writer: one mesh, one primitive.

Attributes:
  POSITION  float32 VEC3
  _ATTR     uint8   VEC4  (class, shade, id_lo, id_hi)  -> three.js: geometry.attributes._attr
  _ROOF     uint8   VEC4  (r, g, b, has) roof colour from the aerial photo (sRGB), has = 0 or 255
Indices: uint32
"""
import json
import struct

import numpy as np


def _pad(b: bytes, fill: bytes = b"\x00") -> bytes:
    return b + fill * ((4 - len(b) % 4) % 4)


def write_glb(path, positions: np.ndarray, attrs: np.ndarray, roof: np.ndarray, indices: np.ndarray):
    positions = np.ascontiguousarray(positions, dtype=np.float32)
    attrs = np.ascontiguousarray(attrs, dtype=np.uint8)
    roof = np.ascontiguousarray(roof, dtype=np.uint8)
    indices = np.ascontiguousarray(indices, dtype=np.uint32)
    assert positions.shape[1] == 3 and attrs.shape == (len(positions), 4) and roof.shape == attrs.shape

    pos_b, att_b, roof_b, idx_b = positions.tobytes(), attrs.tobytes(), roof.tobytes(), indices.tobytes()
    off_att = len(pos_b)
    off_roof = off_att + len(att_b)
    off_idx = off_roof + len(roof_b)
    blob = _pad(pos_b + att_b + roof_b + idx_b)

    n = len(positions)
    gltf = {
        "asset": {"version": "2.0", "generator": "utrecht-poly"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "_ATTR": 1, "_ROOF": 2}, "indices": 3, "mode": 4}]}],
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": len(pos_b), "target": 34962},
            {"buffer": 0, "byteOffset": off_att, "byteLength": len(att_b), "target": 34962},
            {"buffer": 0, "byteOffset": off_roof, "byteLength": len(roof_b), "target": 34962},
            {"buffer": 0, "byteOffset": off_idx, "byteLength": len(idx_b), "target": 34963},
        ],
        "accessors": [
            {
                "bufferView": 0, "componentType": 5126, "count": n, "type": "VEC3",
                "min": positions.min(axis=0).tolist(), "max": positions.max(axis=0).tolist(),
            },
            {"bufferView": 1, "componentType": 5121, "count": n, "type": "VEC4"},
            {"bufferView": 2, "componentType": 5121, "count": n, "type": "VEC4"},
            {"bufferView": 3, "componentType": 5125, "count": len(indices), "type": "SCALAR"},
        ],
    }
    js = _pad(json.dumps(gltf, separators=(",", ":")).encode(), b" ")
    total = 12 + 8 + len(js) + 8 + len(blob)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), 0x4E4F534A))
        f.write(js)
        f.write(struct.pack("<II", len(blob), 0x004E4942))
        f.write(blob)


def write_glb_parts(path, parts):
    """Like write_glb, but several meshes in one file: `parts` is a list of (name, positions, attrs, roof, indices).
    Each becomes a node and mesh of its own with that name (a far-view block keeps a mesh per tile, so the client
    can hide the tiles it draws in detail)."""
    blob = b""
    views, accessors, meshes, nodes = [], [], [], []
    for k, (name, positions, attrs, roof, indices) in enumerate(parts):
        positions = np.ascontiguousarray(positions, dtype=np.float32)
        attrs = np.ascontiguousarray(attrs, dtype=np.uint8)
        roof = np.ascontiguousarray(roof, dtype=np.uint8)
        indices = np.ascontiguousarray(indices, dtype=np.uint32)
        assert positions.shape[1] == 3 and attrs.shape == (len(positions), 4) and roof.shape == attrs.shape
        first = len(views)
        for data, target in ((positions, 34962), (attrs, 34962), (roof, 34962), (indices, 34963)):
            b = data.tobytes()
            views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(b), "target": target})
            blob += _pad(b)
        a0 = len(accessors)
        accessors += [
            {"bufferView": first, "componentType": 5126, "count": len(positions), "type": "VEC3",
             "min": positions.min(axis=0).tolist(), "max": positions.max(axis=0).tolist()},
            {"bufferView": first + 1, "componentType": 5121, "count": len(positions), "type": "VEC4"},
            {"bufferView": first + 2, "componentType": 5121, "count": len(positions), "type": "VEC4"},
            {"bufferView": first + 3, "componentType": 5125, "count": len(indices), "type": "SCALAR"},
        ]
        meshes.append({"name": name, "primitives": [{"attributes": {"POSITION": a0, "_ATTR": a0 + 1, "_ROOF": a0 + 2},
                                                     "indices": a0 + 3, "mode": 4}]})
        nodes.append({"name": name, "mesh": k})
    gltf = {
        "asset": {"version": "2.0", "generator": "utrecht-poly"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": meshes,
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": views,
        "accessors": accessors,
    }
    js = _pad(json.dumps(gltf, separators=(",", ":")).encode(), b" ")
    total = 12 + 8 + len(js) + 8 + len(blob)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), 0x4E4F534A))
        f.write(js)
        f.write(struct.pack("<II", len(blob), 0x004E4942))
        f.write(blob)


class MeshBuilder:
    """Accumulates triangles with per-vertex (class, shade, id) and roof colour."""

    def __init__(self):
        self.pos, self.att, self.roof, self.idx = [], [], [], []
        self.n = 0

    def add(self, verts: np.ndarray, tris: np.ndarray, cls: int, shade: int = 128, fid: int = 0, roof=None):
        if len(tris) == 0:
            return
        self.pos.append(np.asarray(verts, dtype=np.float32))
        a = np.empty((len(verts), 4), dtype=np.uint8)
        a[:] = (cls, shade, fid & 0xFF, (fid >> 8) & 0xFF)
        self.att.append(a)
        rc = np.zeros((len(verts), 4), dtype=np.uint8)
        if roof is not None:
            rc[:] = (*roof, 255)
        self.roof.append(rc)
        self.idx.append(np.asarray(tris, dtype=np.uint32).reshape(-1) + self.n)
        self.n += len(verts)

    def arrays(self):
        """(positions, attrs, roof, indices) of everything added so far."""
        return (np.concatenate(self.pos), np.concatenate(self.att), np.concatenate(self.roof),
                np.concatenate(self.idx))

    @property
    def empty(self):
        return self.n == 0

    def write(self, path):
        write_glb(path, np.concatenate(self.pos), np.concatenate(self.att), np.concatenate(self.roof), np.concatenate(self.idx))
