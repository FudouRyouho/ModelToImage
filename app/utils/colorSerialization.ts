import { Color } from 'three';

/**
 * Colors are persisted and dispatched as plain sRGB hex numbers (0xRRGGBB).
 * That is the same interpretation `new THREE.Color(number)` and
 * `Color#getHexString()` use, so the 8-bit values round-trip without loss.
 */
export type SerializableColor = number;

const isHex = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= 0xffffff;

const isUnit = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 1;

const NUM = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const RGB_INT = new RegExp(
  String.raw`^\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*${NUM}\s*)?$`,
);
const RGB_PCT = new RegExp(
  String.raw`^\s*(${NUM})%\s*,\s*(${NUM})%\s*,\s*(${NUM})%\s*(?:,\s*${NUM}\s*)?$`,
);
const HSL = new RegExp(
  String.raw`^\s*([+-]?${NUM})\s*,\s*(${NUM})%\s*,\s*(${NUM})%\s*(?:,\s*${NUM}\s*)?$`,
);

// THREE.Color#setStyle keeps the previous color and logs a warning on invalid
// input. To stay deterministic and side-effect free, the syntax THREE supports
// (#rgb, #rrggbb, CSS keywords, rgb[a](), hsl[a]()) is validated here first and
// only a sanitized style (alpha dropped, as THREE ignores it) reaches THREE.
const toSupportedStyle = (value: string): string | undefined => {
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) return value;
  if (Object.hasOwn(Color.NAMES, value.toLowerCase())) return value;
  const fn = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(value);
  if (!fn) return undefined;
  const name = fn[1] ?? '';
  const args = fn[2] ?? '';
  let m: RegExpExecArray | null;
  if (name.startsWith('rgb')) {
    if ((m = RGB_INT.exec(args))) return `rgb(${m[1]},${m[2]},${m[3]})`;
    if ((m = RGB_PCT.exec(args))) return `rgb(${m[1]}%,${m[2]}%,${m[3]}%)`;
    return undefined;
  }
  m = HSL.exec(args);
  return m ? `hsl(${m[1]},${m[2]}%,${m[3]}%)` : undefined;
};

const parseColorString = (
  value: string,
  fallback: SerializableColor,
): SerializableColor => {
  const style = toSupportedStyle(value);
  return style === undefined
    ? fallback
    : colorToSerializable(new Color().setStyle(style));
};

export const colorToSerializable = (color: Color): SerializableColor =>
  color.getHex();

/** Converts the value of an `<input type="color">` ("#rrggbb"). */
export const hexStringToSerializableColor = (hex: string): SerializableColor =>
  colorToSerializable(new Color(hex));

/**
 * Normalizes any stored/dispatched color (number, CSS string, THREE.Color or a
 * legacy JSON-serialized Color `{ r, g, b }` in linear working space) to a hex
 * number. Returns `fallback` when the value cannot be interpreted.
 */
export const normalizeSerializableColor = (
  value: unknown,
  fallback: SerializableColor,
): SerializableColor => {
  if (isHex(value)) return value;
  if (value instanceof Color) return colorToSerializable(value);
  if (typeof value === 'string') return parseColorString(value, fallback);
  if (value && typeof value === 'object') {
    const { r, g, b } = value as Record<string, unknown>;
    if (isUnit(r) && isUnit(g) && isUnit(b)) {
      return colorToSerializable(new Color().setRGB(r, g, b));
    }
  }
  return fallback;
};
