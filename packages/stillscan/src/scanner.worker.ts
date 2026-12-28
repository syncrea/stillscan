/** The scanner's worker. The SDK carries it inline; apps that cannot use `blob:` workers host this file and pass `workerUrl`. */
import { serveOperations } from '@stillscan/runtime';
import { createOperations } from './worker/operations';

serveOperations(createOperations());
