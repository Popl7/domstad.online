import {
  CanvasTexture, Color, DoubleSide, Mesh, MeshLambertMaterial, PlaneGeometry, SRGBColorSpace, Vector3,
} from 'three';

/**
 * Window letters on the Infi office (Arthur van Schendelstraat 500, BAG pand 0344100000035083):
 * one orange letter per window along the top floor of the facade that faces the railway,
 * as seen from the train between Utrecht Centraal and Vaartsche Rijn.
 */
const TEXT = 'DEVS PLZ INFI'; // one character per window, a space is an empty window
const ORANGE = '#f47b20';

// The straight track-side wall of the building's taller south end, the part with the round
// rooftop structure (3DBAG LoD2.2, scene metres): north end -> south end, from y = -3.3 at the
// tracks up to the roof at y = 12.9. The top floor spans roughly y 9.6..12.9.
const A = { x: -149.8, z: 1113.3 };
const B = { x: -129.5, z: 1143.5 };
const PITCH = 2.2;     // m between window centres
const WIN_W = 1.35;    // window pane width
const HEIGHT = 1.9;    // window pane height (= plane height)
const CENTER_Y = 11.0;
const OUT = 0.15;      // m in front of the wall, against z-fighting

const PX = 128; // texture pixels per window cell

function drawCells(letters: boolean, panes: boolean) {
  const n = TEXT.length;
  const c = document.createElement('canvas');
  c.width = n * PX;
  c.height = Math.round((PX * HEIGHT) / PITCH);
  const g = c.getContext('2d')!;
  const paneW = (WIN_W / PITCH) * PX;
  for (let k = 0; k < n; k++) {
    const x0 = k * PX + (PX - paneW) / 2;
    if (panes) {
      g.fillStyle = '#2b333d';
      g.fillRect(x0, 0, paneW, c.height);
      g.fillStyle = 'rgba(255,255,255,0.10)'; // a hint of reflection at the top
      g.fillRect(x0, 0, paneW, c.height * 0.18);
    }
    const ch = TEXT[k];
    if (letters && ch !== ' ') {
      g.fillStyle = panes ? ORANGE : '#ffffff';
      g.font = `bold ${Math.round(c.height * 0.6)}px system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(ch, k * PX + PX / 2, c.height * 0.53);
    }
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createFacadeText() {
  const len = Math.hypot(B.x - A.x, B.z - A.z);
  const t = { x: (B.x - A.x) / len, z: (B.z - A.z) / len }; // along the wall, north -> south
  const n = { x: -t.z, z: t.x };                            // outward, towards the tracks (WSW)

  const width = TEXT.length * PITCH;
  const mat = new MeshLambertMaterial({
    map: drawCells(true, true),
    emissive: new Color(ORANGE),
    emissiveMap: drawCells(true, false),
    emissiveIntensity: 0.3,
    side: DoubleSide,
    alphaTest: 0.5, // the wall shows between the panes
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const mesh = new Mesh(new PlaneGeometry(width, HEIGHT), mat);
  mesh.name = 'facade-text';
  // the plane faces +Z with text along +X: turn +Z onto the outward normal, so +X runs north -> south
  mesh.rotation.y = Math.atan2(n.x, n.z);
  mesh.position.set((A.x + B.x) / 2 + n.x * OUT, CENTER_Y, (A.z + B.z) / 2 + n.z * OUT);
  mesh.receiveShadow = true;
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;

  const at = new Vector3().copy(mesh.position);
  return {
    mesh,
    /** Letters glow at night; hidden far away, where the tile's coarse LoD replaces the facade. */
    update(night: number, cam: Vector3) {
      mat.emissiveIntensity = 0.3 + night; // a little glow by day too, so they read in the facade's shadow
      mesh.visible = cam.distanceTo(at) < 1300;
    },
  };
}
