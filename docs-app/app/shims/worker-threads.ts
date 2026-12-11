// A stand-in for `node:worker_threads` in the browser bundle. The conformance suite of
// @biscuit-ts/test-support runs reference patterns in a worker. The guide does not run it.
export class Worker {
  constructor() {
    throw new Error('worker_threads is not available in the browser')
  }
}
