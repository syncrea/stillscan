/** Loads the API of the published packages and puts it in reading order. */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { readApi, type ApiEntry } from './api-parser';
import { ERROR_TEXTS, HINT_TEXTS } from './codes';

export const SDK = '@syncrea/stillscan';
export const MODEL = '@syncrea/stillscan-model';
export const OTHER_MODEL = '@syncrea/stillscan-model-docaligner';

export interface ApiGroup {
  readonly id: string;
  readonly title: string;
  readonly intro: string;
  /** Exported names in reading order. A test makes sure that none is missing. */
  readonly names: readonly string[];
}

/** Only the order is written by hand. Everything about a name comes from its package. */
export const API_GROUPS: readonly ApiGroup[] = [
  {
    id: 'scanner',
    title: 'Scanner',
    intro:
      'Make a scanner, tell it what to do, and draw from its snapshots. The guide shows it step by step in [Your first scan](/guide/your-first-scan/#with-the-sdk-alone).',
    names: [
      'createScanner',
      'Scanner',
      'CaptureOptions',
      'ScannerSnapshot',
      'ScannerState',
      'ScannerStatus',
      'AutoCaptureState',
      'PageFinding',
      'PageOutline',
      'RunningCamera',
      'ScannerCamera',
    ],
  },
  {
    id: 'options',
    title: 'Options',
    intro:
      'What you pass to `createScanner`, and to the calls that change a look or write a file.',
    names: [
      'ScannerOptions',
      'CameraSettings',
      'CaptureSettings',
      'CaptureStrategy',
      'SessionSettingsOverrides',
      'Enhancement',
      'EnhancementPreset',
      'EnhancementParameters',
      'EnhancementStep',
      'ENHANCEMENT_PRESETS',
      'DEFAULT_ENHANCEMENT_PRESET',
      'ExportOptions',
    ],
  },
  {
    id: 'results',
    title: 'Results and codes',
    intro:
      'What comes back. [Hints and errors](/guide/hints-and-errors/) says what each code means and what your app should do.',
    names: [
      'Result',
      'Success',
      'Failure',
      'ScannerError',
      'CodedError',
      'ResolutionTooLowError',
      'ErrorCode',
      'HintCode',
      'HINT_CODES',
      'PageInfo',
      'PageSource',
      'CaptureOrigin',
      'StopReason',
      'FallbackReason',
      'PageProportions',
      'PageRotation',
      'Quad',
      'Point',
      'Rect',
      'Size',
      'validateQuad',
      'isValidQuad',
      'ScannerDiagnostic',
      'DownloadTiming',
      'CaptureLight',
      'CaptureStep',
      'Misalignment',
      'MisalignmentReason',
      'PictureTimings',
      'PageBrightness',
    ],
  },
  {
    id: 'model',
    title: 'Model',
    intro:
      'What describes a page detection model, and the two ready-made ones. See [Use another model](/guide/own-model/).',
    names: [
      'pageDetector',
      'PageDetectorOptions',
      'docaligner',
      'DocalignerOptions',
      'ModelDefinition',
      'ModelInput',
      'CornerHeatmapOutput',
      'PagePresenceOutput',
      'ModelLicence',
    ],
  },
  {
    id: 'stages',
    title: 'Stages',
    intro:
      'For your own steps in the pipeline. Read the rules in [Replace a step](/guide/replace-a-step/) first.',
    names: [
      'Stages',
      'Stage',
      'StageContext',
      'Frame',
      'FrameContent',
      'createFrame',
      'DetectStage',
      'DetectInput',
      'Detection',
      'ScoreStage',
      'ScoreInput',
      'FrameScore',
      'AlignStage',
      'AlignInput',
      'Alignment',
      'FuseStage',
      'FuseInput',
      'FrameStack',
      'StackAddition',
      'AlignedFrame',
      'StackReading',
      'RectifyStage',
      'RectifyInput',
      'RectifiedPage',
      'EnhanceStage',
      'EnhanceInput',
    ],
  },
];

/** The declarations as they are published, found the way an app finds them. */
const readPackage = async (
  packageName: string,
): Promise<{ readonly packageName: string; readonly declarations: string }> => {
  // Not relative to this file, which the build moves.
  const require = createRequire(join(process.cwd(), 'package.json'));
  const manifest = require.resolve(`${packageName}/package.json`);
  const { types } = JSON.parse(await readFile(manifest, 'utf8')) as {
    readonly types: string;
  };
  return {
    packageName,
    declarations: await readFile(join(dirname(manifest), types), 'utf8'),
  };
};

export const loadApi = async (): Promise<readonly ApiEntry[]> =>
  readApi(await Promise.all([SDK, MODEL, OTHER_MODEL].map(readPackage)));

export interface FilledGroup extends ApiGroup {
  readonly entries: readonly ApiEntry[];
}

/**
 * The entries of each group. A type that is not exported follows the first one
 * that mentions it, because that is where a reader comes across it.
 */
export const fillGroups = (
  api: readonly ApiEntry[],
  groups: readonly ApiGroup[] = API_GROUPS,
): readonly FilledGroup[] => {
  const byName = new Map(api.map((entry) => [entry.name, entry]));
  const placed = new Set<string>();
  const place = (name: string): readonly ApiEntry[] => {
    const entry = byName.get(name);
    if (!entry || placed.has(name)) {
      return [];
    }
    placed.add(name);
    const helpers = entry.references.filter(
      (reference) => byName.get(reference)?.isExported === false,
    );
    return [entry, ...helpers.flatMap(place)];
  };
  return groups.map((group) => ({
    ...group,
    entries: group.names.flatMap((name) => {
      if (!byName.has(name)) {
        throw new Error(`The API has no "${name}"; correct API_GROUPS`);
      }
      return place(name);
    }),
  }));
};

/** Where a name or a code is explained. */
export const createLinks = (
  api: readonly ApiEntry[],
): ((code: string) => string | undefined) => {
  const names = new Set(api.map(({ name }) => name));
  const members = new Set(
    api.flatMap((entry) =>
      entry.name === 'Scanner' ? entry.members.map(({ name }) => name) : [],
    ),
  );
  return (code) => {
    const name = code.replace(/\(\)$/, '');
    if (names.has(name)) {
      return `#${name}`;
    }
    const bare = code.replace(/^'|'$/g, '');
    if (bare in ERROR_TEXTS || bare in HINT_TEXTS) {
      return `/guide/hints-and-errors/#${bare}`;
    }
    // Only calls are clear without the name of their type.
    return code.endsWith('()') && members.has(name)
      ? `#Scanner.${name}`
      : undefined;
  };
};
