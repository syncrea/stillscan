/** A small picture as separate planes of numbers, row by row. */
export interface Planes {
  readonly width: number;
  readonly height: number;
  readonly channels: readonly Float32Array[];
}

/** Connected areas without a sharp edge inside. */
export interface Regions {
  /** Region of every pixel, or -1 on an edge. */
  readonly labels: Int32Array;
  /** Pixels per region. */
  readonly areas: readonly number[];
}

/** How much brighter one region is than its neighbour where they meet. */
interface Contact {
  readonly from: number;
  readonly to: number;
  count: number;
  readonly step: number[];
  readonly squares: number[];
}

/** What a region is made of, compared to the largest region. */
export interface Material {
  /** Difference of the brightness, per channel. */
  readonly offset: readonly number[];
  /**
   * Whether the difference is the same all along the border. Then the material
   * is even, like a printed field, and what changes inside it is the light. A
   * photo is not even.
   */
  readonly isEven: boolean;
}

/** A row or a column of a plane. */
interface Line {
  readonly start: number;
  readonly step: number;
  readonly length: number;
}

/** Distance over which an edge is measured, to each side. */
const EDGE_REACH = 2;

/** Widest edge, in pixels, across which two regions still count as neighbours. */
const MAX_GAP = 10;

/** An even material may differ this much along its border (standard deviation), over at least so many pixels. */
const EVEN_BORDER = { deviation: 0.06, length: 30 };

/** Pixels a region needs before it can link its neighbours. */
const MIN_AREA = 12;

/** Largest or smallest value within `radius` of every pixel. */
const windowed = (
  plane: Float32Array,
  width: number,
  height: number,
  radius: number,
  isMaximum: boolean,
): Float32Array => {
  const along = (
    source: Float32Array,
    length: number,
    lines: number,
    step: number,
    lineStep: number,
  ): Float32Array => {
    const result = new Float32Array(source.length);
    for (let line = 0; line < lines; line++) {
      for (let i = 0; i < length; i++) {
        const last = Math.min(length - 1, i + radius);
        let value = source[line * lineStep + i * step];
        for (let k = Math.max(0, i - radius); k <= last; k++) {
          const other = source[line * lineStep + k * step];
          // Compared in place, because this is the busiest loop of the analysis.
          if (isMaximum ? other > value : other < value) {
            value = other;
          }
        }
        result[line * lineStep + i * step] = value;
      }
    }
    return result;
  };
  return along(along(plane, width, height, 1, width), height, width, width, 1);
};

/** Fills dark details narrower than twice the radius, such as text, with what surrounds them. */
export const fillDarkDetails = (
  { width, height, channels }: Planes,
  radius: number,
): Planes => ({
  width,
  height,
  channels: channels.map((plane) =>
    windowed(
      windowed(plane, width, height, radius, true),
      width,
      height,
      radius,
      false,
    ),
  ),
});

/** The smaller of two changes if both go the same way, otherwise none. */
const commonChange = (a: number, b: number): number =>
  a * b <= 0 ? 0 : Math.abs(a) < Math.abs(b) ? a : b;

/**
 * Marks pixels with a step along a line. A steady slope also changes the value,
 * so what the slopes before and after explain is taken off. A soft shadow then
 * nearly disappears, and an edge inside it shows in full.
 */
const markEdges = (
  plane: Float32Array,
  edge: number,
  isEdge: Uint8Array,
  { start, step, length }: Line,
): void => {
  const at = (k: number): number =>
    plane[start + Math.min(Math.max(k, 0), length - 1) * step];
  const span = 2 * EDGE_REACH;
  for (let k = 0; k < length; k++) {
    const [before, after] = [at(k - EDGE_REACH), at(k + EDGE_REACH)];
    const slope = commonChange(
      before - at(k - EDGE_REACH - span),
      at(k + EDGE_REACH + span) - after,
    );
    if (Math.abs(after - before - slope) > edge) {
      isEdge[start + k * step] = 1;
    }
  }
};

/** Splits a picture wherever any channel makes a step of more than `edge` within a few pixels. */
export const findRegions = (
  { width, height, channels }: Planes,
  edge: number,
): Regions => {
  const labels = new Int32Array(width * height).fill(-1);
  const isEdge = new Uint8Array(width * height);
  for (const plane of channels) {
    for (let y = 0; y < height; y++) {
      const line = { start: y * width, step: 1, length: width };
      markEdges(plane, edge, isEdge, line);
    }
    for (let x = 0; x < width; x++) {
      markEdges(plane, edge, isEdge, { start: x, step: width, length: height });
    }
  }
  const areas: number[] = [];
  const queue = new Int32Array(width * height);
  for (let start = 0; start < labels.length; start++) {
    if (labels[start] !== -1 || isEdge[start]) {
      continue;
    }
    const label = areas.length;
    let count = 0;
    const visit = (i: number): void => {
      if (labels[i] === -1 && !isEdge[i]) {
        labels[i] = label;
        queue[count++] = i;
      }
    };
    visit(start);
    for (let read = 0; read < count; read++) {
      const i = queue[read];
      const x = i % width;
      if (x > 0) visit(i - 1);
      if (x < width - 1) visit(i + 1);
      if (i >= width) visit(i - width);
      if (i < labels.length - width) visit(i + width);
    }
    areas.push(count);
  }
  return { labels, areas };
};

const findContacts = (
  { width, height, channels }: Planes,
  { labels, areas }: Regions,
): readonly Contact[] => {
  const contacts = new Map<number, Contact>();
  /** Change per pixel inside a region, so that a shadow's slope does not count as a step. */
  const slope = (plane: Float32Array, i: number, back: number): number =>
    labels[i + back] === labels[i] ? (plane[i] - plane[i + back]) / 3 : 0;
  const scan = (start: number, step: number, length: number): void => {
    let previous = -1;
    for (let k = 0; k < length; k++) {
      const i = start + k * step;
      const label = labels[i];
      if (label === -1 || areas[label] < MIN_AREA) {
        continue;
      }
      const before = previous === -1 ? label : labels[start + previous * step];
      const gap = k - previous;
      if (before !== label && gap <= MAX_GAP) {
        const j = start + previous * step;
        const isForward = before < label;
        const [from, to] = isForward ? [before, label] : [label, before];
        const key = from * areas.length + to;
        const contact = contacts.get(key) ?? {
          from,
          to,
          count: 0,
          step: channels.map(() => 0),
          squares: channels.map(() => 0),
        };
        contacts.set(key, contact);
        contact.count++;
        channels.forEach((plane, c) => {
          const drift =
            ((previous >= 3 ? slope(plane, j, -3 * step) : 0) -
              (k + 3 < length ? slope(plane, i, 3 * step) : 0)) /
            2;
          const change = plane[i] - plane[j] - drift * gap;
          contact.step[c] += isForward ? change : -change;
          contact.squares[c] += change ** 2;
        });
      }
      previous = k;
    }
  };
  for (let y = 0; y < height; y++) {
    scan(y * width, 1, width);
  }
  for (let x = 0; x < width; x++) {
    scan(x, width, height);
  }
  return [...contacts.values()];
};

/**
 * How bright the material of each region is compared to the largest region,
 * per channel. A shadow changes slowly inside a region and print changes in
 * steps between them, so adding up the steps from region to region leaves the
 * shadow out. Regions that touch no other known one are `undefined`.
 */
export const relativeMaterial = (
  planes: Planes,
  regions: Regions,
): readonly (Material | undefined)[] => {
  const { areas } = regions;
  const material = new Array<Material | undefined>(areas.length);
  if (areas.length === 0) {
    return material;
  }
  // Walk over the longest borders first: the more pixels, the better the step is known.
  const contacts = [...findContacts(planes, regions)].sort(
    (a, b) => b.count - a.count,
  );
  const parent = areas.map((_, i) => i);
  const root = (i: number): number => {
    let at = i;
    while (parent[at] !== at) {
      parent[at] = parent[parent[at]];
      at = parent[at];
    }
    return at;
  };
  const links = areas.map((): Contact[] => []);
  contacts.forEach((contact) => {
    const [a, b] = [root(contact.from), root(contact.to)];
    if (a !== b) {
      parent[a] = b;
      links[contact.from].push(contact);
      links[contact.to].push(contact);
    }
  });
  const largest = areas.reduce(
    (best, area, i) => (area > areas[best] ? i : best),
    0,
  );
  const queue = [largest];
  material[largest] = {
    offset: planes.channels.map(() => 0),
    isEven: true,
  };
  for (const region of queue) {
    const known = material[region]?.offset ?? [];
    links[region].forEach(({ from, to, count, step, squares }) => {
      const [next, sign] = from === region ? [to, 1] : [from, -1];
      if (!material[next]) {
        material[next] = {
          offset: known.map((v, c) => v + (sign * step[c]) / count),
          isEven:
            count >= EVEN_BORDER.length &&
            step.every(
              (sum, c) =>
                squares[c] / count - (sum / count) ** 2 <
                EVEN_BORDER.deviation ** 2,
            ),
        };
        queue.push(next);
      }
    });
  }
  return material;
};
