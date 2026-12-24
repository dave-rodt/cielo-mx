import * as Cesium from 'cesium';
import { clamp, eulerFromQ } from '../flight/math';
import { pistonRpm, type ControlInput, type FlightModel } from '../flight/model';

// A real 3D aircraft (glTF) converted from FlightGear by scripts/fg2gltf.py. Its frame is FlightGear's model frame (x aft,
// y right, z up, meters); this turns it into our body frame (x forward, y right, z down) with the center of gravity at the
// origin. When the model has its own cockpit, the cockpit camera sits inside it.
// Moving parts (gauge needles, control surfaces) are nodes named anim0, anim1... with their FlightGear animation steps in
// extras.anim (format in scripts/fg2gltf.py). Each frame gaugeValues() drives them, keyed by FlightGear property.
// cg: x and z of the center of gravity in the model frame. hideInside: node names hidden from the cockpit (the propeller blur).
export interface ModelSpec { url: string; cg: [number, number]; interior: boolean; hideInside?: string[]; paint?: { names: RegExp; rough: number; metal: number } }

export interface AnimStep { t: 'r' | 't'; p: string; f?: number; o?: number; tab?: [number, number][]; min?: number; max?: number; c?: number[]; a: number[] }

// The value one step applies: degrees (rotate) or meters (translate).
export function stepValue(s: AnimStep, v: number): number {
  let x: number;
  if (s.tab) { // piecewise linear, held at the ends
    const t = s.tab, n = t.length;
    if (v <= t[0][0]) x = t[0][1];
    else if (v >= t[n - 1][0]) x = t[n - 1][1];
    else { let i = 1; while (t[i][0] < v) i++; const a = t[i - 1], b = t[i]; x = a[1] + (b[1] - a[1]) * (v - a[0]) / (b[0] - a[0]); }
  } else x = v * (s.f ?? 1) + (s.o ?? 0);
  if (s.min !== undefined) x = Math.max(s.min, x);
  if (s.max !== undefined) x = Math.min(s.max, x);
  return x;
}

const KT = 1.94384, MPH = 2.23694, FT = 3.28084, FPM = 196.85, DEG = 180 / Math.PI;
// ESTIMATED readings for systems the simulator does not model (engine temperatures and pressures, fuel, vacuum, electrics),
// so those gauges sit in a normal-looking range instead of at zero. Rough mid-range values, not taken from a source.
const TYPICAL: Record<string, number> = {
  'engines/active-engine/indicated-oil-pressure-psi': 60, 'engines/active-engine/indicated-oil-final-temperature-degf': 180,
  'consumables/fuel/tank[0]/indicated-level-gal_us': 18, 'consumables/fuel/tank[1]/indicated-level-gal_us': 18,
  'systems/vacuum/suction-inhg': 5, 'systems/electrical/amps': 5,
  'fdm/jsbsim/systems/engine/coolant-temp-degC': 100, 'fdm/jsbsim/systems/engine/oil-temp-degC': 75,
  'fdm/jsbsim/systems/engine/oil-pressure-psi': 70, 'fdm/jsbsim/systems/engine/fuel-pump-psi': 16,
  'fdm/jsbsim/systems/hydraulic/pressure': 1000, 'fdm/jsbsim/systems/Ox/pressure': 400,
};
// What the cockpit gauges and moving parts show, by FlightGear property name (aircraft-specific names are renamed to these
// by the converter's "rename" config). oatC: outside air temperature; localSec: local solar time of day in seconds.
export function gaugeValues(m: FlightModel, inp: ControlInput, apHdgRad: number | null, env: { oatC: number; localSec: number }): Record<string, number> {
  const e = eulerFromQ(m.q), o = m.out, [, q, r] = m.rates, hdg = ((e.psi * DEG) % 360 + 360) % 360;
  const turnRate = (q * Math.sin(e.phi) + r * Math.cos(e.phi)) / Math.max(0.1, Math.cos(e.theta)); // heading change, rad/s
  return {
    ...TYPICAL,
    'fdm/jsbsim/velocities/vias-kts': o.ias * KT,
    'instrumentation/airspeed-indicator/ias-mph': o.ias * MPH,
    'instrumentation/altimeter/indicated-altitude-ft': (m.h + m.mslOffset) * FT, // the same altitude as the instrument display
    'instrumentation/vertical-speed-indicator/indicated-speed-fpm-final': o.vsMps * FPM,
    'instrumentation/vertical-speed-indicator/indicated-speed-fpm': o.vsMps * FPM,
    'instrumentation/attitude-indicator/indicated-pitch-deg': e.theta * DEG,
    'instrumentation/attitude-indicator/indicated-roll-deg': e.phi * DEG,
    // Headings are true (no magnetic variation), as on the instrument display.
    'instrumentation/heading-indicator/indicated-heading-deg': hdg,
    'instrumentation/magnetic-compass/indicated-heading-deg': hdg,
    'instrumentation/magnetic-compass/indicated-heading-deg-final': hdg,
    'instrumentation/remote-compass-indicator/indicated-heading-deg': hdg,
    'autopilot/settings/heading-bug-deg': (apHdgRad ?? 0) * DEG,
    'instrumentation/turn-indicator/indicated-turn-rate': clamp(turnRate * DEG / 3, -2.5, 2.5), // 1 = standard rate, 3 deg/s
    // The ball hangs along the felt gravity, at atan(ny / nz). FlightGear turns it 5.729 degrees per unit: 10 units per radian.
    'instrumentation/slip-skid-ball/indicated-slip-skid': clamp(10 * Math.atan2(o.ny, Math.max(0.1, o.nz)), -2.5, 2.5),
    'accelerations/pilot/z-accel-fps_sec[0]': -o.nz * 32.174, // G meter: FlightGear's pilot z is up-negative, ft/s²
    'instrumentation/clock/local-sec': env.localSec,
    'environment/temperature-degc': env.oatC,
    'engines/engine/rpm': pistonRpm(m.thrustFrac),
    // ESTIMATED manifold pressure (inHg): about 12 at idle to 61 at full power (P-51D military power), not from an engine model.
    'engines/engine/mp-osi': 12 + 49 * m.thrustFrac,
    // FlightGear signs: +1 aileron rolls right, +1 elevator pushes the nose down, +1 rudder yaws right.
    'controls/flight/aileron': inp.ail, 'controls/flight/elevator': -inp.elev, 'controls/flight/rudder': inp.rud,
    'controls/engines/engine[0]/throttle': inp.throttle,
    // JSBSim's rudder sign is the other way (+1 moves the trailing edge left); FlightGear negates the pedals when it feeds it.
    'fdm/jsbsim/fcs/rudder-cmd-norm': -inp.rud,
    'surface-positions/left-aileron-pos-norm': inp.ail,
    'surface-positions/right-aileron-pos-norm': inp.ail,
    'surface-positions/elevator-pos-norm': -inp.elev,
    'surface-positions/rudder-pos-norm': inp.rud,
    'surface-positions/flap-pos-norm': m.flapIdx / Math.max(1, m.cfg.flaps.length - 1),
    // A320 (FlightGear a320-fcs.xml): surfaces in degrees, flaps and slats as fractions of 40 and 27 degrees. Signs checked
    // on the model: right roll puts the left aileron down and the right one up; pull raises the elevators; right pedal
    // swings the rudder's trailing edge right.
    'systems/fcs/aileron-l/final-deg': 25 * inp.ail, 'systems/fcs/aileron-r/final-deg': -25 * inp.ail,
    'systems/fcs/elevator-l/final-deg': clamp(-30 * inp.elev, -30, 15), 'systems/fcs/elevator-r/final-deg': clamp(-30 * inp.elev, -30, 15),
    'systems/fcs/rudder/final-deg': 25 * inp.rud,
    'fdm/jsbsim/fcs/flap-pos-norm': m.cfg.flaps[m.flapIdx]?.pos?.[0] ?? 0, 'fdm/jsbsim/fcs/slat-pos-norm': m.cfg.flaps[m.flapIdx]?.pos?.[1] ?? 0,
  };
}

const sR = new Cesium.Matrix3(), sQ = new Cesium.Quaternion(), sA = new Cesium.Cartesian3(), sC = new Cesium.Cartesian3(), sS = new Cesium.Matrix4();
// One step as a matrix in the glTF frame: turn about the axis through the center, or move along the axis.
export function stepMatrix(s: AnimStep, x: number, out: Cesium.Matrix4) {
  const a = Cesium.Cartesian3.fromArray(s.a, 0, sA);
  if (s.t === 't') return Cesium.Matrix4.fromTranslation(Cesium.Cartesian3.multiplyByScalar(a, x, sC), out);
  Cesium.Matrix3.fromQuaternion(Cesium.Quaternion.fromAxisAngle(a, x / DEG, sQ), sR);
  const c = Cesium.Cartesian3.fromArray(s.c!, 0, sC), rc = Cesium.Matrix3.multiplyByVector(sR, c, sA);
  return Cesium.Matrix4.fromRotationTranslation(sR, Cesium.Cartesian3.subtract(c, rc, sC), out); // x' = R (x - c) + c
}

interface Part { name: string; steps: AnimStep[]; node?: Cesium.ModelNode; m: Cesium.Matrix4 }
const GEAR_S = 7; // seconds for the gear to move up or down on the 3D model (ESTIMATED; the flight model switches at once)

export class AircraftModel {
  private model: Cesium.Model | null = null; private gone = false; private parts: Part[] = []; private hide: Cesium.ModelNode[] = [];
  private matrix = new Cesium.Matrix4(); private fix: Cesium.Matrix4;
  private gear = -1; private last = 0; // gear position 0 (up) to 1 (down); -1 until the first frame
  constructor(private scene: Cesium.Scene, private spec: ModelSpec) {
    const [cx, cz] = spec.cg;
    this.fix = new Cesium.Matrix4(-1, 0, 0, cx, 0, 1, 0, 0, 0, 0, -1, cz, 0, 0, 0, 1); // row-major: body = (cx - x, y, cz - z)
    this.load(spec.url).catch(e => console.warn('aircraft model failed to load', spec.url, e));
  }
  private async load(url: string) {
    // Read the node list from the GLB's JSON chunk, then hand the same bytes to Cesium, so the file downloads once.
    // GLB layout (magic "glTF", JSON chunk length at byte 12, JSON from byte 20): https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#glb-file-format-specification
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer(), dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB file');
    const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, dv.getUint32(12, true))));
    this.parts = (gltf.nodes ?? []).filter((n: { extras?: { anim?: string } }) => n.extras?.anim)
      .map((n: { name: string; extras: { anim: string } }) => ({ name: n.name, steps: JSON.parse(n.extras.anim), m: new Cesium.Matrix4() }));
    const blob = URL.createObjectURL(new Blob(this.polish(gltf, buf) as BlobPart[], { type: 'model/gltf-binary' }));
    // upAxis Y: the glTF is y-up (Blender's exporter); forwardAxis X: keep x as is (the frame fix above does the rest).
    const m = await Cesium.Model.fromGltfAsync({ url: blob, upAxis: Cesium.Axis.Y, forwardAxis: Cesium.Axis.X, show: false });
    m.readyEvent.addEventListener(() => {
      URL.revokeObjectURL(blob);
      for (const p of this.parts) p.node = m.getNode(p.name);
      this.hide = (this.spec.hideInside ?? []).map(n => m.getNode(n)).filter(n => n !== undefined);
    });
    if (this.gone) m.destroy(); else this.model = this.scene.primitives.add(m);
  }
  // The converted models have matt outside materials. Make the painted skin smooth, so it mirrors the sky and catches the sun (Cesium lights
  // models with a map of the sky around them). Taste values. Writes the GLB again: header, new JSON chunk, the untouched binary chunk.
  private polish(gltf: { materials?: { name?: string; pbrMetallicRoughness?: Record<string, unknown> }[] }, buf: ArrayBuffer): (ArrayBuffer | Uint8Array)[] {
    const p = this.spec.paint; if (!p) return [buf];
    for (const m of gltf.materials ?? []) if (p.names.test(m.name ?? '')) m.pbrMetallicRoughness = { ...m.pbrMetallicRoughness, roughnessFactor: p.rough, metallicFactor: p.metal };
    let json = JSON.stringify(gltf); const enc = new TextEncoder(); while (enc.encode(json).length % 4) json += ' ';
    const j = enc.encode(json), rest = new Uint8Array(buf, 20 + new DataView(buf).getUint32(12, true)), h = new DataView(new ArrayBuffer(20));
    [0x46546c67, 2, 20 + j.length + rest.length, j.length, 0x4e4f534a].forEach((v, i) => h.setUint32(i * 4, v, true));
    return [h.buffer, j, rest];
  }
  // values: gaugeValues(); without them the moving parts stay where they are.
  update(m: Cesium.Matrix4, gearDown: boolean, visible: boolean, inside: boolean, values?: Record<string, number>) {
    if (!this.model) return;
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000), down = gearDown ? 1 : 0; this.last = now;
    this.gear = this.gear < 0 ? down : this.gear + clamp(down - this.gear, -dt / GEAR_S, dt / GEAR_S);
    Cesium.Matrix4.multiply(m, this.fix, this.matrix);
    this.model.modelMatrix = this.matrix; this.model.show = visible;
    for (const n of this.hide) n.show = !inside;
    if (!visible || !values) return;
    for (const i of [0, 1, 2]) values[`gear/gear[${i}]/position-norm`] = this.gear;
    values['gear/inner-doors'] = this.gear > 0 && this.gear < 1 ? 1 : 0; // P-51D: the inner doors open only while the gear moves
    for (const p of this.parts) {
      if (!p.node) continue;
      Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY, p.m);
      for (const s of p.steps) Cesium.Matrix4.multiply(p.m, stepMatrix(s, stepValue(s, values[s.p] ?? 0), sS), p.m); // outermost first
      // The compressor gave each node a scale and offset (quantized positions): keep them, inside the animation.
      p.node.matrix = Cesium.Matrix4.multiply(p.m, p.node.originalMatrix, p.m);
    }
  }
  destroy() { this.gone = true; if (this.model) this.scene.primitives.remove(this.model); this.model = null; }
}
