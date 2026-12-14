import { describe, expect, it } from 'vitest';
import { parseAtlas } from '../src/vendor/atlas';
import * as Atlas from "../src/atlas";

const SPINE = `sheet.png
size: 128, 64
filter: Linear, Linear
pma: true
hero
bounds: 2, 4, 20, 10
offsets: 3, 5, 30, 40
rotate: 90
bg
bounds: 30, 0, 16, 16
`;

type R = { name: string; x: number; y: number; width: number; height: number; rotate: number; offsetX: number; offsetY: number; originalWidth: number; originalHeight: number };
const regions = (t: string): R[] => parseAtlas(t).pages[0].regions as R[];
const pick = (r: R) => ({ name: r.name, x: r.x, y: r.y, width: r.width, height: r.height, rotate: r.rotate, offsetX: r.offsetX, offsetY: r.offsetY, originalWidth: r.originalWidth, originalHeight: r.originalHeight });
const expected = regions(SPINE).map(pick);

const targets: Atlas.Format[] = ['texturepacker', 'texturepacker-array', 'starling', 'cocos', 'aseprite', 'aseprite-array'];

describe('atlas formats', () => {
  it('detects spine', () => expect(Atlas.detect(SPINE)).toBe('spine'));
  it.each(targets)('round-trips spine -> %s -> spine', (fmt) => {
    const mid = Atlas.convert(SPINE, { to: fmt });
    expect(Atlas.detect(mid.text)).toBe(fmt);
    const back = Atlas.convert(mid.text, { to: 'spine' });
    const page = parseAtlas(back.text).pages[0];
    expect(page.name).toBe('sheet.png');
    expect(regions(back.text).map(pick)).toEqual(expected);
    if (fmt !== 'starling') expect([page.width, page.height]).toEqual([128, 64]);
  });
  it('warns about dropped Spine page fields', () => {
    const { warnings } = Atlas.convert(SPINE, { to: 'texturepacker' });
    expect(warnings.join('\n')).toMatch(/pma/);
  });
  it('pixi is an alias for texturepacker', () => {
    expect(Atlas.convert(SPINE, { to: 'pixi' }).text).toBe(Atlas.convert(SPINE, { to: 'texturepacker' }).text);
  });
  it('warns about only the first page being converted', () => {
    const { warnings } = Atlas.convert(`${SPINE}\nb.png\nsize: 4, 4\nx\nbounds: 0, 0, 1, 1\n`, { to: 'starling' });
    expect(warnings.join('\n')).toMatch(/first of 2/);
  });
  it('preserves texturepacker frame data through the hash JSON', () => {
    const tp = Atlas.convert(SPINE, { to: 'texturepacker' }).text;
    const j = JSON.parse(tp);
    expect(j.frames.hero.rotated).toBe(true);
    expect(j.frames.hero.frame).toEqual({ x: 2, y: 4, w: 10, h: 20 });
    expect(j.frames.hero.spriteSourceSize).toEqual({ x: 3, y: 25, w: 20, h: 10 });
    expect(j.frames.hero.sourceSize).toEqual({ w: 30, h: 40 });
  });
  it('rejects unknown formats', () => {
    expect(() => Atlas.convert('hello world', { to: 'spine' })).toThrow(/Unknown atlas format/);
    expect(() => Atlas.convert(SPINE, { to: 'nope' as never })).toThrow(/Unknown target/);
    expect(Atlas.detect('{"a":1}')).toBeNull();
  });
  it('conversion time (median of 20)', () => {
    const med = (fn: () => void) => {
      const t: number[] = [];
      for (let i = 0; i < 20; i++) {
        const s = performance.now();
        fn();
        t.push(performance.now() - s);
      }
      return t.sort((a, b) => a - b)[10];
    };
    for (const fmt of targets) {
      const mid = Atlas.convert(SPINE, { to: fmt }).text;
      console.log(`atlas spine->${fmt} ${med(() => Atlas.convert(SPINE, { to: fmt })).toFixed(3)}ms, ${fmt}->spine ${med(() => Atlas.convert(mid, { to: 'spine' })).toFixed(3)}ms`);
    }
  });
});
