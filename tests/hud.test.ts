import { describe, it, expect } from 'vitest';
import { tapeMarks } from '../src/ui/hud';

describe('instrument tapes', () => {
  it('marks every step within the visible half-height, higher values above the middle', () => {
    const m = tapeMarks(1234, 0.1, 64, 100); // altitude tape: 0.1 px per foot, 64 px each way = +-640 ft
    expect(m.map(x => x.v)).toEqual([600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800]);
    const at1300 = m.find(x => x.v === 1300)!; expect(at1300.y).toBeCloseTo(-6.6, 6); // 66 ft above = 6.6 px up
  });
  it('works across zero (speed tape on the ground)', () => {
    expect(tapeMarks(3, 2, 20, 5).map(x => x.v)).toEqual([-5, 0, 5, 10]);
  });
});
