import { describe, it, expect } from 'vitest';
import { deviceLook } from '../src/ui/look';

const deg = (r: number) => r * 180 / Math.PI;
describe('look by moving the device (W3C DeviceOrientation angles)', () => {
  it('upright in portrait, facing the alpha origin: straight ahead, level', () => {
    const l = deviceLook(0, 90, 0);
    expect(deg(l.yaw)).toBeCloseTo(0, 6); expect(deg(l.pitch)).toBeCloseTo(0, 6);
  });
  it('turning left (alpha grows counterclockwise) looks left', () => {
    expect(deg(deviceLook(30, 90, 0).yaw)).toBeCloseTo(-30, 6);
  });
  it('tilting the top of the screen back (beta beyond 90) looks up', () => {
    expect(deg(deviceLook(0, 110, 0).pitch)).toBeCloseTo(20, 6);
  });
  it('landscape: held upright on its side (gamma -90) looks level; leaning back looks up', () => {
    expect(deg(deviceLook(0, 0, -90).pitch)).toBeCloseTo(0, 6);
    expect(deg(deviceLook(0, 0, -70).pitch)).toBeLessThan(-10); // screen tipped toward the floor
  });
  it('flat on a table, screen up: looks straight down', () => {
    expect(deg(deviceLook(0, 0, 0).pitch)).toBeCloseTo(-90, 6);
  });
});
