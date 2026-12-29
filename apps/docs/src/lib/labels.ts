import type { ScannerLabels } from '@syncrea/stillscan-ui/elements';

export interface LabelRow {
  /** Path inside the group, such as `permission-denied.title`. */
  readonly key: string;
  readonly text: string;
  /** The text is a function; `text` is what it returns for example values. */
  readonly isFunction: boolean;
}

export interface LabelGroup {
  readonly name: string;
  readonly rows: readonly LabelRow[];
}

type LabelFunction = (...args: readonly unknown[]) => string;

/** Example values for the functions that take something else than a position or a count. */
const EXAMPLES: Readonly<Record<string, readonly unknown[]>> = {
  'cornerEditor.position': ['Top left corner', 12, 8],
  'review.rotated': [90],
  'common.grantedResolution': [{ width: 1280, height: 720 }],
};

const NUMBERS: readonly unknown[] = [2, 3];

const toRows = (
  group: string,
  value: unknown,
  path: readonly string[],
): readonly LabelRow[] => {
  const key = path.join('.');
  if (typeof value === 'string') {
    return [{ key, text: value, isFunction: false }];
  }
  if (typeof value === 'function') {
    const args = EXAMPLES[`${group}.${key}`] ?? NUMBERS;
    return [{ key, text: (value as LabelFunction)(...args), isFunction: true }];
  }
  return Object.entries(value as object).flatMap(([name, child]) =>
    toRows(group, child, [...path, name]),
  );
};

/** All texts of the components, group by group, straight from the package's data. */
export const toLabelGroups = (labels: ScannerLabels): readonly LabelGroup[] =>
  Object.entries(labels).map(([name, group]) => ({
    name,
    rows: toRows(name, group, []),
  }));
