import { createHintAnnouncer, MIN_PAUSE, SETTLE_TIME } from './hint-announcer';

describe('hint announcer', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('leaves out hints that pass by and pauses between two', () => {
    const announce = vi.fn();
    const { update } = createHintAnnouncer(announce);
    update('Move closer');
    vi.advanceTimersByTime(SETTLE_TIME / 2);
    update('Hold still');
    vi.advanceTimersByTime(SETTLE_TIME);
    expect(announce.mock.calls).toEqual([['Hold still']]);
    update('Find more light');
    vi.advanceTimersByTime(SETTLE_TIME);
    expect(announce).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MIN_PAUSE);
    expect(announce).toHaveBeenLastCalledWith('Find more light');
  });

  it('does not repeat a hint after a short interruption', () => {
    const announce = vi.fn();
    const { update } = createHintAnnouncer(announce);
    update('Hold still');
    vi.advanceTimersByTime(SETTLE_TIME);
    update('Move closer');
    vi.advanceTimersByTime(100);
    update('Hold still');
    vi.advanceTimersByTime(MIN_PAUSE * 2);
    expect(announce).toHaveBeenCalledTimes(1);
  });
});
