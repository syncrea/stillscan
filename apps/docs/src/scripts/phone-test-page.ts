/** Leads a friend through the phone test and hands over one file at the end. */
import type {
  PageInfo,
  Scanner,
  ScannerDiagnostic,
  ScannerSnapshot,
} from '@syncrea/stillscan';

import { formatBytes } from '../lib/format';
import { findPhoneKind } from '../lib/phone';
import {
  buildResultFile,
  buildResultText,
  resultFileName,
  type StepPictures,
} from '../lib/phone-test-file';
import {
  createStep,
  recordStep,
  type StepRecorder,
} from '../lib/phone-test-recorder';
import {
  REPORT_FORMAT,
  REPORT_VERSION,
  SCANS_PER_ROUND,
  STEP_IDS,
  type Answer,
  type EnduranceMemory,
  type EnduranceRound,
  type PhoneTestReport,
  type StepError,
  type StepId,
  type StepReport,
} from '../lib/phone-test-report';
import { find } from './find';
import { downloadFile, saveHint } from './hand-over';
import {
  canShare,
  findVideo,
  readCamera,
  readFrameFacts,
  readFrameTimes,
  readHeap,
  readPhone,
  readSupport,
} from './phone-facts';
import {
  clearState,
  loadState,
  saveState,
  type TestState,
} from './phone-test-store';

type Tools = typeof import('./phone-test-scanner');
type ScreenName = 'start' | 'resume' | 'step' | 'page' | 'file';

/** When nobody has to go on looking for a page, in milliseconds. */
const SKIP_AFTER = 20_000;
/** What the scanner says between the steps. */
const MAX_DIAGNOSTICS = 50;

interface StepText {
  readonly title: string;
  readonly text: string;
  /** Over the camera picture. */
  readonly short: string;
}

const STEPS: Readonly<Record<StepId, StepText>> = {
  lying: {
    title: 'Put the page on the table',
    text: 'Use normal light. Hold the phone above the page, so that you see all of it. Then hold still. The phone takes the picture by itself.',
    short: 'Show the whole page. Hold still.',
  },
  moving: {
    title: 'Now move your hand a little',
    text: 'Same page, same place. This time, move the phone slowly and only a little. The phone takes the picture by itself.',
    short: 'Move the phone slowly, only a little.',
  },
  dim: {
    title: 'Go to a darker place',
    text: 'Close the curtains or switch off a lamp. You should still be able to read the page. Then scan it again, and hold still.',
    short: 'Show the whole page. Hold still.',
  },
  merging: {
    title: 'Stay in the dark place',
    text: 'This is the last one. Hold the phone above the page. When you read “Do not move”, hold still for 4 seconds.',
    short: 'Show the whole page.',
  },
};

/** Trying again or another step cannot help before something else changes. */
const FINAL_PROBLEMS: Readonly<Partial<Record<StepError['code'], string>>> = {
  'permission-denied':
    'The camera is blocked. Allow it for this page in the settings of your browser, then try again. Or go on: this result helps us, too.',
  'camera-not-found':
    'No camera was found. You can go on: this result helps us, too.',
  'camera-unsupported':
    'This browser cannot open the camera. You can go on: this result helps us, too.',
  'resolution-too-low':
    'The picture of this camera is too small. You can go on: this result helps us, too.',
  'graphics-unavailable':
    'This browser cannot process pictures. You can go on: this result helps us, too.',
};

const PROBLEMS: Readonly<Partial<Record<StepError['code'], string>>> = {
  ...FINAL_PROBLEMS,
  'camera-in-use':
    'Another app uses the camera. Close that app, then try again.',
  'camera-ended': 'The camera stopped. Please try again.',
  'scripts-not-loaded':
    'The scanner did not load. Check your connection, then try again.',
  'page-reloaded': 'The page was loaded again. Please repeat this step.',
  'page-crashed':
    'The page stopped during this step. Please try once more, or skip it.',
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

const createState = (): TestState => ({
  startedAt: Date.now(),
  position: 0,
  isRunning: false,
  hasLeft: false,
  steps: STEP_IDS.map(createStep),
  diagnostics: [],
  typedModel: '',
  remarks: '',
});

/** Goes on after the page was gone. What was running then has not worked. */
const resumeState = (state: TestState): TestState => {
  const { position, isRunning, hasLeft } = state;
  const steps = state.steps.map((step, i) =>
    isRunning && i === position
      ? {
          ...step,
          errors: [
            ...step.errors,
            {
              code: hasLeft
                ? ('page-reloaded' as const)
                : ('page-crashed' as const),
              attempt: step.attempts,
            },
          ],
        }
      : step,
  );
  const endurance = state.endurance?.map((round) =>
    round.outcome === 'running'
      ? {
          ...round,
          outcome: hasLeft
            ? ('page-reloaded' as const)
            : ('page-crashed' as const),
        }
      : round,
  );
  const isOver = (steps[position]?.outcome ?? 'open') !== 'open';
  return {
    ...state,
    steps,
    ...(endurance && { endurance }),
    position: isOver ? position + 1 : position,
    isRunning: false,
    hasLeft: false,
  };
};

/** The normal setting first: the other one has to be compared with a fresh phone, not the other way round. */
const ENDURANCE: readonly EnduranceMemory[] = ['auto', 'low'];

/** The part of a script's address that changes with every build. */
const buildOf = (scriptUrl: string): string =>
  /\.([\w-]{8})\.js$/.exec(new URL(scriptUrl).pathname)?.[1] ?? 'development';

/** A step while its camera is open. */
interface Attempt {
  readonly recorder: StepRecorder;
  readonly timer: ReturnType<typeof setTimeout>;
  /** Releases what only this attempt needs. */
  end: () => void;
}

/** @param scriptUrl - The address of the page's own script, which tells one build from the next. */
export const initPhoneTest = (scriptUrl: string): void => {
  const root = find<HTMLElement>(document, '[data-test]');
  const part = <TElement extends HTMLElement = HTMLElement>(
    name: string,
  ): TElement => find<TElement>(root, `[data-${name}]`);
  const dialog = part<HTMLDialogElement>('dialog');
  const view = find<HTMLElementTagNameMap['stillscan-scanner']>(
    root,
    'stillscan-scanner',
  );
  const video = part<HTMLVideoElement>('video');
  const stripText = part('strip-text');
  const stripSkip = part('strip-skip');
  const problem = part('step-problem');
  const outcome = part('outcome');
  const shareButton = part('share');
  const saveButton = part('save');
  const withPictures = part<HTMLInputElement>('with-pictures');
  const modelField = part<HTMLInputElement>('model');
  const remarksField = part<HTMLTextAreaElement>('remarks');

  const kind = findPhoneKind(navigator.userAgent, navigator.maxTouchPoints);
  const support = readSupport();
  const phoneFacts = readPhone();
  let phone: Awaited<typeof phoneFacts> | undefined;

  let state = createState();
  let tools: Promise<Tools> | undefined;
  let model = 'not loaded';
  let scanner: Scanner | undefined;
  let attempt: Attempt | undefined;
  /** Stops the long test while it runs. */
  let enduring: AbortController | undefined;
  let pictures: readonly StepPictures[] = [];

  const update = (changes: Partial<TestState>): void => {
    state = { ...state, ...changes };
    saveState(state);
  };
  const updateStep = (position: number, step: StepReport): void =>
    update({
      steps: state.steps.map((old, i) => (i === position ? step : old)),
    });
  const currentId = (): StepId => STEP_IDS[state.position];

  // --- screens ----------------------------------------------------------------

  const show = (name: ScreenName): void => {
    root.querySelectorAll<HTMLElement>('[data-screen]').forEach((screen) => {
      screen.hidden = screen.dataset['screen'] !== name;
    });
    part('contents').hidden = name !== 'start' && name !== 'file';
    scrollTo({ top: 0, behavior: 'instant' });
    find<HTMLElement>(root, `[data-screen='${name}'] h1`).focus({
      preventScroll: true,
    });
  };

  const showStep = (): void => {
    const { position, steps } = state;
    if (position >= STEP_IDS.length) {
      showFile();
      return;
    }
    const { title, text } = STEPS[currentId()];
    const step = steps[position];
    const error = step.errors.at(-1);
    const isTried = step.attempts > 0;
    const isFinal = Boolean(error && FINAL_PROBLEMS[error.code]);
    part<HTMLProgressElement>('progress').value = position;
    part('progress-text').textContent =
      `Step ${position + 1} of ${STEP_IDS.length}`;
    part('step-title').textContent = title;
    part('step-text').textContent = text;
    problem.hidden = !isTried;
    problem.textContent = isTried
      ? ((error && PROBLEMS[error.code]) ??
        'That did not work. Try once more, or skip this step.')
      : '';
    part('open').textContent = isTried ? 'Try again' : 'Open the camera';
    part('skip').hidden = !isTried || isFinal;
    part('to-file').hidden = !isFinal;
    part('camera-hint').hidden = position > 0 || isTried;
    show('step');
  };

  const goOn = (position = state.position + 1): void => {
    const isLast = position >= STEP_IDS.length;
    update({
      position,
      ...(isLast && { finishedAt: state.finishedAt ?? Date.now() }),
    });
    showStep();
  };

  // --- one step ---------------------------------------------------------------

  const onDiagnostic = (diagnostic: ScannerDiagnostic): void => {
    if (attempt) {
      attempt.recorder.onDiagnostic(diagnostic);
      if (diagnostic.type !== 'detection') {
        updateStep(state.position, attempt.recorder.step());
      }
    } else if (diagnostic.type !== 'detection') {
      update({
        diagnostics: [...state.diagnostics, diagnostic].slice(-MAX_DIAGNOSTICS),
      });
    }
  };

  const loadTools = async (): Promise<Tools> => {
    tools ??= import('./phone-test-scanner');
    try {
      const loaded = await tools;
      model = loaded.describeModel();
      return loaded;
    } catch (error) {
      // Without this, the next try would get the same failure again.
      tools = undefined;
      throw error;
    }
  };

  /** One for all steps with the element, so that the model is loaded once. */
  const prepareScanner = async (): Promise<Scanner> => {
    const { openScanner } = await loadTools();
    if (!scanner) {
      scanner = openScanner({ onDiagnostic });
      view.scanner = scanner;
    }
    return scanner;
  };

  const allowSkipping = (text?: string): void => {
    stripSkip.removeAttribute('data-waiting');
    if (text) {
      stripText.textContent = text;
    }
  };

  const endAttempt = (isSkipped = false): void => {
    if (!attempt) {
      return;
    }
    const { recorder, timer, end } = attempt;
    attempt = undefined;
    clearTimeout(timer);
    end();
    const heapMegabytes = readHeap();
    const step = recorder.step();
    updateStep(state.position, {
      ...step,
      ...(isSkipped && step.outcome === 'open' && { outcome: 'skipped' }),
      ...(heapMegabytes !== undefined && { heapMegabytes }),
    });
    update({ isRunning: false });
    dialog.close();
  };

  /** Closed without a page: the same step again, with a way around it. */
  const giveUpAttempt = (): void => {
    endAttempt();
    showStep();
  };

  const reportError = (
    current: Attempt,
    error: Omit<StepError, 'attempt'>,
  ): void => {
    if (current === attempt) {
      current.recorder.onError(error);
      updateStep(state.position, current.recorder.step());
    }
  };

  /** Shows the page and asks about it, or goes on when there is nothing to show. */
  const finishStep = async (
    current: Attempt,
    source: Scanner,
    page: PageInfo,
    hasQuestions: boolean,
  ): Promise<void> => {
    part('cover').hidden = false;
    current.recorder.onPage(page);
    updateStep(state.position, current.recorder.step());
    // The camera is not needed any more, and its memory is.
    source.stop();
    let made: StepPictures | undefined;
    try {
      const { makePictures } = await loadTools();
      const result = await makePictures(source, page.id);
      if (result.success) {
        const { byteSize, ...both } = result.value;
        current.recorder.onFile(byteSize);
        made = { step: currentId(), ...both };
      } else {
        reportError(current, result.error);
      }
    } catch (error) {
      reportError(current, { code: 'unexpected', detail: messageOf(error) });
    }
    if (current !== attempt) {
      return;
    }
    endAttempt();
    if (made) {
      pictures = [...pictures, made];
    }
    if (made && hasQuestions) {
      showPage(made, page.isDetected);
    } else {
      goOn();
    }
  };

  const scanWithElement = async (current: Attempt): Promise<void> => {
    const source = await prepareScanner();
    if (current !== attempt) {
      return;
    }
    let isTaken = false;
    const follow = (snapshot: ScannerSnapshot): void => {
      const page = snapshot.pages.at(0);
      if (isTaken) {
        return;
      }
      current.recorder.onSnapshot(snapshot);
      if (snapshot.status === 'running' && !state.frame && view.shadowRoot) {
        noteCamera(findVideo(view.shadowRoot));
      }
      if (page) {
        isTaken = true;
        void finishStep(current, source, page, true);
      }
    };
    const unsubscribe = source.subscribe(follow);
    current.end = () => {
      unsubscribe();
      view.reset();
    };
    view.hidden = false;
    await view.start();
  };

  /** Once is enough, and as early as possible: a phone may never get to the last step. */
  const noteCamera = (shown: HTMLVideoElement | undefined): void => {
    const camera = shown && readCamera(shown);
    if (camera && !state.frame) {
      const frame = readFrameFacts(shown);
      update({ camera, frame });
      void readFrameTimes(shown).then((times) =>
        update({ frame: { ...frame, times } }),
      );
    }
  };

  const scanMerged = async (current: Attempt): Promise<void> => {
    const { openMergingScanner, takeMerged } = await loadTools();
    if (current !== attempt) {
      return;
    }
    // Two scanners at once would need twice the memory. This is the last step.
    scanner?.dispose();
    scanner = undefined;
    view.scanner = undefined;
    const source = openMergingScanner({ onDiagnostic });
    source.subscribe(current.recorder.onSnapshot);
    current.end = () => source.dispose();
    video.hidden = false;
    allowSkipping();
    const started = await source.start(video);
    if (current !== attempt) {
      return;
    }
    if (!started.success) {
      reportError(current, started.error);
      giveUpAttempt();
      return;
    }
    noteCamera(video);
    const taken = await takeMerged(source, () => {
      if (current === attempt) {
        clearTimeout(current.timer);
        stripText.textContent = 'Do not move. 4 seconds.';
      }
    });
    if (current !== attempt) {
      return;
    }
    if (taken.success) {
      await finishStep(current, source, taken.value, false);
    } else {
      reportError(current, taken.error);
      giveUpAttempt();
    }
  };

  const openCamera = async (): Promise<void> => {
    if (attempt) {
      return;
    }
    const id = currentId();
    const current: Attempt = {
      recorder: recordStep(state.steps[state.position], () =>
        performance.now(),
      ),
      timer: setTimeout(
        () => allowSkipping('No page found? You can skip this step.'),
        SKIP_AFTER,
      ),
      end: () => undefined,
    };
    attempt = current;
    updateStep(state.position, current.recorder.step());
    update({ isRunning: true, hasLeft: false });
    stripText.textContent = STEPS[id].short;
    stripSkip.setAttribute('data-waiting', '');
    part('cover').hidden = true;
    view.hidden = true;
    video.hidden = true;
    dialog.showModal();
    try {
      await (id === 'merging' ? scanMerged(current) : scanWithElement(current));
    } catch (error) {
      if (current === attempt) {
        reportError(current, {
          code: tools ? 'unexpected' : 'scripts-not-loaded',
          detail: messageOf(error),
        });
        giveUpAttempt();
      }
    }
  };

  const skipStep = (): void => {
    const step = state.steps[state.position];
    const error = (attempt?.recorder.step() ?? step).errors.at(-1);
    if (attempt) {
      endAttempt(true);
    } else {
      updateStep(state.position, { ...step, outcome: 'skipped' });
    }
    // The other steps would end the same way.
    goOn(error && FINAL_PROBLEMS[error.code] ? STEP_IDS.length : undefined);
  };

  view.addEventListener('stillscan-error', ({ detail: { error } }) => {
    if (attempt) {
      reportError(attempt, error);
      allowSkipping('Something did not work. You can skip this step.');
    }
  });
  view.addEventListener('stillscan-cancel', () => {
    if (attempt) {
      giveUpAttempt();
    }
  });
  // Escape, or the back gesture.
  dialog.addEventListener('close', () => {
    enduring?.abort();
    if (attempt && !dialog.open) {
      giveUpAttempt();
    }
  });
  stripSkip.addEventListener('click', () => {
    if (enduring) {
      dialog.close();
    } else {
      skipStep();
    }
  });
  part('skip').addEventListener('click', skipStep);
  part('to-file').addEventListener('click', () => goOn(STEP_IDS.length));
  part('open').addEventListener('click', () => void openCamera());

  // --- the questions ----------------------------------------------------------

  const answerButtons = [
    ...root.querySelectorAll<HTMLInputElement>('.answers input'),
  ];

  const showPage = (
    { whole, detail }: StepPictures,
    isDetected: boolean,
  ): void => {
    part<HTMLImageElement>('whole').src = whole;
    part<HTMLImageElement>('detail').src = detail;
    part('not-found').hidden = isDetected;
    answerButtons.forEach((button) => {
      button.checked = false;
    });
    show('page');
  };

  answerButtons.forEach((button) =>
    button.addEventListener('change', () => {
      const step = state.steps[state.position];
      updateStep(state.position, {
        ...step,
        answers: { ...step.answers, [button.name]: button.value as Answer },
      });
    }),
  );
  part('next').addEventListener('click', () => goOn());

  // --- the long test ----------------------------------------------------------

  const roundsLeft = (): readonly EnduranceMemory[] =>
    ENDURANCE.slice(state.endurance?.length ?? 0);

  const endure = async (): Promise<void> => {
    if (attempt || enduring) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    enduring = controller;
    // Two scanners at once would need twice the memory.
    scanner?.dispose();
    scanner = undefined;
    view.scanner = undefined;
    view.hidden = true;
    video.hidden = false;
    part('cover').hidden = true;
    stripSkip.textContent = 'Stop';
    stripSkip.removeAttribute('data-waiting');
    stripText.textContent = 'One moment.';
    update({ hasLeft: false });
    dialog.showModal();
    let result = 'Stopped. You can send the file as it is.';
    try {
      const { runEndurance } = await import('./phone-test-endurance');
      for (const memory of roundsLeft()) {
        if (signal.aborted) {
          break;
        }
        const before = state.endurance ?? [];
        await runEndurance({
          memory,
          video,
          signal,
          onChange: (round: EnduranceRound) => {
            update({ endurance: [...before, round] });
            if (round.outcome === 'running') {
              const count =
                ENDURANCE.indexOf(memory) * SCANS_PER_ROUND +
                round.scans.length +
                1;
              stripText.textContent = `Picture ${count} of ${ENDURANCE.length * SCANS_PER_ROUND}. Stay above the page.`;
            }
          },
        });
      }
      if (!signal.aborted) {
        result = 'The long test is done. Thank you!';
      }
    } catch (error) {
      noteUnexpected(messageOf(error));
      result = 'That did not work. You can send the file as it is.';
    }
    enduring = undefined;
    stripSkip.textContent = 'Skip this step';
    dialog.close();
    showFile();
    outcome.textContent = result;
  };
  part('endure').addEventListener('click', () => void endure());

  // --- the file ---------------------------------------------------------------

  const createReport = (now: Date): PhoneTestReport => {
    const { startedAt, finishedAt = now.getTime() } = state;
    const typedModel = state.typedModel.trim();
    const remarks = state.remarks.trim();
    return {
      format: REPORT_FORMAT,
      version: REPORT_VERSION,
      createdAt: now.toISOString(),
      duration: Math.round((finishedAt - startedAt) / 1000),
      site: {
        build: buildOf(scriptUrl),
        sdkVersion: root.dataset['sdkVersion'] ?? 'unknown',
        model,
      },
      phone: {
        isModelTyped: false,
        system: 'unknown',
        browser: 'unknown',
        userAgent: navigator.userAgent,
        screen: { width: 0, height: 0, pixelRatio: 1 },
        ...phone,
        ...(typedModel && { model: typedModel, isModelTyped: true }),
      },
      support,
      ...(state.camera && { camera: state.camera }),
      ...(state.frame && { frame: state.frame }),
      steps: state.steps,
      ...(state.endurance && { endurance: state.endurance }),
      diagnostics: state.diagnostics,
      ...(remarks && { remarks }),
      hasPictures: false,
    };
  };

  /** At once, because sharing has to follow the tap directly. */
  const createFile = (): File => {
    const now = new Date();
    const report = createReport(now);
    return new File(
      [buildResultFile(report, withPictures.checked ? pictures : [])],
      resultFileName(report, now),
      { type: 'text/html' },
    );
  };

  const refreshFile = (): void => {
    const file = createFile();
    const isShareable = canShare(file);
    shareButton.hidden = !isShareable;
    saveButton.classList.toggle('main', !isShareable);
    part('size').textContent = `One file, ${formatBytes(file.size)}${
      pictures.length === 0
        ? ''
        : withPictures.checked
          ? ', with your pages'
          : ', without your pages'
    }.`;
  };

  const showFile = (): void => {
    modelField.value = state.typedModel;
    remarksField.value = state.remarks;
    part('model-field').hidden = Boolean(phone?.model);
    withPictures.checked = false;
    part('pictures-field').hidden = pictures.length === 0;
    part('previews').replaceChildren(
      ...pictures.flatMap(({ step, whole, detail }) =>
        [whole, detail].map((src, i) => {
          const image = Object.assign(document.createElement('img'), {
            src,
            alt: `Step ${STEP_IDS.indexOf(step) + 1}, ${i === 0 ? 'whole page' : 'a part of it'}`,
          });
          const item = document.createElement('li');
          item.append(image);
          return item;
        }),
      ),
    );
    outcome.textContent = '';
    // Where the camera does not work, the long test cannot either.
    part('endurance').hidden =
      roundsLeft().length === 0 || !state.steps.some(({ page }) => page);
    refreshFile();
    show('file');
  };

  modelField.addEventListener('input', () =>
    update({ typedModel: modelField.value }),
  );
  remarksField.addEventListener('input', () =>
    update({ remarks: remarksField.value }),
  );
  withPictures.addEventListener('change', refreshFile);

  shareButton.addEventListener('click', async () => {
    try {
      await navigator.share({ files: [createFile()] });
      outcome.textContent = 'Thank you! That was all.';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        outcome.textContent = 'Not sent yet. You can try again.';
        return;
      }
      shareButton.hidden = true;
      saveButton.classList.add('main');
      outcome.textContent =
        'Sending does not work in this browser. Save the file instead.';
    }
  });

  saveButton.addEventListener('click', () => {
    downloadFile(createFile());
    outcome.textContent = saveHint(kind);
  });

  /** Resolves with whether it worked. Some apps forbid it. */
  const copy = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  };

  part('copy').addEventListener('click', async () => {
    const text = buildResultText(createReport(new Date()));
    if (await copy(text)) {
      outcome.textContent =
        'Copied. Paste it into a message to the person who gave you the link.';
      return;
    }
    const field = part<HTMLTextAreaElement>('copy-text');
    field.hidden = false;
    field.value = text;
    field.select();
    outcome.textContent =
      'Copying is not allowed here. The text is selected: copy it by hand.';
  });

  // --- start ------------------------------------------------------------------

  const begin = (): void => {
    showStep();
    // While the person reads and gets the page ready.
    void prepareScanner()
      .then((ready) => ready.preload())
      // The camera button tries again and says what is wrong.
      .catch(() => undefined);
  };

  part('start').addEventListener('click', () => {
    clearState();
    state = createState();
    update({});
    begin();
  });
  part('resume').addEventListener('click', begin);
  root.querySelectorAll('[data-restart]').forEach((button) =>
    button.addEventListener('click', () => {
      clearState();
      location.reload();
    }),
  );

  addEventListener('pagehide', () => {
    if (attempt || enduring) {
      update({ hasLeft: true });
    }
  });
  // Browsers keep a page they leave, and may show it again.
  addEventListener('pageshow', ({ persisted }) => {
    if (persisted && attempt) {
      reportError(attempt, { code: 'page-reloaded' });
      giveUpAttempt();
    }
  });

  // What nobody caught must not stay in a console that a phone does not have.
  const noteUnexpected = (detail: string): void => {
    const step = state.steps.at(state.position);
    if (attempt) {
      reportError(attempt, { code: 'unexpected', detail });
    } else if (step) {
      const error = {
        code: 'unexpected',
        detail,
        attempt: step.attempts,
      } as const;
      updateStep(state.position, { ...step, errors: [...step.errors, error] });
    }
  };
  addEventListener('error', ({ message }) => {
    // Browsers report this one although nothing is wrong.
    if (message && !message.startsWith('ResizeObserver loop')) {
      noteUnexpected(message);
    }
  });
  addEventListener('unhandledrejection', ({ reason }) =>
    noteUnexpected(messageOf(reason)),
  );

  const address = `${location.origin}${location.pathname}`;
  part('copy-address').addEventListener('click', async () => {
    part('address-copied').textContent = (await copy(address))
      ? 'Copied. Paste it into your browser.'
      : `Please type it: ${address}`;
  });

  void phoneFacts.then((facts) => {
    phone = facts;
    const { insideApp } = facts;
    if (insideApp) {
      part('inside-app-title').textContent = `You are inside ${insideApp}`;
      part('real-browser').textContent =
        kind === 'Android' ? 'Chrome' : 'Safari';
      part('inside-app').hidden = false;
      part<HTMLDetailsElement>('copy-box').open = true;
    }
    const stored = loadState();
    if (stored) {
      state = resumeState(stored);
      update({});
      show('resume');
    }
    part<HTMLButtonElement>('start').disabled = false;
  });
};
