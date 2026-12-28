/** Test helper: the scanner's worker, which also counts pictures that nobody closed and tells what it asked for. */
import { answerOpenPictures } from './open-pictures.testing';
import './scanner.worker';

answerOpenPictures();

const channel = new BroadcastChannel('stillscan-requests');
channel.onmessage = ({ data }) => {
  if (data === 'list') {
    channel.postMessage(
      (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
        .filter(({ initiatorType }) => initiatorType === 'fetch')
        .map(({ name }) => name),
    );
  }
};
