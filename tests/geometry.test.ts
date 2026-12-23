import { describe, expect, it } from "vitest";
import {
  centeredRatio,
  contentBounds,
  moveBy,
  outputSize,
  rescale,
  resize,
  withSize,
} from "../src/geometry";

const bounds = { width: 1000, height: 600 };
const crop = { x: 100, y: 100, width: 400, height: 200 };

describe("outputSize", () => {
  it("puts the longer side at exactly 512, as Telegram requires", () => {
    expect(outputSize({ width: 1000, height: 500 }, false)).toEqual({ width: 512, height: 256 });
    expect(outputSize({ width: 30, height: 90 }, false)).toEqual({ width: 171, height: 512 });
  });

  it("keeps both sides even for video, which 4:2:0 needs", () => {
    expect(outputSize({ width: 30, height: 90 }, true)).toEqual({ width: 170, height: 512 });
    expect(outputSize({ width: 5000, height: 3 }, true)).toEqual({ width: 512, height: 2 });
  });
});

describe("cropping", () => {
  it("never leaves the image, however far the pointer goes", () => {
    for (const handle of ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as const)
      for (const ratio of [null, 1, 16 / 9])
        for (const [dx, dy] of [
          [5000, 5000],
          [-5000, -5000],
          [5000, -5000],
          [37, -12],
        ] as const) {
          const r = resize(crop, handle, dx, dy, bounds, ratio);
          expect(r.x).toBeGreaterThanOrEqual(0);
          expect(r.y).toBeGreaterThanOrEqual(0);
          expect(r.x + r.width).toBeLessThanOrEqual(bounds.width);
          expect(r.y + r.height).toBeLessThanOrEqual(bounds.height);
          expect(Math.min(r.width, r.height)).toBeGreaterThan(0);
        }
    expect(moveBy(crop, 9999, 9999, bounds)).toEqual({ ...crop, x: 600, y: 400 });
  });

  it("keeps the opposite corner still while a corner is dragged", () => {
    const r = resize(crop, "nw", 50, 30, bounds, null);
    expect([r.x + r.width, r.y + r.height]).toEqual([500, 300]);
    expect(r).toEqual({ x: 150, y: 130, width: 350, height: 170 });
  });

  it("stays square when the ratio is locked", () => {
    const square = centeredRatio(bounds, 1);
    expect(square).toEqual({ x: 200, y: 0, width: 600, height: 600 });
    const r = resize(square, "se", -123, -40, bounds, 1);
    expect(r.width).toBe(r.height);
  });

  it("fits a typed size inside the image", () => {
    expect(withSize(crop, { width: 4000 }, bounds, null)).toMatchObject({ x: 0, width: 1000 });
    expect(withSize(crop, { width: 4000 }, bounds, 1)).toMatchObject({ width: 600, height: 600 });
  });
});

it("carries a crop over to an image of another size", () => {
  expect(rescale(crop, bounds, { width: 500, height: 300 })).toEqual({
    x: 50,
    y: 50,
    width: 200,
    height: 100,
  });
});

it("finds the visible part of a transparent image", () => {
  const size = { width: 6, height: 5 };
  const rgba = new Uint8ClampedArray(6 * 5 * 4);
  for (const [x, y] of [
    [2, 1],
    [4, 3],
  ] as const)
    rgba[(y * 6 + x) * 4 + 3] = 255;
  expect(contentBounds(rgba, size)).toEqual({ x: 2, y: 1, width: 3, height: 3 });
  expect(contentBounds(new Uint8ClampedArray(120), size)).toBeNull();
});
