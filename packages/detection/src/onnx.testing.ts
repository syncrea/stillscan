/** Test helper: writes tiny ONNX models, so tests know what a model does. */

type Field = readonly [tag: number, value: number | string | Uint8Array];

const varint = (value: number): readonly number[] =>
  value < 0x80
    ? [value]
    : [(value & 0x7f) | 0x80, ...varint(Math.floor(value / 128))];

/** A protobuf message. Numbers become varints, the rest is length-delimited. */
const message = (...fields: readonly Field[]): Uint8Array =>
  Uint8Array.from(
    fields.flatMap(([tag, value]) => {
      if (typeof value === 'number') {
        return [...varint(tag << 3), ...varint(value)];
      }
      const bytes =
        typeof value === 'string' ? new TextEncoder().encode(value) : value;
      return [...varint((tag << 3) | 2), ...varint(bytes.length), ...bytes];
    }),
  );

const FLOAT = 1;
const INT64 = 7;
const FLOAT16 = 10;

const node = (
  type: string,
  inputs: readonly string[],
  output: string,
  attributes: Readonly<Record<string, number>> = {},
): Field => [
  1,
  message(
    ...inputs.map((name): Field => [1, name]),
    [2, output],
    [3, output],
    [4, type],
    ...Object.entries(attributes).map(([name, value]): Field => [
      5,
      message([1, name], [3, value], [20, 2]),
    ]),
  ),
];

const tensorInfo = (
  name: string,
  type: number,
  shape: readonly number[],
): Uint8Array =>
  message(
    [1, name],
    [
      2,
      message([
        1,
        message(
          [1, type],
          [2, message(...shape.map((size): Field => [1, message([1, size])]))],
        ),
      ]),
    ],
  );

const axes = (name: string, values: readonly number[]): Field => [
  5,
  message(
    ...values.map((value): Field => [7, value]),
    [1, values.length],
    [2, INT64],
    [8, name],
  ),
];

export interface TestModelOptions {
  readonly size: number;
  readonly layout?: 'nchw' | 'nhwc';
  readonly dataType?: 'float32' | 'float16';
}

/**
 * A model without weights that looks for coloured dots: its four heatmaps are
 * the first, second and third channel of its input and the smallest of the
 * three. `presence` is the brightest value of the whole input. A dot in the
 * first channel is therefore the first corner, and a white one the last.
 */
export const dotModel = ({
  size,
  layout = 'nchw',
  dataType = 'float32',
}: TestModelOptions): Uint8Array => {
  const type = dataType === 'float16' ? FLOAT16 : FLOAT;
  const shape = layout === 'nchw' ? [1, 3, size, size] : [1, size, size, 3];
  const graph = message(
    node('Cast', ['picture'], 'floats', { to: FLOAT }),
    ...(layout === 'nchw'
      ? [node('Identity', ['floats'], 'planes')]
      : [
          // Flattened to pixels x 3, turned to 3 x pixels, and back to an image.
          node('Reshape', ['floats', 'pixels'], 'list'),
          node('Transpose', ['list'], 'turned'),
          node('Reshape', ['turned', 'image'], 'planes'),
        ]),
    node('ReduceMin', ['planes', 'channels'], 'white', { keepdims: 1 }),
    node('Concat', ['planes', 'white'], 'maps', { axis: 1 }),
    node('Cast', ['maps'], 'heatmaps', { to: type }),
    node('ReduceMax', ['planes'], 'brightest', { keepdims: 0 }),
    node('Cast', ['brightest'], 'presence', { to: type }),
    [2, 'dots'],
    axes('channels', [1]),
    axes('pixels', [size * size, 3]),
    axes('image', [1, 3, size, size]),
    [11, tensorInfo('picture', type, shape)],
    [12, tensorInfo('presence', type, [])],
    [12, tensorInfo('heatmaps', type, [1, 4, size, size])],
  );
  return message([1, 8], [7, graph], [8, message([1, ''], [2, 18])]);
};
