/** The scanner's worker, which is started twice, see `createOperations`. The SDK carries it inline; apps that cannot use `blob:` workers host this file and pass `workerUrl`. */
import { serveOperations } from '@stillscan/runtime';
import { createOperations } from './worker/operations';

serveOperations(createOperations());
