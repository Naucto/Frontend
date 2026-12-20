import { centredWindow, drawsCrisp, movedWindow } from './frame-window';

describe('the frame window', () => {
  it('keeps the middle of a game screen at its full height', () => {
    expect(centredWindow({ width: 320, height: 180 })).toEqual({
      x: 47,
      y: 0,
      width: 225,
      height: 180,
    });
  });

  it('keeps the middle of a portrait at its full width', () => {
    expect(centredWindow({ width: 600, height: 800 })).toEqual({
      x: 0,
      y: 160,
      width: 600,
      height: 480,
    });
  });

  it('keeps all of a picture that is already 5:4', () => {
    expect(centredWindow({ width: 450, height: 360 })).toEqual({
      x: 0,
      y: 0,
      width: 450,
      height: 360,
    });
  });

  it('keeps the middle of a wide video', () => {
    expect(centredWindow({ width: 1280, height: 720 })).toEqual({
      x: 190,
      y: 0,
      width: 900,
      height: 720,
    });
  });

  it('moves by whole pixels and stays inside the picture', () => {
    const screen = { width: 320, height: 180 };
    const middle = centredWindow(screen);

    expect(movedWindow(middle, { x: -10.4, y: 0 }, screen)).toMatchObject({ x: 37, y: 0 });
    expect(movedWindow(middle, { x: -500, y: -5 }, screen)).toMatchObject({ x: 0, y: 0 });
    expect(movedWindow(middle, { x: 500, y: 5 }, screen)).toMatchObject({ x: 95, y: 0 });
    expect(movedWindow(middle, { x: 1, y: 0 }, screen)).toMatchObject({
      width: 225,
      height: 180,
    });
  });

  it('draws a grab without smoothing, and smooths any scale that is not whole', () => {
    expect(drawsCrisp({ x: 0, y: 0, width: 225, height: 180 })).toBe(true);
    expect(drawsCrisp({ x: 0, y: 0, width: 450, height: 360 })).toBe(true);
    expect(drawsCrisp({ x: 0, y: 160, width: 600, height: 480 })).toBe(false);
    expect(drawsCrisp({ x: 190, y: 0, width: 900, height: 720 })).toBe(false);
  });
});
