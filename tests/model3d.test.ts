import { describe, it, expect } from 'vitest';
import * as Cesium from 'cesium';
import { stepValue, stepMatrix, type AnimStep } from '../src/globe/aircraftModel';
// @ts-expect-error: Node's types are not installed (the app runs in the browser); vitest runs in Node.
import { readFileSync } from 'node:fs';

describe('3D model animation steps', () => {
  it('reads tables piecewise, held at the ends, and applies factor, offset and limits', () => {
    const asi: AnimStep = { t: 'r', p: 'x', tab: [[0, 0], [40, 41], [60, 91]], a: [1, 0, 0], c: [0, 0, 0] };
    expect(stepValue(asi, -5)).toBe(0);
    expect(stepValue(asi, 50)).toBeCloseTo(66);
    expect(stepValue(asi, 500)).toBe(91);
    expect(stepValue({ t: 'r', p: 'x', f: 2, o: 10, max: 30, a: [1, 0, 0], c: [0, 0, 0] }, 7)).toBe(24);
    expect(stepValue({ t: 'r', p: 'x', f: 2, o: 10, max: 30, a: [1, 0, 0], c: [0, 0, 0] }, 20)).toBe(30);
  });

  it('turns about the axis through the center (right-handed) and moves along the axis', () => {
    const turn = stepMatrix({ t: 'r', p: 'x', a: [0, 0, 1], c: [1, 1, 0] }, 90, new Cesium.Matrix4());
    const p = Cesium.Matrix4.multiplyByPoint(turn, new Cesium.Cartesian3(2, 1, 0), new Cesium.Cartesian3());
    expect([p.x, p.y, p.z].map(v => +v.toFixed(6))).toEqual([1, 2, 0]); // a quarter turn left about z, around (1, 1)
    const move = stepMatrix({ t: 't', p: 'x', a: [0, 1, 0] }, 0.5, new Cesium.Matrix4());
    expect(Cesium.Matrix4.getTranslation(move, new Cesium.Cartesian3()).y).toBeCloseTo(0.5);
  });

  const props = (file: string) => {
    const b: Uint8Array = readFileSync(file), n = new DataView(b.buffer, b.byteOffset).getUint32(12, true);
    const nodes: { name: string; extras?: { anim?: string } }[] = JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + n))).nodes;
    return new Set(nodes.flatMap(nd => nd.extras?.anim ? (JSON.parse(nd.extras.anim) as AnimStep[]).map(s => s.p) : []));
  };
  it('the C172 model carries its moving gauges, yoke and control surfaces', () => {
    const p = props('public/models/c172p.glb');
    for (const k of ['fdm/jsbsim/velocities/vias-kts', 'instrumentation/altimeter/indicated-altitude-ft', 'instrumentation/attitude-indicator/indicated-roll-deg',
      'instrumentation/heading-indicator/indicated-heading-deg', 'instrumentation/vertical-speed-indicator/indicated-speed-fpm-final',
      'instrumentation/turn-indicator/indicated-turn-rate', 'engines/engine/rpm', 'controls/flight/aileron', 'surface-positions/elevator-pos-norm',
      'surface-positions/rudder-pos-norm', 'instrumentation/clock/local-sec']) expect(p).toContain(k);
  });
  it('the P-51D model carries its gauges, stick, gear and control surfaces', () => {
    const p = props('public/models/p51d.glb');
    for (const k of ['instrumentation/airspeed-indicator/ias-mph', 'instrumentation/altimeter/indicated-altitude-ft', 'engines/engine/mp-osi',
      'controls/flight/aileron', 'controls/flight/elevator', 'fdm/jsbsim/fcs/rudder-cmd-norm', 'gear/gear[1]/position-norm',
      'surface-positions/flap-pos-norm']) expect(p).toContain(k);
  });
});
